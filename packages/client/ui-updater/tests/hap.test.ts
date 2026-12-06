import { describe, expect, it, vi } from "vitest"
import {
  findHapRelease,
  HapUpdateController,
  HAP_BUNDLE_NAME,
  parseHapManifest,
  type HapManifest,
  type HapNativeAdapter,
  type HapDownloadProgress,
} from "../src/hap"
const manifest: HapManifest = {
  schemaVersion: 1,
  bundleName: HAP_BUNDLE_NAME,
  versionName: "0.1.2",
  versionCode: 3,
  sourceCommit: "a".repeat(40),
  artifact: {
    name: "orahako-0.1.2-unsigned.hap",
    size: 100,
    sha256: "b".repeat(64),
    unsigned: true,
  },
}
const assetUrl = (name: string) =>
  "https://github.com/houzijun3/orahako-hmos/releases/download/hmos-v0.1.2/" + name
const feed = () => ({
  ...manifest,
  tag: "hmos-v0.1.2",
  body: "Notes",
  downloadUrl: assetUrl(manifest.artifact.name),
})
const json = (data: unknown) => new Response(JSON.stringify(data))
function setup(versionCode = 2) {
  let progress: (data: HapDownloadProgress) => void = () => {}
  const remove = vi.fn(async () => {})
  const native = {
    getInfo: vi.fn(async () => ({
      bundleName: HAP_BUNDLE_NAME,
      versionName: "0.1.1",
      versionCode,
    })),
    download: vi.fn<HapNativeAdapter["download"]>(async () => {}),
    cancel: vi.fn(async () => {}),
    export: vi.fn(async () => ({ saved: true })),
    listen: vi.fn(async (callback: typeof progress) => {
      progress = callback
      return { remove }
    }),
  }
  const fetcher = vi.fn<typeof fetch>(async () => json(feed()))
  const controller = new HapUpdateController(native, fetcher)
  return {
    controller,
    native,
    fetcher,
    remove,
    progress: (data: HapDownloadProgress) => progress(data),
  }
}
describe("Harmony HAP updates", () => {
  it("validates bundle, source, unsigned artifact, size and digest", () => {
    expect(parseHapManifest(manifest)).toEqual(manifest)
    for (const value of [
      { ...manifest, bundleName: "other" },
      { ...manifest, versionCode: 0 },
      { ...manifest, sourceCommit: "main" },
      { ...manifest, artifact: { ...manifest.artifact, unsigned: false } },
      { ...manifest, artifact: { ...manifest.artifact, size: 300 * 1024 * 1024 } },
      { ...manifest, artifact: { ...manifest.artifact, sha256: "bad" } },
    ])
      expect(() => parseHapManifest(value)).toThrow("INVALID_MANIFEST")
  })
  it("reads the published prerelease feed and compares native version codes", async () => {
    const { controller, fetcher, native } = setup(3)
    await controller.checkAndDownload()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(controller.state.getSnapshot().phase).toBe("up-to-date")
    expect(native.download).not.toHaveBeenCalled()
    await controller.dispose()
  })
  it("does nothing before a manual check and deduplicates concurrent clicks", async () => {
    const { controller, native, fetcher, remove } = setup()
    expect(fetcher).not.toHaveBeenCalled()
    const first = controller.checkAndDownload()
    expect(controller.checkAndDownload()).toBe(first)
    await first
    expect(native.download).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(controller.state.getSnapshot().phase).toBe("downloaded")
    await controller.save()
    expect(native.export).toHaveBeenCalledTimes(1)
    expect(controller.state.getSnapshot().phase).toBe("saved")
    await controller.dispose()
  })
  it("retains the verified HAP when the system picker is cancelled", async () => {
    const { controller, native } = setup()
    await controller.checkAndDownload()
    native.export.mockResolvedValue({ saved: false })
    await controller.save()
    expect(controller.state.getSnapshot().phase).toBe("downloaded")
    native.export.mockRejectedValueOnce(new Error("disk full"))
    await controller.save()
    expect(controller.state.getSnapshot().error).toBe("EXPORT")
    await controller.dispose()
  })
  it("discards a failed transfer before retrying and saves only the verified retry", async () => {
    const { controller, native, remove } = setup()
    native.download.mockRejectedValueOnce(new Error("CHECKSUM"))
    await controller.checkAndDownload()
    expect(controller.state.getSnapshot()).toMatchObject({ phase: "error", error: "CHECKSUM" })
    const failedToken = native.download.mock.calls[0]![1]
    await controller.save()
    expect(native.export).not.toHaveBeenCalled()
    await controller.checkAndDownload()
    expect(native.cancel).toHaveBeenCalledWith(failedToken)
    expect(native.download.mock.calls[1]![1]).not.toBe(failedToken)
    expect(controller.state.getSnapshot()).toMatchObject({ phase: "downloaded", error: "" })
    expect(remove).toHaveBeenCalledTimes(2)
    await controller.save()
    expect(native.export).toHaveBeenCalledExactlyOnceWith(native.download.mock.calls[1]![1])
    await controller.dispose()
  })
  it("ignores progress and completion after cancellation and disposes native files", async () => {
    const { controller, native, progress } = setup()
    let finish: () => void = () => {}
    native.download.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const pending = controller.checkAndDownload()
    await vi.waitFor(() => expect(native.download).toHaveBeenCalledOnce())
    const token = native.download.mock.calls[0]![1]
    progress({ token: "other", percent: 90, phase: "downloading" })
    expect(controller.state.getSnapshot().percent).toBe(0)
    progress({ token, percent: 42, phase: "downloading" })
    expect(controller.state.getSnapshot().percent).toBe(42)
    await controller.cancel()
    progress({ token, percent: 100, phase: "verifying" })
    finish()
    await pending
    expect(controller.state.getSnapshot().phase).toBe("cancelled")
    expect(native.cancel).toHaveBeenCalledWith(token)
    await controller.dispose()
  })
  it("rejects a substituted asset URL and mismatched metadata", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ ...feed(), downloadUrl: "https://evil.test/update.hap" }))
    await expect(findHapRelease(fetcher, new AbortController().signal)).rejects.toThrow(
      "INVALID_MANIFEST"
    )
    fetcher.mockResolvedValueOnce(json({ ...feed(), versionName: "0.1.3" }))
    await expect(findHapRelease(fetcher, new AbortController().signal)).rejects.toThrow(
      "INVALID_MANIFEST"
    )
  })
  it("reports a rate limit and a missing public update feed without downloading", async () => {
    const { controller, native, fetcher } = setup()
    fetcher.mockResolvedValueOnce(new Response("", { status: 403 }))
    await controller.checkAndDownload()
    expect(controller.state.getSnapshot().error).toBe("RATE_LIMIT")
    fetcher.mockResolvedValueOnce(new Response("Not found", { status: 404 }))
    await controller.checkAndDownload()
    expect(controller.state.getSnapshot().phase).toBe("no-release")
    expect(native.download).not.toHaveBeenCalled()
    await controller.dispose()
  })
})
