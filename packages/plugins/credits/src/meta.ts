import { Lightbulb } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const CREDITS_ID = "orahako.credits"

export const creditsManifest: PluginManifest = {
  id: CREDITS_ID,
  name: "双创学分",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  description: "创新创业学分汇总、申报记录、认定记录与竞赛活动库查询",
  inject: ["ui", "slots", "router", "i18n", "provider", "session", "query"],
}

export const creditsTitleDictionary = defineDictionary({
  zh: { credits: { nav: "双创学分", title: "双创学分" } },
  en: { credits: { nav: "Innovation Credits", title: "Innovation Credits" } },
})

export const creditsNavSpec: PluginAppNavigationDefinition = {
  id: "credits",
  title: "双创学分",
  titleKey: "credits.nav",
  page: "index",
  icon: Lightbulb,
  group: "platform",
  order: 20,
  capability: "credits",
}
