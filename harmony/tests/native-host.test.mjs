import assert from "node:assert/strict"
import { createHash } from "node:crypto"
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
    setTimeout,
    clearTimeout,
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
    "./HapDownloads": { HapDownloads: class { reset() {} } },
    "./EnvironmentInfo": { EnvironmentInfo: class {} },
    "@ohos.bundle.bundleManager": {},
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

function hapHarness({ autoComplete = true, bytes = Buffer.alloc(600_000, 42) } = {}) {
  const files = new Map()
  const handles = new Map()
  let serial = 0
  const tasks = []
  const events = []
  let selected = ["/documents/saved.hap"]
  const pathFor = (value) => typeof value === "number" ? handles.get(value) : value
  const fileApi = {
    OpenMode: { READ_ONLY: 1, WRITE_ONLY: 2, TRUNC: 4 },
    accessSync: () => true, mkdirSync() {}, listFileSync: () => [],
    unlinkSync: (path) => files.delete(path),
    openSync: (path) => { const fd = ++serial; handles.set(fd, path); return { fd } },
    closeSync: ({ fd }) => handles.delete(fd),
    statSync: (value) => ({ size: files.get(pathFor(value)).length }),
    readSync: (fd, buffer, options) => { const data = files.get(pathFor(fd)).subarray(options.offset, options.offset + options.length); new Uint8Array(buffer).set(data); return data.length },
    renameSync: (before, after) => { files.set(after, files.get(before)); files.delete(before) },
    copyFileSync: (source, destination) => files.set(pathFor(destination), Buffer.from(files.get(pathFor(source)))),
    fsyncSync() {},
  }
  const agent = {
    Action: { DOWNLOAD: 1 }, Mode: { FOREGROUND: 1 }, Network: { ANY: 1 },
    create: async (_, config) => {
      const callbacks = new Map()
      const task = { tid: String(tasks.length), config,
        on: (name, fn) => callbacks.set(name, fn), off: (name) => callbacks.delete(name),
        start: async () => { if (autoComplete) queueMicrotask(() => task.complete()) },
        complete: () => { files.set(config.saveas, bytes); callbacks.get("progress")?.({ processed: bytes.length }); callbacks.get("completed")?.({}) },
        callbackCount: () => callbacks.size,
      }
      tasks.push(task); return task
    },
    remove: async () => {},
  }
  const { HapDownloads } = load("HapDownloads", {
    "@ohos.app.ability.common": {}, "@ohos.request": { default: { agent } },
    "@ohos.file.fs": { default: fileApi }, "@ohos.url": { default: { URL } },
    "@ohos.file.picker": { default: { DocumentViewPicker: class { async save() { return selected } } } },
    "@ohos.security.cryptoFramework": { default: { createMd: () => {
      const hash = createHash("sha256")
      return { update: async ({ data }) => hash.update(data), digest: async () => ({ data: new Uint8Array(hash.digest()) }) }
    } } }, "./Types": types,
  })
  const manager = new HapDownloads({ cacheDir: "/cache" }, (value) => events.push(value))
  const args = { token: "12345678-1234-1234-1234-123456789abc", name: "orahako-0.1.3-unsigned.hap", url: "https://github.com/houzijun3/orahako-hmos/releases/download/hmos-v0.1.3/orahako-0.1.3-unsigned.hap", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }
  return { manager, args, tasks, files, events, select: (value) => { selected = value } }
}
test("HAP download streams verification before allowing picker export and never starts an installer", async () => {
  const h = hapHarness()
  await h.manager.download(h.args)
  assert.equal(h.events.at(-1).phase, "verifying")
  assert.equal(h.tasks[0].config.mode, 1)
  assert.equal(h.tasks[0].config.headers.Cookie, undefined)
  assert.equal(h.tasks[0].callbackCount(), 0)
  assert.equal([...h.files.keys()].some((key) => key.endsWith(".part")), false)
  h.select([])
  assert.equal((await h.manager.export(h.args.token)).saved, false)
  h.select(["/documents/saved.hap"])
  assert.equal((await h.manager.export(h.args.token)).saved, true)
  assert.equal(h.files.get("/documents/saved.hap").length, h.args.size)
  await h.manager.cancel(h.args.token)
  assert.equal([...h.files.keys()].some((key) => key.endsWith(".ready")), false)
})
test("HAP checksum and size mismatches delete private files and deny export", async () => {
  for (const patch of [{ sha256: "0".repeat(64) }, { size: 599_999 }]) {
    const h = hapHarness()
    await assert.rejects(h.manager.download({ ...h.args, ...patch }), /MISMATCH/)
    assert.equal(h.files.size, 0)
    assert.equal(h.tasks[0].callbackCount(), 0)
    await assert.rejects(h.manager.export(h.args.token), /NOT_READY/)
  }
})
test("HAP cancellation during task creation or transfer clears callbacks and prevents stale completion", async () => {
  for (const duringCreate of [true, false]) {
    const h = hapHarness({ autoComplete: false })
    const pending = h.manager.download(h.args)
    const rejected = assert.rejects(pending, /CANCELLED/)
    if (!duringCreate) await new Promise((resolve) => setImmediate(resolve))
    await h.manager.cancel(h.args.token)
    await rejected
    assert.equal(h.files.size, 0)
    assert.equal(h.tasks[0].callbackCount(), 0)
  }
})
test("HAP host rejects external origins and path traversal before creating any task", async () => {
  const h = hapHarness()
  for (const patch of [{ url: "https://evil.test/update.hap" }, { name: "../bad-unsigned.hap" }, { token: "../../escape" }, { size: 0 }]) await assert.rejects(h.manager.download({ ...h.args, ...patch }), /INVALID_DOWNLOAD/)
  assert.equal(h.tasks.length, 0)
})


