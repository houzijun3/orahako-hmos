import {
  createObservableSource,
  definePlugin,
  getPlatform,
  isCapacitor,
  PLUGIN_API_VERSION,
  type PluginConfig,
} from "@orahako/sdk"
import { AnalyticsSettingsToggle, type AnalyticsSettingsToggleInject } from "./components"
import type { LaunchAnalyticsPayload, PluginAnalyticsService } from "./contract"
import { analyticsDictionary } from "./dictionary"
import { ConfiguredAnalyticsService } from "./service"
import { analyticsConsentStore } from "./store"

export const ANALYTICS_PLUGIN_ID = "orahako.analytics"
export const APP_LAUNCH_DEDUPE_KEY = "app-launch"
const INSTALLATION_ID_STORAGE_KEY = "installation-id"

export interface AnalyticsPluginConfig extends PluginConfig {
  readonly endpoint?: string
  readonly appId?: string
  readonly appVersion: string
  readonly harmonyVersion?: string
}

export const analyticsConfigSchema = {
  type: "object",
  properties: {
    endpoint: { type: "string", minLength: 1 },
    appId: { type: "string", minLength: 1 },
    appVersion: { type: "string", minLength: 1 },
    harmonyVersion: { type: "string", minLength: 1 },
  },
  required: ["appVersion"],
  additionalProperties: false,
} as const

export interface NativeDeviceTelemetry {
  readonly osName?: string
  readonly osVersion?: string
  readonly androidSdk?: number
  readonly deviceModel?: string
  readonly manufacturer?: string
  readonly webviewVersion?: string
}

export interface LaunchAnalyticsPayloadInput {
  readonly appId: string
  readonly appVersion: string
  readonly harmonyVersion?: string
  readonly installationId?: string
  readonly launchId?: string
  readonly occurredAt?: string
  readonly device?: NativeDeviceTelemetry
}

function cleanTelemetryText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export async function readNativeDeviceTelemetry(): Promise<NativeDeviceTelemetry | undefined> {
  if (!isCapacitor()) return undefined
  try {
    const { Device } = await import("@capacitor/device")
    const info = await Device.getInfo()
    const osName =
      info.operatingSystem === "android"
        ? "Android"
        : info.operatingSystem === "ios"
          ? "iOS"
          : undefined
    const osVersion = cleanTelemetryText(info.osVersion)
    const androidSdk =
      typeof info.androidSDKVersion === "number" &&
      Number.isInteger(info.androidSDKVersion) &&
      info.androidSDKVersion > 0
        ? info.androidSDKVersion
        : undefined
    const deviceModel = cleanTelemetryText(info.model)
    const manufacturer = cleanTelemetryText(info.manufacturer)
    const webviewVersion = cleanTelemetryText(info.webViewVersion)
    return {
      ...(osName ? { osName } : {}),
      ...(osVersion ? { osVersion } : {}),
      ...(androidSdk !== undefined ? { androidSdk } : {}),
      ...(deviceModel ? { deviceModel } : {}),
      ...(manufacturer ? { manufacturer } : {}),
      ...(webviewVersion ? { webviewVersion } : {}),
    }
  } catch {
    return undefined
  }
}

export function buildLaunchAnalyticsPayload(
  input: LaunchAnalyticsPayloadInput
): LaunchAnalyticsPayload {
  const viewport =
    typeof window !== "undefined" ? `${window.innerWidth ?? 0}x${window.innerHeight ?? 0}` : "0x0"
  const screen =
    typeof window !== "undefined" && window.screen
      ? `${window.screen.width ?? 0}x${window.screen.height ?? 0}`
      : "0x0"
  const ua = typeof navigator !== "undefined" ? (navigator.userAgent ?? "") : ""
  const device = input.device

  return {
    app: input.appId,
    version: input.appVersion,
    ...(getPlatform() === "harmony" && input.harmonyVersion
      ? { harmonyVersion: input.harmonyVersion }
      : {}),
    platform: getPlatform(),
    ...(device?.osName ? { osName: device.osName } : {}),
    ...(device?.osVersion ? { osVersion: device.osVersion } : {}),
    ...(device?.androidSdk !== undefined ? { androidSdk: device.androidSdk } : {}),
    ...(device?.deviceModel ? { deviceModel: device.deviceModel } : {}),
    ...(device?.manufacturer ? { manufacturer: device.manufacturer } : {}),
    ...(device?.webviewVersion ? { webviewVersion: device.webviewVersion } : {}),
    viewport,
    screen,
    ua,
    launchId: input.launchId ?? crypto.randomUUID(),
    installationId: input.installationId ?? crypto.randomUUID(),
    launchType: "cold",
    occurredAt: input.occurredAt ?? new Date().toISOString(),
  }
}

