import { CalendarDays } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const SCHOOL_SCHEDULE_ID = "orahako.school-schedule"

export const SCHOOL_SCHEDULE_INJECT = [
  "ui",
  "router",
  "i18n",
  "storage",
  "provider",
  "session",
  "query",
] as const

export const schoolScheduleManifest: PluginManifest = {
  id: SCHOOL_SCHEDULE_ID,
  name: "全校课表",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  description: "查询行政班与教室的完整周课表",
  inject: [...SCHOOL_SCHEDULE_INJECT],
}

export const schoolScheduleTitleDictionary = defineDictionary({
  zh: { title: "全校课表" },
  en: { title: "School Schedules" },
})

export const schoolScheduleNavSpec: PluginAppNavigationDefinition = {
  id: "school-schedule",
  title: "全校课表",
  titleKey: "title",
  page: "index",
  icon: CalendarDays,
  group: "academic",
  order: 45,
  capability: "schoolSchedule",
}
