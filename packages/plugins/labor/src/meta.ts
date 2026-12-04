import { Hammer } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const LABOR_ID = "orahako.labor"

export const laborManifest: PluginManifest = {
  id: LABOR_ID,
  name: "劳动教育",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  description: "劳动教育学分汇总、劳动记录与活动报名查询",
  inject: ["ui", "i18n", "provider", "session", "query"],
}

export const laborTitleDictionary = defineDictionary({
  zh: { labor: { nav: "劳动教育", title: "劳动教育" } },
  en: { labor: { nav: "Labor Education", title: "Labor Education" } },
})

export const laborNavSpec: PluginAppNavigationDefinition = {
  id: "labor",
  title: "劳动教育",
  titleKey: "labor.nav",
  page: "index",
  icon: Hammer,
  group: "platform",
  order: 10,
  capability: "labor",
}
