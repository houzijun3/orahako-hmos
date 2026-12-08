import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { executeStatelessTransport } from "../src/index"

const call = vi.fn(async (_service: string, _method: string, payload: Record<string, unknown>) => ({
  status: 200,
  url: String(payload.url),
  headers: {},
  bodyBase64: "",
}))
beforeEach(() => {
  call.mockClear()
  vi.stubGlobal("__orahakoHarmony", { protocolVersion: 1, ready: Promise.resolve(), call })
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected browser/proxy transport")
    })
  )
})
afterEach(() => vi.unstubAllGlobals())

describe("Harmony HTTP with upstream transport contracts", () => {
  it.each(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const)(
    "sends %s through the native bridge and isolates proxy credentials",
    async (method) => {
      await executeStatelessTransport({
        method,
        url: "https://example.test/api",
        redirect: "manual",
        body: "payload",
        headers: {
          Authorization: "Bearer target-token",
          "x-activation": "proxy-secret",
          "X-Proxy-Target": "secret",
        },
        proxyHeaders: { "x-activation": "other-secret" },
        transport: "direct",
      })
      const payload = call.mock.calls[0]![2]
      expect(payload).toMatchObject({ method, headers: { Authorization: "Bearer target-token" } })
      expect(JSON.stringify(payload)).not.toContain("secret")
      expect(payload.bodyBase64).toBe(
        method === "GET" || method === "HEAD" ? undefined : btoa("payload")
      )
    }
  )

  it("follows native redirects with direct requested and preserves separate Set-Cookie values", async () => {
    call.mockResolvedValueOnce({
      status: 302,
      url: "https://example.test/start",
      headers: { location: "/finish", "set-cookie": ["a=1; Path=/", "b=2; Path=/"] },
      bodyBase64: "",
    })
    const response = await executeStatelessTransport({
      method: "GET",
      url: "https://example.test/start",
      redirect: "follow",
      transport: "direct",
    })
    expect(response.status).toBe(200)
    expect(call).toHaveBeenCalledTimes(2)
    expect(call.mock.calls[1]![2]).toMatchObject({
      url: "https://example.test/finish",
      headers: { Cookie: "a=1; b=2" },
    })
  })

  it("rejects an already cancelled native request without sending it", async () => {
    const abort = new AbortController()
    abort.abort()
    await expect(
      executeStatelessTransport({
        method: "PATCH",
        url: "https://example.test/api",
        redirect: "manual",
        signal: abort.signal,
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(call).not.toHaveBeenCalled()
  })
})