function environmentHarness(device = {}) {
  const deviceInfo = { sdkApiVersion: 26, sdkMinorApiVersion: 0, sdkPatchApiVersion: 0,
    apiAvailable: (version) => version === "26.0.0", osFullName: "OpenHarmony-7.0.0.111", ...device }
  const { EnvironmentInfo } = load("EnvironmentInfo", {
    "@kit.BasicServicesKit": { deviceInfo },
    "@kit.AbilityKit": { bundleManager: {
      BundleFlag: { GET_BUNDLE_INFO_WITH_APPLICATION: 1 },
      getBundleInfoForSelfSync: () => ({ name: "me.uwen.orahako", versionName: "0.1.3", versionCode: 4,
        targetVersion: 260001026, appInfo: { debug: false, appProvisionType: "debug" }, installTime: 1, updateTime: 2 })
    } },
    "@kit.ArkWeb": { webview: { WebviewController: {
      getActiveWebEngineVersion: () => 3, isActiveWebEngineEvergreen: () => false,
      getDefaultUserAgent: () => "ArkWeb test agent"
    } } },
    "@kit.ArkTS": { util: { TextDecoder: class { decodeToString(data) { return Buffer.from(data).toString("utf8") } } } },
  })
  return new EnvironmentInfo({ resourceManager: { getRawFileContent: async (name) => {
    assert.equal(name, "environment-build.json")
    return Buffer.from(JSON.stringify({ compileSdkVersion: "26.0.1", targetSdkVersion: "26.0.1", compatibleSdkVersion: "6.1.0(23)", runtimeOS: "HarmonyOS" }))
  } } })
}
test("environment snapshot isolates property errors and retains empty, zero and false distinctions", async () => {
  const harness = environmentHarness()
  const result = await harness.collect()
  const fields = result.sections.flatMap((section) => section.fields)
  assert.equal(fields.find((f) => f.key === "sdkMinorApiVersion").value, 0)
  assert.equal(fields.find((f) => f.key === "appDebug").value, false)
  assert.equal(fields.find((f) => f.key === "kernelVersion").status, "unsupported")
  assert.equal(fields.find((f) => f.key === "brand").status, "not-provided")
  assert.equal(fields.find((f) => f.key === "compileSdkVersion").value, "26.0.1")
  assert.equal(fields.find((f) => f.key === "activeWebEngine").value, "M144 (3)")
  assert.equal(fields.find((f) => f.key === "versionName").value, "0.1.3")
  assert(Number.isFinite(Date.parse(result.collectedAt)))
  assert(!fields.some((f) => ["serial", "udid", "ODID", "diskSN"].includes(f.key)))
})
test("environment getters fail independently and unsupported new APIs are not evaluated", async () => {
  // Inject throwing getters through the module mock, never enumerate arbitrary device properties.
  const deviceInfo = { sdkApiVersion: 23, get brand() { throw new Error("unavailable") },
    get kernelVersion() { throw new Error("must not read") },
    apiAvailable() { throw new Error("must not call on API 23") } }
  const { EnvironmentInfo } = load("EnvironmentInfo", {
    "@kit.BasicServicesKit": { deviceInfo },
    "@kit.AbilityKit": { bundleManager: { BundleFlag: {}, getBundleInfoForSelfSync() { throw new Error("bundle") } } },
    "@kit.ArkWeb": { webview: { WebviewController: {} } },
    "@kit.ArkTS": { util: {} },
  })
  const result = await new EnvironmentInfo({ resourceManager: { getRawFileContent() { throw new Error("resource") } } }).collect()
  const fields = result.sections.flatMap((section) => section.fields)
  assert.equal(fields.find((f) => f.key === "brand").status, "error")
  assert.equal(fields.find((f) => f.key === "kernelVersion").status, "unsupported")
  assert.equal(fields.find((f) => f.key === "sdkMinorApiVersion").status, "unsupported")
  assert.equal(fields.find((f) => f.key === "bundleName").status, "error")
  assert.equal(fields.find((f) => f.key === "compileSdkVersion").status, "error")
  assert.equal(fields.find((f) => f.key === "activeWebEngine").status, "error")
})
