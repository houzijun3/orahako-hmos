import { defineLazyPlugin } from "@orahako/sdk"
import { freeRoomsManifest, freeRoomsNavSpec, freeRoomsTitleDictionary } from "./meta"

export const lazyFreeRoomsPlugin = defineLazyPlugin({
  manifest: freeRoomsManifest,
  pages: [
    {
      id: "index",
      route: "free-rooms",
      title: "空教室",
      titleKey: "title",
      capability: "schoolSchedule",
      requiresProvider: true,
      dictionary: freeRoomsTitleDictionary,
    },
  ],
  navigation: [freeRoomsNavSpec],
  load: () => import("./index"),
})

export default lazyFreeRoomsPlugin
