import { defineLazyPlugin } from "@orahako/sdk"
import { trainingPlanManifest, trainingPlanNavSpec, trainingPlanTitleDictionary } from "./meta"

export const lazyTrainingPlanPlugin = defineLazyPlugin({
  manifest: trainingPlanManifest,
  pages: [
    {
      id: "index",
      route: "training-plan",
      title: "培养方案",
      titleKey: "pageTitle",
      capability: "trainingPlan",
      dictionary: trainingPlanTitleDictionary,
    },
  ],
  navigation: [trainingPlanNavSpec],
  load: () => import("./index"),
})

export default lazyTrainingPlanPlugin
