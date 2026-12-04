import { createObservableSource, type ObservableSource } from "@orahako/sdk"

export const HAP_REPOSITORY = "houzijun3/orahako-hmos"
export const HAP_UPDATE_FEED = `https://raw.githubusercontent.com/${HAP_REPOSITORY}/harmony-updates/latest.json`
export const HAP_BUNDLE_NAME = "me.uwen.orahako"
export const MAX_HAP_BYTES = 200 * 1024 * 1024

export interface HapManifest {
  readonly schemaVersion: 1
  readonly bundleName: string
  readonly versionName: string
  readonly versionCode: number
  readonly sourceCommit: string
  readonly artifact: {
    readonly name: string
    readonly sha256: string
    readonly size: number
    readonly unsigned: true
  }
}
export interface HapReleaseInfo extends HapManifest {
  readonly downloadUrl: string
  readonly body: string
}
export interface InstalledHap {
  readonly bundleName: string
  readonly versionName: string
  readonly versionCode: number
}
export type HapPhase =
  | "idle"
  | "checking"
  | "no-release"
  | "up-to-date"
  | "downloading"
  | "verifying"
  | "downloaded"
  | "saving"
  | "saved"
  | "cancelled"
  | "error"
export interface HapDownloadState {
  readonly phase: HapPhase
  readonly percent: number
  readonly release: HapReleaseInfo | null
  readonly error: string
}
export interface HapDownloadProgress {
  readonly token: string
  readonly percent: number
  readonly phase: "downloading" | "verifying"
}
export interface HapNativeAdapter {
  getInfo(): Promise<InstalledHap>
  download(info: HapReleaseInfo, token: string): Promise<void>
  cancel(token: string): Promise<void>
  export(token: string): Promise<{ saved: boolean }>
  listen(callback: (progress: HapDownloadProgress) => void): Promise<{ remove(): Promise<void> }>
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
export function parseHapManifest(value: unknown): HapManifest {
  if (!object(value) || !object(value.artifact)) throw new Error("INVALID_MANIFEST")
  const asset = value.artifact
  if (
    value.schemaVersion !== 1 ||
    value.bundleName !== HAP_BUNDLE_NAME ||
    typeof value.versionName !== "string" ||
    !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value.versionName) ||
    !Number.isSafeInteger(value.versionCode) ||
    Number(value.versionCode) < 1 ||
    typeof value.sourceCommit !== "string" ||
    !/^[a-f0-9]{40}$/.test(value.sourceCommit) ||
    typeof asset.name !== "string" ||
    !/^[\w.-]+-unsigned\.hap$/.test(asset.name) ||
    typeof asset.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(asset.sha256) ||
    !Number.isSafeInteger(asset.size) ||
    Number(asset.size) <= 0 ||
    Number(asset.size) > MAX_HAP_BYTES ||
    asset.unsigned !== true
  )
    throw new Error("INVALID_MANIFEST")
  return {
    schemaVersion: 1,
    bundleName: value.bundleName,
    versionName: value.versionName,
    versionCode: Number(value.versionCode),
    sourceCommit: value.sourceCommit,
    artifact: { name: asset.name, sha256: asset.sha256, size: Number(asset.size), unsigned: true },
  }
}
export function isHapAssetUrl(value: string, tag: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.origin === "https://github.com" &&
      !url.username &&
      !url.password &&
      url.pathname.startsWith(`/${HAP_REPOSITORY}/releases/download/${encodeURIComponent(tag)}/`) &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}
/** The feed is published only after all assets of the corresponding public release exist. */
export async function findHapRelease(
  fetcher: typeof fetch,
  signal: AbortSignal
): Promise<HapReleaseInfo | null> {
  const response = await fetcher(HAP_UPDATE_FEED + "?check=" + Date.now(), {
    signal,
    cache: "no-store",
  })
  if (response.status === 404) return null
  if (!response.ok)
    throw new Error(response.status === 403 || response.status === 429 ? "RATE_LIMIT" : "NETWORK")
  const value: unknown = await response.json()
  const manifest = parseHapManifest(value)
  if (
    !object(value) ||
    typeof value.tag !== "string" ||
    value.tag !== "hmos-v" + manifest.versionName ||
    typeof value.downloadUrl !== "string" ||
    !isHapAssetUrl(value.downloadUrl, value.tag) ||
    new URL(value.downloadUrl).pathname !==
      "/" + HAP_REPOSITORY + "/releases/download/" + value.tag + "/" + manifest.artifact.name ||
    typeof value.body !== "string" ||
    value.body.length > 64 * 1024
  )
    throw new Error("INVALID_MANIFEST")
  return { ...manifest, downloadUrl: value.downloadUrl, body: value.body }
}

