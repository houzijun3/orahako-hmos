import { FilePenLine } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const MAKEUP_EXAMS_ID = "orahako.makeup-exams"

export const makeupExamsManifest: PluginManifest = {
  id: MAKEUP_EXAMS_ID,
  name: "补考查询",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  description: "补考批次与课程查询及在线补考报名",
  inject: ["ui", "i18n", "provider", "session", "query"],
}

export const makeupExamsTitleDictionary = defineDictionary({
  zh: { navTitle: "补考查询", makeupExams: { title: "补考查询" } },
  en: { navTitle: "Makeup Exams", makeupExams: { title: "Makeup Exams" } },
})

export const makeupExamsNavSpec: PluginAppNavigationDefinition = {
  id: "makeup-exams",
  title: "补考查询",
  titleKey: "navTitle",
  page: "index",
  icon: FilePenLine,
  group: "academic",
  order: 35,
  capability: "makeupExams",
}
