import type { ObservableSource } from "@orahako/sdk"

export type AnalyticsTrackReason = "sent" | "disabled" | "duplicate" | "unavailable" | "failed"

export interface AnalyticsTrackOptions {
  readonly enabled: boolean
  readonly oncePerDay?: boolean
  readonly dedupeKey?: string
  readonly retryFailed?: boolean
}

export interface LaunchAnalyticsPayload extends Record<string, unknown> {
  readonly app: string
  readonly version: string
  readonly harmonyVersion?: string
  readonly platform: string
  readonly osName?: string
  readonly osVersion?: string
  readonly androidSdk?: number
  readonly deviceModel?: string
  readonly manufacturer?: string
  readonly webviewVersion?: string
  readonly viewport: string
  readonly screen: string
  readonly ua: string
  readonly launchId: string
  readonly installationId: string
  readonly launchType: "cold"
  readonly occurredAt: string
}

export interface AnalyticsTrackResult {
  readonly tracked: boolean
  readonly reason: AnalyticsTrackReason
  readonly date: string | null
}

export interface PluginAnalyticsService {
  readonly endpoint: string | null
  readonly consent: ObservableSource<boolean>
  setConsent(enabled: boolean): void
  track(
    payload: Readonly<Record<string, unknown>>,
    options: AnalyticsTrackOptions
  ): Promise<AnalyticsTrackResult>
}

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    analytics: PluginAnalyticsService
  }
}
