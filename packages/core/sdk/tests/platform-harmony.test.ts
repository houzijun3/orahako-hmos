import { afterEach, describe, expect, it, vi } from "vitest"
import {
  assertPluginPlatform,
  getPlatform,
  isNativePlatform,
  NativeCompanion,
  platformFetch,
  selectCompatibleRelease,
  validatePluginManifest,
  type HarmonyHost,
  type HarmonyHttpReply,
  type MarketplacePlugin,
} from "@orahako/sdk"

function hostWithReplies(replies: HarmonyHttpReply[]) {
  const send = vi.fn(async () => replies.shift())
  const host: HarmonyHost = {
    protocolVersion: 1,
    ready: Promise.resolve(),
    call: send as HarmonyHost["call"],
    addListener: async () => ({ remove: async () => {} }),
  }
  vi.stubGlobal("__orahakoHarmony", host)
  vi.stubGlobal("location", new URL("https://orahako.local/"))
  return send
}

function reply(status = 200, headers = {}, bodyBase64 = ""): HarmonyHttpReply {
  return { status, headers, bodyBase64, url: "https://example.test/" }
}

afterEach(() => vi.unstubAllGlobals())

describe("Harmony platform and native resource fetch", () => {
  it("does not query Android ABIs through Capacitor or the Harmony bridge", async () => {
    const call = hostWithReplies([])
    const registerPlugin = vi.fn(() => {
      throw new Error("Unexpected Capacitor access")
    })
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, registerPlugin })
    await expect(NativeCompanion.getSupportedAbis()).resolves.toEqual({ supportedAbis: [] })
    expect(call).not.toHaveBeenCalled()
    expect(registerPlugin).not.toHaveBeenCalled()
  })

  it("routes the SDK capability helper through the Harmony host", async () => {
    const call = vi.fn(async () => ({ supported: true }))
    const host: HarmonyHost = {
      protocolVersion: 1,
      ready: Promise.resolve(),
      call: call as HarmonyHost["call"],
      addListener: async () => ({ remove: async () => {} }),
    }
    vi.stubGlobal("__orahakoHarmony", host)
    await expect(
      NativeCompanion.invokeCapability("native.haptics@1", "getCapabilities", { probe: true })
    ).resolves.toEqual({ supported: true })
    expect(call).toHaveBeenCalledExactlyOnceWith(
      "native",
      "invoke",
      {
        id: "native.haptics@1",
        method: "getCapabilities",
        payload: { probe: true },
      },
      undefined
    )
  })

  it("detects the document-start bridge and keeps packaged assets in ArkWeb", async () => {
    const send = hostWithReplies([])
    const webFetch = vi.fn(async () => new Response("asset"))
    vi.stubGlobal("fetch", webFetch)
    expect(getPlatform()).toBe("harmony")
    expect(isNativePlatform()).toBe(true)
    expect(await (await platformFetch("https://orahako.local/icon.svg")).text()).toBe("asset")
    expect(send).not.toHaveBeenCalled()
  })

  it("decodes binary data and preserves multipart serialization", async () => {
    const send = hostWithReplies([reply(200, {}, "AP+A")])
    const form = new FormData()
    form.set("name", "酸橙")
    form.set("file", new Blob([new Uint8Array([0, 255])]), "test.bin")
    const response = await platformFetch("https://example.test/upload", {
      method: "POST",
      body: form,
    })
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0, 255, 128])
    const payload = send.mock.calls[0] as unknown as [
      string,
      string,
      { headers: Record<string, string>; bodyBase64: string },
    ]
    expect(payload[2].headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/)
    expect(atob(payload[2].bodyBase64)).toContain("test.bin")
  })

  it("converts POST redirects to GET and drops credentials across origins", async () => {
    const send = hostWithReplies([reply(302, { location: "https://other.test/finish" }), reply()])
    await platformFetch("https://example.test/start", {
      method: "POST",
      body: "payload",
      headers: { Authorization: "secret", Cookie: "session=secret" },
    })
    expect(send).toHaveBeenNthCalledWith(
      2,
      "http",
      "send",
      expect.objectContaining({
        url: "https://other.test/finish",
        method: "GET",
        headers: {},
      }),
      expect.any(Object)
    )
    expect((send.mock.calls[1] as unknown as [string, string, object])[2]).not.toHaveProperty(
      "bodyBase64"
    )
  })

  it("preserves POST data on 307, exposes manual redirects, and rejects aborted requests", async () => {
    const send = hostWithReplies([
      reply(307, { location: "/finish" }),
      reply(),
      reply(302, { location: "/elsewhere" }),
    ])
    await platformFetch("https://example.test/start", { method: "POST", body: "abc" })
    expect(send).toHaveBeenNthCalledWith(
      2,
      "http",
      "send",
      expect.objectContaining({ method: "POST", bodyBase64: btoa("abc") }),
      expect.any(Object)
    )
    expect((await platformFetch("https://example.test/start", { redirect: "manual" })).status).toBe(
      302
    )
    const controller = new AbortController()
    controller.abort()
    await expect(
      platformFetch("https://example.test/", { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(send).toHaveBeenCalledTimes(3)
  })
})

describe("Harmony external package compatibility", () => {
  const manifest = {
    id: "test.plugin",
    name: "Test",
    version: "1.0.0",
    apiVersion: 1,
    kind: "feature",
    entry: "index.js",
  }

  it("requires an explicit unique Harmony declaration while preserving legacy Web packages", () => {
    const legacy = validatePluginManifest(manifest)
    expect(() => assertPluginPlatform(legacy, "harmony")).toThrow(/harmony/)
    expect(() => assertPluginPlatform(legacy, "web")).not.toThrow()
    const harmony = validatePluginManifest({ ...manifest, platforms: ["harmony"] })
    expect(() => assertPluginPlatform(harmony, "harmony")).not.toThrow()
    expect(() => assertPluginPlatform(harmony, "android")).toThrow()
    for (const platforms of [[], ["harmony", "harmony"], ["unknown"]]) {
      expect(() => validatePluginManifest({ ...manifest, platforms })).toThrow(/platforms/)
    }
  })

  it("does not select Web-only or unsupported-native marketplace releases", () => {
    const plugin: MarketplacePlugin = {
      id: "test.plugin",
      name: "Test",
      summary: "Test",
      author: "Test",
      trust: "unreviewed",
      categories: [],
      versions: [
        {
          version: "3.0.0",
          apiVersion: 1,
          platforms: ["web"],
          zipUrl: "/3.zip",
          sha256: "a".repeat(64),
          size: 1,
          publishedAt: "2026-12-04",
        },
        {
          version: "2.0.0",
          apiVersion: 1,
          platforms: ["harmony"],
          nativeCapabilities: ["notifications.core@1"],
          zipUrl: "/2.zip",
          sha256: "b".repeat(64),
          size: 1,
          publishedAt: "2026-12-04",
        },
        {
          version: "1.0.0",
          apiVersion: 1,
          platforms: ["harmony"],
          zipUrl: "/1.zip",
          sha256: "c".repeat(64),
          size: 1,
          publishedAt: "2026-12-04",
        },
      ],
    }
    expect(selectCompatibleRelease(plugin, "0.15.0-canary.11", "harmony", [])?.version).toBe(
      "1.0.0"
    )
  })
})
