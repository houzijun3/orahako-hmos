import { afterEach, describe, expect, it, vi } from "vitest"
import type { HarmonyHost } from "@orahako/sdk"
import { ConfiguredUpdateService, EMPTY_UPDATE } from "../src/service"

afterEach(() => vi.unstubAllGlobals())

describe("Harmony update service boundary", () => {
  it("rejects Android OTA and installation before invoking native services", async () => {
    const call = vi.fn(async () => {
      throw new Error("Unexpected native call")
    })
    const host: HarmonyHost = {
      protocolVersion: 1,
      ready: Promise.resolve(),
      call,
      addListener: async () => ({ remove: async () => {} }),
    }
    vi.stubGlobal("__orahakoHarmony", host)
    const fetcher = vi.fn()
    const getSupportedAbis = vi.fn(async () => ["arm64-v8a"])
    vi.stubGlobal("fetch", fetcher)
    const service = new ConfiguredUpdateService({
      currentVersion: "0.15.0-canary.14",
      manifestUrl: "https://example.test/version",
      getSupportedAbis,
    })
    try {
      expect(await service.checkForUpdate()).toEqual(EMPTY_UPDATE)
      await expect(service.notifyAppReady()).rejects.toThrow("packaged HAP")
      await expect(service.downloadAndApply(EMPTY_UPDATE)).rejects.toThrow("HAP")
      await expect(service.applyAndRestart()).rejects.toThrow("HAP")
      await expect(service.resetToBuiltin()).rejects.toThrow("packaged HAP")
      await expect(service.downloadApkInApp(EMPTY_UPDATE)).rejects.toThrow("unavailable")
      await expect(service.installDownloadedApk()).rejects.toThrow("unavailable")
      expect(() => service.openApkDownload("https://example.test/app.apk")).toThrow("HAP")
      await service.clearApkCache()
      expect(call).not.toHaveBeenCalled()
      expect(fetcher).not.toHaveBeenCalled()
      expect(getSupportedAbis).not.toHaveBeenCalled()
    } finally {
      service.dispose()
    }
  })
})
