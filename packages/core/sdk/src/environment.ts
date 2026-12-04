/** Read-only diagnostic values. Missing and unsupported values never masquerade as zero/false. */
export type EnvironmentFieldStatus =
  | "ok"
  | "not-provided"
  | "unsupported"
  | "error"
  | "not-applicable"
export interface EnvironmentField {
  readonly key: string
  readonly source: string
  readonly value: string | number | boolean | null
  readonly status: EnvironmentFieldStatus
}
export type EnvironmentSectionId = "system" | "build" | "device" | "app" | "arkweb" | "web"
export interface EnvironmentSection {
  readonly id: EnvironmentSectionId
  readonly fields: readonly EnvironmentField[]
}
export interface HarmonyEnvironmentInfo {
  readonly collectedAt: string
  readonly sections: readonly EnvironmentSection[]
}
