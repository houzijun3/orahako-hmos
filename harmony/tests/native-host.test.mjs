import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import { test } from "node:test"
import ts from "typescript"

function load(name, mocks) {
  const source = readFileSync(
    new URL(`../app/entry/src/main/ets/base/${name}.ts`, import.meta.url),
    "utf8"
  )
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: false,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    require: (id) => {
      if (!(id in mocks)) throw new Error(`Unexpected native import ${id}`)
      return mocks[id]
    },
    console,
    URL,
    Map,
    Set,
    Uint8Array,
    ArrayBuffer,
  })
  return exports
}

const util = {
  default: {
    Base64Helper: class {
      decodeSync(value) {
        return new Uint8Array(Buffer.from(value, "base64"))
      }
      encodeToStringSync(value) {
        return Buffer.from(value).toString("base64")
      }
    },
  },
}
const types = { text: (value, fallback = "") => (value == null ? fallback : String(value)) }

test("native HTTP preserves an empty 302 and separate Set-Cookie fields without auto-following", async () => {
  let request
  let closed = false
  let options
  const session = {
    fetch: async (value) => {
      request = value
      return {
        statusCode: 302,
        headers: { "Set-Cookie": ["a=1; Path=/", "b=2; Path=/"], Location: "/next" },
        body: undefined,
      }
    },
    close: () => {
      closed = true
    },
    cancel() {},
  }
  const { Network } = load("Network", {
    "@kit.RemoteCommunicationKit": {
      rcp: {
        createSession: (value) => {
          options = value
          return session
        },
        Request: class {
          constructor(url, method, headers, body) {
            Object.assign(this, { url, method, headers, body })
          }
        },
      },
    },
    "@ohos.util": util,
    "@ohos.url": { default: { URL } },
    "./Types": types,
  })
  const response = await new Network().send("request-1", {
    url: "https://cas.example.test/",
    method: "POST",
    headers: { Cookie: "old=1" },
    bodyBase64: "AAE=",
  })
  assert.equal(response.status, 302)
  assert.equal(response.bodyBase64, "")
  assert.deepEqual(Array.from(response.headers["set-cookie"]), ["a=1; Path=/", "b=2; Path=/"])
  assert.equal(request.configuration.transfer.autoRedirect, false)
  assert.equal(request.headers.Cookie, "old=1")
  assert.deepEqual([...new Uint8Array(request.body)], [0, 1])
  assert.equal("cookieRepository" in options, false)
  assert.equal(closed, true)
})

test("native HTTP cancels active sessions on document disposal", async () => {
  let finish
  let cancelled = 0
  const { Network } = load("Network", {
    "@kit.RemoteCommunicationKit": {
      rcp: {
        createSession: () => ({
          fetch: () =>
            new Promise((resolve) => {
              finish = resolve
            }),
          cancel: () => cancelled++,
          close() {},
        }),
        Request: class {},
      },
    },
    "@ohos.util": util,
    "@ohos.url": { default: { URL } },
    "./Types": types,
  })
  const network = new Network()
  const pending = network.send("request-1", { url: "https://example.test/" })
  network.cancel("request-1")
  network.dispose()
  assert.equal(cancelled, 2)
  finish({ statusCode: 200, headers: {}, body: new ArrayBuffer(0) })
  await pending
})

test("secure writes serialize, roll back failed persistence, and never poison later writes", async () => {
  let failSave = true
  let persisted = {}
  class Vault {
    state = {}
    async load() {}
    async save() {
      if (failSave) throw new Error("disk full")
      persisted = { ...this.state }
    }
  }
  const { SerialQueue } = load("SerialQueue", {})
  const { NativeHost } = load("NativeHost", {
    "@ohos.app.ability.common": {},
    "@ohos.file.picker": {},
    "@ohos.util": util,
    "@ohos.vibrator": {},
    "./Vault": { Vault },
    "./SerialQueue": { SerialQueue },
    "./Files": {},
    "./BinaryFiles": {},
    "./Network": {
      Network: class {
        dispose() {}
      },
    },
    "./Types": types,
  })
  const host = new NativeHost({}, () => {})
  await host.initialize()
  await assert.rejects(
    host.invoke("1", "secure", "setItem", { key: "credentials", value: "secret" }),
    /disk full/
  )
  assert.equal(await host.invoke("read-failed", "secure", "getItem", { key: "credentials" }), null)
  failSave = false
  await Promise.all([
    host.invoke("2", "secure", "setItem", { key: "credentials", value: "new-secret" }),
    host.invoke("3", "secure", "setItem", { key: "cookie", value: "session" }),
  ])
  assert.deepEqual(persisted, { credentials: "new-secret", cookie: "session" })
  await host.invoke("4", "secure", "removeItem", { key: "credentials" })
  assert.equal(persisted.credentials, undefined)
  host.dispose()
  await assert.rejects(host.invoke("5", "secure", "getItem", { key: "cookie" }), /disposed/)
})
