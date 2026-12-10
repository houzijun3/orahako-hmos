import "@orahako/sdk"
import type {
  PluginDetailFooterSlotOwner,
  PluginMarketToolbarSlotOwner,
  PluginMarketViewSlotOwner,
} from "@orahako/sdk"

declare module "@orahako/sdk" {
  interface SlotMap {
    "plugins.market.toolbar": {
      kind: "list"
      owner: PluginMarketToolbarSlotOwner
    }
    "plugins.market.view": {
      kind: "chain"
      owner: PluginMarketViewSlotOwner
    }
    "plugins.detail.footer": {
      kind: "list"
      owner: PluginDetailFooterSlotOwner
    }
  }
}

export const PLUGIN_MANAGER_PAGE_CHILDREN = {
  "plugins.market.toolbar": { kind: "list" },
  "plugins.market.view": { kind: "chain" },
  "plugins.detail.footer": { kind: "list" },
} as const

export const PLUGIN_DETAIL_PAGE_CHILDREN = {
  "plugins.detail.footer": { kind: "list" },
} as const
