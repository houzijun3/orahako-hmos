import { DoorOpen } from "lucide-react"
import {
  defineDictionary,
  PLUGIN_API_VERSION,
  type PluginAppNavigationDefinition,
  type PluginManifest,
} from "@orahako/sdk"

export const FREE_ROOMS_ID = "orahako.free-rooms"

export const FREE_ROOMS_INJECT = [
  "ui",
  "slots",
  "router",
  "i18n",
  "storage",
  "provider",
  "session",
  "query",
  "http",
] as const

export const freeRoomsManifest: PluginManifest = {
  id: FREE_ROOMS_ID,
  name: "空教室",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "feature",
  entry: "index.js",
  description: "按教学楼与时段快速查找当前空闲的自习教室",
  inject: [...FREE_ROOMS_INJECT],
}

export const freeRoomsTitleDictionary = defineDictionary({
  zh: { title: "空教室" },
  en: { title: "Free Rooms" },
})

export const freeRoomsNavSpec: PluginAppNavigationDefinition = {
  id: "free-rooms",
  title: "空教室",
  titleKey: "title",
  page: "index",
  icon: DoorOpen,
  group: "academic",
  order: 40,
  capability: "schoolSchedule",
}
