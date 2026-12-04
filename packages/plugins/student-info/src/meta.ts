import { UserRound } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const STUDENT_INFO_ID = "orahako.student-info"

export const studentInfoManifest: PluginManifest = {
  id: STUDENT_INFO_ID,
  name: "学生信息",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  description: "个人学籍与身份信息",
  inject: ["ui", "i18n", "provider", "session", "query"],
}

export const studentInfoTitleDictionary = defineDictionary({
  zh: { pageTitle: "学生信息", navTitle: "学生信息" },
  en: { pageTitle: "Student Info", navTitle: "Student Info" },
})

export const studentInfoNavSpec: PluginAppNavigationDefinition = {
  id: "student-info",
  title: "学生信息",
  titleKey: "navTitle",
  page: "index",
  icon: UserRound,
  group: "academic",
  order: 70,
  capability: "studentProfile",
}
