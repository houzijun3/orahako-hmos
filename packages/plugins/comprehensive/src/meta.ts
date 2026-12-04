import { Gauge } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const COMPREHENSIVE_ID = "orahako.comprehensive"

export const comprehensiveManifest: PluginManifest = {
  id: COMPREHENSIVE_ID,
  name: "综合测评",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  description: "综测成绩、指标对比、历年总览与学业成绩报告",
  inject: ["ui", "slots", "router", "i18n", "provider", "session", "query"],
}

export const comprehensiveTitleDictionary = defineDictionary({
  zh: { pageTitle: "综合测评", navTitle: "综合测评" },
  en: { pageTitle: "Comprehensive Evaluation", navTitle: "Comprehensive Evaluation" },
})

export const comprehensiveNavSpec: PluginAppNavigationDefinition = {
  id: "comprehensive",
  title: "综合测评",
  titleKey: "navTitle",
  page: "index",
  icon: Gauge,
  group: "platform",
  order: 30,
  capability: "comprehensive",
}
