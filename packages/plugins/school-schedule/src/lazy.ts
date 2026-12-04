import { defineLazyPlugin } from "@orahako/sdk"
import {
  schoolScheduleManifest,
  schoolScheduleNavSpec,
  schoolScheduleTitleDictionary,
} from "./meta"

export const lazySchoolSchedulePlugin = defineLazyPlugin({
  manifest: schoolScheduleManifest,
  pages: [
    {
      id: "index",
      route: "school-schedule",
      title: "全校课表",
      titleKey: "title",
      capability: "schoolSchedule",
      requiresProvider: true,
      dictionary: schoolScheduleTitleDictionary,
    },
  ],
  navigation: [schoolScheduleNavSpec],
  load: () => import("./index"),
})

export default lazySchoolSchedulePlugin
