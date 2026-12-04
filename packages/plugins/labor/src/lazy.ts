import { defineLazyPlugin } from "@orahako/sdk"
import { laborManifest, laborNavSpec, laborTitleDictionary } from "./meta"

export const lazyLaborPlugin = defineLazyPlugin({
  manifest: laborManifest,
  pages: [
    {
      id: "index",
      route: "labor",
      title: "劳动教育",
      titleKey: "labor.title",
      capability: "labor",
      dictionary: laborTitleDictionary,
    },
  ],
  navigation: [laborNavSpec],
  load: () => import("./index"),
})

export default lazyLaborPlugin
