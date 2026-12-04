import { Puzzle } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const PLUGIN_MANAGER_ID = "orahako.plugin-manager"

export const pluginManagerManifest: PluginManifest = {
  id: PLUGIN_MANAGER_ID,
  name: "插件管理",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  providerIndependent: true,
  required: true,
  entry: "index.js",
  inject: ["ui", "slots", "router", "i18n", "storage", "pluginManager", "packageRuntime"],
  description: "管理已安装插件、外部 ZIP 侧载、应用 Shell 选择与插件市场",
}

export const pluginManagerTitleDictionary = defineDictionary({
  zh: { title: "插件", detailTitle: "插件详情" },
  en: { title: "Plugins", detailTitle: "Plugin details" },
})

export const pluginManagerNavSpec: PluginAppNavigationDefinition = {
  id: "plugins",
  title: "插件",
  titleKey: "title",
  page: "plugins",
  icon: Puzzle,
  group: "account",
  order: 90,
}
