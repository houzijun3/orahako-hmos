import {
  createObservableSource,
  type EnvironmentField,
  type EnvironmentSection,
  type EnvironmentSectionId,
  type HarmonyEnvironmentInfo,
  type NativeCapabilityDescriptor,
  type PluginPlatform,
} from "@orahako/sdk"

export interface RuntimeDiagnosticsSnapshot {
  readonly platform: PluginPlatform
  readonly collectedAt: string
  readonly nativeCollectedAt: string | null
  readonly sections: readonly EnvironmentSection[]
  readonly nativeCapabilities: readonly NativeCapabilityDescriptor[]
}
export interface DiagnosticsState {
  readonly loading: boolean
  readonly data: RuntimeDiagnosticsSnapshot | null
}
export class DiagnosticsController {
  readonly state = createObservableSource<DiagnosticsState>({ loading: false, data: null })
  private abort: AbortController | null = null
  private disposed = false
  constructor(
    private readonly collect: (signal: AbortSignal) => Promise<RuntimeDiagnosticsSnapshot>
  ) {}
  readonly refresh = async (): Promise<void> => {
    if (this.disposed) return
    this.cancel()
    const abort = new AbortController()
    this.abort = abort
    this.state.set((previous) => ({ ...previous, loading: true }))
    try {
      const data = await this.collect(abort.signal)
      if (!abort.signal.aborted) this.state.set({ data, loading: false })
    } finally {
      if (this.abort === abort) {
        this.abort = null
        this.state.set((previous) => ({ ...previous, loading: false }))
      }
    }
  }
  cancel(): void {
    this.abort?.abort()
    this.abort = null
    this.state.set((previous) => (previous.loading ? { ...previous, loading: false } : previous))
  }
  dispose(): void {
    this.disposed = true
    this.cancel()
    this.state.set({ loading: false, data: null })
  }
}
function field(
  key: string,
  source: string,
  read: () => string | number | boolean | undefined
): EnvironmentField {
  try {
    const value = read()
    if (
      value === undefined ||
      value === null ||
      value === "" ||
      (typeof value === "number" && !Number.isFinite(value))
    )
      return { key, source, value: null, status: "not-provided" }
    return { key, source, value, status: "ok" }
  } catch {
    return { key, source, value: null, status: "error" }
  }
}
export interface DiagnosticsOptions {
  readonly platform: PluginPlatform
  readonly appVersion: string
  readonly appBuild: string
  readonly route: string
  readonly capabilities: readonly NativeCapabilityDescriptor[]
  readonly readNative: (signal: AbortSignal) => Promise<HarmonyEnvironmentInfo>
}
export async function collectRuntimeDiagnostics(
  options: DiagnosticsOptions,
  signal: AbortSignal
): Promise<RuntimeDiagnosticsSnapshot> {
  const win = typeof window === "undefined" ? undefined : window
  const nav = typeof navigator === "undefined" ? undefined : navigator
  const web: EnvironmentSection = {
    id: "web",
    fields: [
      field("userAgent", "navigator.userAgent", () => nav?.userAgent),
      field("navigatorPlatform", "navigator.platform", () => nav?.platform),
      field("language", "navigator.language", () => nav?.language),
      field("languages", "navigator.languages", () => nav?.languages?.join(", ")),
      field(
        "timeZone",
        "Intl.DateTimeFormat",
        () => Intl.DateTimeFormat().resolvedOptions().timeZone
      ),
      field("origin", "location.origin", () => win?.location?.origin),
      field("route", "router.current", () => options.route),
      field("screen", "screen.width/height (CSS px)", () =>
        win?.screen ? `${win.screen.width} × ${win.screen.height}` : undefined
      ),
      field("viewport", "innerWidth/innerHeight (CSS px)", () =>
        win ? `${win.innerWidth} × ${win.innerHeight}` : undefined
      ),
      field("devicePixelRatio", "devicePixelRatio", () => win?.devicePixelRatio),
      field("colorDepth", "screen.colorDepth", () => win?.screen?.colorDepth),
      field("colorScheme", "matchMedia(prefers-color-scheme)", () =>
        win?.matchMedia?.("(prefers-color-scheme: dark)").matches
          ? "dark"
          : win?.matchMedia
            ? "light"
            : undefined
      ),
      field(
        "reducedMotion",
        "matchMedia(prefers-reduced-motion)",
        () => win?.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ),
      field("secureContext", "isSecureContext", () => win?.isSecureContext),
      field("online", "navigator.onLine", () => nav?.onLine),
      field(
        "webCrypto",
        "crypto.subtle (API presence)",
        () => typeof globalThis.crypto?.subtle !== "undefined"
      ),
      field(
        "randomUUID",
        "crypto.randomUUID (current API presence)",
        () => typeof globalThis.crypto?.randomUUID === "function"
      ),
      field(
        "promiseWithResolvers",
        "Promise.withResolvers (current API presence)",
        () => typeof Promise.withResolvers === "function"
      ),
      field("indexedDB", "indexedDB (API presence)", () => typeof win?.indexedDB !== "undefined"),
      field(
        "serviceWorker",
        "navigator.serviceWorker (API presence)",
        () => typeof nav?.serviceWorker !== "undefined"
      ),
      field(
        "localStorage",
        "localStorage (API presence)",
        () => typeof win?.localStorage !== "undefined"
      ),
      field(
        "sessionStorage",
        "sessionStorage (API presence)",
        () => typeof win?.sessionStorage !== "undefined"
      ),
      field(
        "wasm",
        "WebAssembly (API presence; execution may be blocked by CSP)",
        () => typeof globalThis.WebAssembly !== "undefined"
      ),
      field("hardwareConcurrency", "navigator.hardwareConcurrency", () => nav?.hardwareConcurrency),
      field("maxTouchPoints", "navigator.maxTouchPoints", () => nav?.maxTouchPoints),
    ],
  }
  const app: EnvironmentSection = {
    id: "app",
    fields: [
      field("webVersion", "profile.appVersion", () => options.appVersion),
      field("webBuild", "profile.appBuild", () => options.appBuild),
      field(
        "bridgeVersion",
        "HarmonyHost.protocolVersion",
        () => globalThis.__orahakoHarmony?.protocolVersion
      ),
    ],
  }
  let nativeCollectedAt: string | null = null
  let nativeSections: readonly EnvironmentSection[]
  try {
    if (options.platform !== "harmony") throw new Error("NOT_APPLICABLE")
    const native = await options.readNative(signal)
    nativeSections = native.sections
    nativeCollectedAt = native.collectedAt
  } catch {
    nativeSections = (["system", "build", "device", "app", "arkweb"] as const).map((id) => ({
      id,
      fields: [
        {
          key: "harmonyEnvironment",
          source: "app.getEnvironmentInfo",
          value: null,
          status: options.platform === "harmony" ? "error" : "not-applicable",
        },
      ],
    }))
  }
  const ids: readonly EnvironmentSectionId[] = ["system", "build", "device", "app", "arkweb", "web"]
  const sections = ids.map(
    (id): EnvironmentSection => ({
      id,
      fields: [
        ...(nativeSections.find((section) => section.id === id)?.fields ?? []),
        ...(id === "app" ? app.fields : id === "web" ? web.fields : []),
      ],
    })
  )
  return {
    platform: options.platform,
    collectedAt: new Date().toISOString(),
    nativeCollectedAt,
    sections,
    nativeCapabilities: options.capabilities,
  }
}