/** One download belongs to the plugin scope, independently of the visible page. */
export class HapUpdateController {
  private readonly mutable = createObservableSource<HapDownloadState>({
    phase: "idle",
    percent: 0,
    release: null,
    error: "",
  })
  readonly state: ObservableSource<HapDownloadState> = this.mutable
  private operation: Promise<void> | null = null
  private abort: AbortController | null = null
  private token: string | null = null
  private sequence = 0
  private disposed = false
  private listener: { remove(): Promise<void> } | null = null
  constructor(
    private readonly native: HapNativeAdapter,
    private readonly fetcher: typeof fetch
  ) {}

  checkAndDownload(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    if (this.operation || this.state.getSnapshot().phase === "saving")
      return this.operation ?? Promise.resolve()
    const generation = ++this.sequence
    const abort = new AbortController()
    this.abort = abort
    this.mutable.set({ phase: "checking", percent: 0, release: null, error: "" })
    const operation = this.runCheck(generation, abort).finally(() => {
      if (this.operation === operation) {
        this.operation = null
        this.abort = null
      }
    })
    this.operation = operation
    return operation
  }
  private active(generation: number): boolean {
    return !this.disposed && generation === this.sequence
  }
  private async runCheck(generation: number, abort: AbortController): Promise<void> {
    try {
      const installed = await this.native.getInfo()
      if (installed.bundleName !== HAP_BUNDLE_NAME) throw new Error("INVALID_APP")
      const release = await findHapRelease(this.fetcher, abort.signal)
      if (!this.active(generation)) return
      if (!release || release.versionCode <= installed.versionCode) {
        this.mutable.set({
          phase: release ? "up-to-date" : "no-release",
          percent: 0,
          release,
          error: "",
        })
        return
      }
      if (this.token) await this.native.cancel(this.token)
      if (!this.active(generation)) return
      const token = crypto.randomUUID()
      this.token = token
      this.listener = await this.native.listen((progress) => {
        if (this.active(generation) && progress.token === token)
          this.mutable.set((state) => ({
            ...state,
            percent: Math.max(0, Math.min(100, progress.percent)),
            phase: progress.phase,
          }))
      })
      if (!this.active(generation)) return
      this.mutable.set({ phase: "downloading", percent: 0, release, error: "" })
      await this.native.download(release, token)
      if (this.active(generation))
        this.mutable.set({ phase: "downloaded", percent: 100, release, error: "" })
    } catch (error) {
      if (this.active(generation))
        this.mutable.set((state) => ({
          ...state,
          phase: "error",
          error: error instanceof Error ? error.message : "NETWORK",
        }))
    } finally {
      const listener = this.listener
      this.listener = null
      await listener?.remove().catch(() => {})
    }
  }
  async save(): Promise<void> {
    if (
      this.disposed ||
      !this.token ||
      !["downloaded", "saved"].includes(this.state.getSnapshot().phase)
    )
      return
    const generation = this.sequence
    this.mutable.set((state) => ({ ...state, phase: "saving" }))
    try {
      const result = await this.native.export(this.token)
      if (this.active(generation))
        this.mutable.set((state) => ({ ...state, phase: result.saved ? "saved" : "downloaded" }))
    } catch {
      if (this.active(generation))
        this.mutable.set((state) => ({ ...state, phase: "downloaded", error: "EXPORT" }))
    }
  }
  async cancel(): Promise<void> {
    ++this.sequence
    this.abort?.abort()
    this.mutable.set((state) => ({ ...state, phase: "cancelled", percent: 0, error: "" }))
    if (this.token) await this.native.cancel(this.token).catch(() => {})
    this.token = null
  }
  async dispose(): Promise<void> {
    this.disposed = true
    await this.cancel()
    await this.operation
  }
}
