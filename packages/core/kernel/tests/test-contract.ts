export interface KernelTelemetryService {
  readonly endpoint: string | null
  track(
    payload: Readonly<Record<string, unknown>>,
    options: { readonly enabled: boolean }
  ): Promise<{
    readonly tracked: boolean
    readonly reason: "sent" | "disabled"
    readonly date: string | null
  }>
}

import "@orahako/sdk"

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    kernelTelemetry: KernelTelemetryService
  }
}
