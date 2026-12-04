import { defineLazyPlugin } from "@orahako/sdk"
import { creditsManifest, creditsNavSpec, creditsTitleDictionary } from "./meta"

export const lazyCreditsPlugin = defineLazyPlugin({
  manifest: creditsManifest,
  pages: [
    {
      id: "index",
      route: "credits",
      title: "双创学分",
      titleKey: "credits.title",
      capability: "credits",
      dictionary: creditsTitleDictionary,
    },
  ],
  navigation: [creditsNavSpec],
  load: () => import("./index"),
})

export default lazyCreditsPlugin