export const analyticsPlugin = definePlugin({
  manifest: {
    id: ANALYTICS_PLUGIN_ID,
    name: "匿名统计",
    version: "1.0.0",
    apiVersion: PLUGIN_API_VERSION,
    kind: "runtime",
    provides: ["analytics"],
    providerIndependent: true,
    entry: "index.js",
    inject: ["slots", "i18n", "storage"],
  },
  inject: ["slots", "i18n", "storage"] as const,
  configSchema: analyticsConfigSchema,
  apply(ctx, config: AnalyticsPluginConfig) {
    const appId = config.appId?.trim() || "orahako"
    const tracker = new ConfiguredAnalyticsService({
      endpoint: config.endpoint,
      storage: ctx.storage.local,
    })
    const consentStore = analyticsConsentStore.create(ctx.storage)
    const consentSource = createObservableSource<boolean>(consentStore.source.getSnapshot().consent)

    let disposed = false
    let startupHandled = false
    let launchTrackStarted = false
    let installationIdPromise: Promise<string> | undefined
    const launchId = crypto.randomUUID()
    const occurredAt = new Date().toISOString()

    const getInstallationId = () => {
      installationIdPromise ??= (async () => {
        try {
          const persisted = await ctx.storage.local.getItem(INSTALLATION_ID_STORAGE_KEY)
          if (persisted) return persisted
        } catch {
          // Fall back to a stable process-local ID when storage cannot be read.
        }

        const installationId = crypto.randomUUID()
        try {
          await ctx.storage.local.setItem(INSTALLATION_ID_STORAGE_KEY, installationId)
        } catch {
          // The resolved promise keeps the fallback stable for this process.
        }
        return installationId
      })()
      return installationIdPromise
    }

    const triggerLaunchTrack = () => {
      if (disposed || launchTrackStarted) return
      launchTrackStarted = true
      void Promise.all([getInstallationId(), readNativeDeviceTelemetry()])
        .then(([installationId, device]) => {
          if (disposed) return
          return tracker.track(
            buildLaunchAnalyticsPayload({
              appId,
              appVersion: config.appVersion,
              harmonyVersion: config.harmonyVersion,
              installationId,
              launchId,
              occurredAt,
              ...(device ? { device } : {}),
            }),
            {
              enabled: true,
              retryFailed: true,
            }
          )
        })
        .catch(() => {
          // Telemetry errors must never disrupt UI startup.
        })
    }

    const setConsent = (enabled: boolean) => {
      if (disposed) return
      consentStore.actions.setConsent(enabled)
      consentSource.set(enabled)
      if (enabled) {
        triggerLaunchTrack()
      }
    }

    const unsubscribeConsent = consentStore.source.subscribe(() => {
      if (disposed) return
      consentSource.set(consentStore.source.getSnapshot().consent)
    })

    const handleHydratedStartup = () => {
      if (disposed || startupHandled || !consentStore.hydrated.getSnapshot()) return
      startupHandled = true

      const { consent, decided } = consentStore.source.getSnapshot()
      consentSource.set(consent)
      if (decided && consent) {
        triggerLaunchTrack()
      }
    }

    const unsubscribeHydrated = consentStore.hydrated.subscribe(handleHydratedStartup)
    handleHydratedStartup()

    const service: PluginAnalyticsService = {
      endpoint: tracker.endpoint,
      consent: {
        getSnapshot: consentSource.getSnapshot,
        subscribe: consentSource.subscribe,
      },
      setConsent,
      track: (payload, options) => tracker.track(payload, options),
    }

    ctx.effect(() => () => {
      disposed = true
      unsubscribeHydrated()
      unsubscribeConsent()
      tracker.dispose()
      consentStore.dispose()
    })

    ctx.i18n.register(analyticsDictionary)
    ctx.set("analytics", service)

    ctx.slots.inject("settings.general", () =>
      ctx.slots.register(
        {
          id: "analytics-consent-toggle",
          slot: "settings.general",
          dictionary: analyticsDictionary,
          store: consentStore,
          inject: (): AnalyticsSettingsToggleInject => ({
            onConsentChange: setConsent,
          }),
        },
        AnalyticsSettingsToggle
      )
    )
  },
})
