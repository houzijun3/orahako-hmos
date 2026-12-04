import { defineLazyPlugin } from "@orahako/sdk"
import { makeupExamsManifest, makeupExamsNavSpec, makeupExamsTitleDictionary } from "./meta"

export const lazyMakeupExamsPlugin = defineLazyPlugin({
  manifest: makeupExamsManifest,
  pages: [
    {
      id: "index",
      route: "makeup-exams",
      title: "补考查询",
      titleKey: "makeupExams.title",
      capability: "makeupExams",
      requiresProvider: true,
      dictionary: makeupExamsTitleDictionary,
    },
  ],
  navigation: [makeupExamsNavSpec],
  load: () => import("./index"),
})

export default lazyMakeupExamsPlugin
