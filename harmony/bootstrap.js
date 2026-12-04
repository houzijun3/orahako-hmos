/* Injected by ArkWeb at document start, before Next.js evaluates any modules. */
;(() => {
  if (globalThis.location.origin !== "https://orahako.local") return
  if (typeof Promise.withResolvers !== "function") {
    Object.defineProperty(Promise, "withResolvers", {
      configurable: true,
      writable: true,
      value() {
        let resolve, reject
        const promise = new this((yes, no) => {
          resolve = yes
          reject = no
        })
        return { promise, resolve, reject }
      },
    })
  }
  if (typeof crypto.randomUUID !== "function") {
    crypto.randomUUID = () => {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      bytes[6] = (bytes[6] & 15) | 64
      bytes[8] = (bytes[8] & 63) | 128
      const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, "0"))
      return [hex.slice(0, 4), hex.slice(4, 6), hex.slice(6, 8), hex.slice(8, 10), hex.slice(10)]
        .map((part) => part.join(""))
        .join("-")
    }
  }

  const pending = new Map()
  const listeners = new Map()
  const token = "__BRIDGE_TOKEN__"
  const epoch = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0")
  ).join("")
  let sequence = 0
  let disposed = false
  function post(value) {
    globalThis.orahakoNative.postMessage(JSON.stringify({ version: 1, token, ...value }))
  }
  function cancel(id) {
    try {
      post({
        id: `${epoch}:cancel:${++sequence}`,
        service: "http",
        method: "cancel",
        payload: { requestId: id },
      })
    } catch {
      /* Page may already be detached. */
    }
  }
  Object.defineProperty(globalThis, "__orahakoReceive", {
    value(message) {
      if (message.event) {
        for (const listener of [...(listeners.get(message.event) ?? [])]) {
          try {
            listener(message.data)
          } catch (error) {
            console.error("Host event listener failed", error)
          }
        }
        return
      }
      const entry = pending.get(message.id)
      if (!entry) return
      entry.cleanup()
      if (message.ok) entry.resolve(message.value)
      else {
        const error = new Error(message.error?.message ?? "Harmony host call failed")
        error.code = message.error?.code
        entry.reject(error)
      }
    },
  })

  function call(service, method, payload = {}, options = {}) {
    if (disposed) return Promise.reject(new Error("Harmony host document was disposed"))
    if (options.signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"))
    if (pending.size >= 256) return Promise.reject(new Error("Too many outstanding host calls"))
    const id = `${epoch}:${++sequence}`
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer)
        options.signal?.removeEventListener("abort", abort)
        pending.delete(id)
      }
      const abort = () => {
        cleanup()
        cancel(id)
        reject(new DOMException("Aborted", "AbortError"))
      }
      const timer = setTimeout(
        () => {
          cleanup()
          cancel(id)
          reject(new DOMException("Harmony host call timed out", "TimeoutError"))
        },
        Math.min(Math.max(options.timeoutMs ?? 60_000, 1), 300_000)
      )
      pending.set(id, { resolve, reject, cleanup })
      options.signal?.addEventListener("abort", abort, { once: true })
      try {
        post({ id, service, method, payload })
      } catch (error) {
        cleanup()
        reject(error)
      }
    })
  }

  let ready
  const host = Object.freeze({
    protocolVersion: 1,
    get ready() {
      return ready
    },
    call,
    async addListener(event, listener) {
      if (disposed) throw new Error("Harmony host document was disposed")
      let group = listeners.get(event)
      if (!group) listeners.set(event, (group = new Set()))
      group.add(listener)
      return {
        async remove() {
          group.delete(listener)
          if (!group.size) listeners.delete(event)
        },
      }
    },
  })
  Object.defineProperty(globalThis, "__orahakoHarmony", { value: host })
  ready = call("app", "hello", { bridgeVersion: 1 }, { timeoutMs: 15_000 }).then((reply) => {
    if (reply.bridgeVersion !== 1) throw new Error("Harmony bridge version mismatch")
    if (!crypto.subtle || typeof crypto.getRandomValues !== "function") {
      throw new Error("ArkWeb does not provide the required WebCrypto APIs")
    }
  })
  void ready.catch(() => {})
  globalThis.addEventListener(
    "pagehide",
    () => {
      disposed = true
      for (const [id, entry] of [...pending]) {
        entry.cleanup()
        cancel(id)
        entry.reject(new DOMException("Document was closed", "AbortError"))
      }
      listeners.clear()
    },
    { once: true }
  )
})()
