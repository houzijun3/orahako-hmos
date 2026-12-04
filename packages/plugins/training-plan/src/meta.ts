import { BookOpen } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const TRAINING_PLAN_ID = "orahako.training-plan"

export const trainingPlanManifest: PluginManifest = {
  id: TRAINING_PLAN_ID,
  name: "培养方案",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  description: "学业完成情况、重新计算与个人培养方案课程列表",
  inject: ["ui", "i18n", "provider", "session", "query", "http"],
}

export const trainingPlanTitleDictionary = defineDictionary({
  zh: { pageTitle: "培养方案", navTitle: "培养方案" },
  en: { pageTitle: "Training Plan", navTitle: "Training Plan" },
})

export const trainingPlanNavSpec: PluginAppNavigationDefinition = {
  id: "training-plan",
  title: "培养方案",
  titleKey: "navTitle",
  page: "index",
  icon: BookOpen,
  group: "academic",
  order: 50,
  capability: "trainingPlan",
}
