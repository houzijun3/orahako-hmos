import { defineLazyPlugin } from "@orahako/sdk"
import { comprehensiveManifest, comprehensiveNavSpec, comprehensiveTitleDictionary } from "./meta"

export const lazyComprehensivePlugin = defineLazyPlugin({
  manifest: comprehensiveManifest,
  pages: [
    {
      id: "index",
      route: "comprehensive",
      title: "综合测评",
      titleKey: "pageTitle",
      capability: "comprehensive",
      dictionary: comprehensiveTitleDictionary,
    },
  ],
  navigation: [comprehensiveNavSpec],
  load: () => import("./index"),
})

export default lazyComprehensivePlugin
