import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { webcrypto } from "node:crypto"
import vm from "node:vm"
import { test } from "node:test"

const source = readFileSync(new URL("../bootstrap.js", import.meta.url), "utf8")

function document({ version = 1, origin = "https://orahako.local" } = {}) {
  const requests = []
  const events = new Map()
  const context = vm.createContext({
    location: { origin },
    crypto: {
      subtle: webcrypto.subtle,
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    },
    Uint8Array,
    DOMException,
    console,
    setTimeout,
    clearTimeout,
    addEventListener: (name, callback) => events.set(name, callback),
    orahakoNative: {
      postMessage(message) {
        const request = JSON.parse(message)
        requests.push(request)
        if (request.method === "hello")
          queueMicrotask(() =>
            context.__orahakoReceive({
              id: request.id,
              ok: true,
              value: { bridgeVersion: version },
            })
          )
      },
    },
  })
  vm.runInContext("Promise.withResolvers = undefined", context)
  vm.runInContext(source.replace("__BRIDGE_TOKEN__", "test-token"), context)
  return { context, requests, events, host: context.__orahakoHarmony }
}

test("installs compatibility APIs before the handshake and isolates untrusted origins", async () => {
  const { context, host, requests } = document()
  await host.ready
  assert.equal(vm.runInContext("typeof Promise.withResolvers", context), "function")
  assert.match(context.crypto.randomUUID(), /^[0-9a-f-]{36}$/)
  assert.equal(requests[0].token, "test-token")
  assert.equal(Object.isFrozen(host), true)
  assert.equal(document({ origin: "https://example.test" }).host, undefined)
})

test("fails closed on protocol mismatch", async () => {
  await assert.rejects(document({ version: 2 }).host.ready, /version mismatch/)
})

test("cancels aborted and timed-out calls and ignores late replies", async () => {
  const { context, requests, host } = document()
  await host.ready
  const controller = new AbortController()
  const pending = host.call("http", "send", {}, { signal: controller.signal })
  const id = requests.at(-1).id
  controller.abort()
  await assert.rejects(pending, { name: "AbortError" })
  assert.equal(requests.at(-1).payload.requestId, id)
  context.__orahakoReceive({ id, ok: true, value: "late response" })
  await assert.rejects(host.call("http", "send", {}, { timeoutMs: 1 }), { name: "TimeoutError" })
})

test("unsubscribes events and clears pending work when the page closes", async () => {
  const { context, events, host } = document()
  await host.ready
  let received = 0
  const listener = await host.addListener("app:backButton", () => received++)
  context.__orahakoReceive({ event: "app:backButton", data: {} })
  await listener.remove()
  context.__orahakoReceive({ event: "app:backButton", data: {} })
  assert.equal(received, 1)
  const pending = host.call("http", "send")
  events.get("pagehide")()
  await assert.rejects(pending, { name: "AbortError" })
  await assert.rejects(host.call("secure", "getItem"), /disposed/)
})
