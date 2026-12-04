import type { ObservableSource } from "@orahako/sdk"

export interface PluginProfileService {
  readonly avatarUrl: ObservableSource<string | null>
}

declare module "@orahako/sdk" {
  interface OrahakoServiceMap {
    profile: PluginProfileService
  }
}
