import { refreshActiveQueries } from "@orahako/academic-kit"
import {
  hasSlice,
  requireSlice,
  type AcademicCompletion,
  type AcademicWarning,
  type TrainingPlan,
} from "@orahako/academic-sdk"
import { definePlugin, type NetworkTaskHandle } from "@orahako/sdk"
import { trainingPlanDictionary, type TrainingPlanDictionary } from "./dictionary"
import { TRAINING_PLAN_ID, trainingPlanManifest, trainingPlanNavSpec } from "./meta"
import {
  TrainingPlanPage,
  type TrainingPlanFilterInput,
  type TrainingPlanPageInject,
  type TrainingPlanPageProps,
} from "./page"

export const TRAINING_PLAN_PLUGIN_ID = TRAINING_PLAN_ID

const DEFAULT_TTL_MS = 1000 * 60 * 60 * 24

export type {
  TrainingPlanDictionary,
  TrainingPlanFilterInput,
  TrainingPlanPageInject,
  TrainingPlanPageProps,
}

export const trainingPlanPlugin = definePlugin({
  manifest: trainingPlanManifest,
  inject: ["ui", "i18n", "provider", "session", "query", "http"] as const,
  apply(ctx) {
    const { ui, i18n, provider, session, query, http } = ctx
    i18n.register(trainingPlanDictionary)
    let disposed = false
    let activeRecalcTask: NetworkTaskHandle | null = null

    query.registerPolicy("training-plan", { ttl: DEFAULT_TTL_MS, persist: true })
    query.registerPolicy("academic-completion", { ttl: DEFAULT_TTL_MS, persist: true })
    query.registerPolicy("academic-warnings", { ttl: DEFAULT_TTL_MS, persist: true })

    const plansSource = query.source<TrainingPlan[], "trainingPlan">({
      feature: "training-plan",
      slice: "trainingPlan",
      enabled: () =>
        !disposed &&
        session.getSnapshot().isAuthenticated &&
        hasSlice(provider.getSnapshot().provider, "trainingPlan"),
      fetcher: (activeProvider) => requireSlice(activeProvider, "trainingPlan").getTrainingPlan(),
    })

    const completionSource = query.source<AcademicCompletion, "trainingPlan">({
      feature: "academic-completion",
      slice: "trainingPlan",
      enabled: () =>
        !disposed &&
        session.getSnapshot().isAuthenticated &&
        Boolean(provider.getSnapshot().provider?.slices.trainingPlan?.getAcademicCompletion),
      fetcher: async (activeProvider) => {
        const slice = requireSlice(activeProvider, "trainingPlan")
        if (!slice.getAcademicCompletion) {
          throw new Error("Academic completion query is unavailable")
        }
        return slice.getAcademicCompletion()
      },
    })

    const warningsSource = query.source<AcademicWarning[], "trainingPlan">({
      feature: "academic-warnings",
      slice: "trainingPlan",
      enabled: () =>
        !disposed &&
        session.getSnapshot().isAuthenticated &&
        Boolean(provider.getSnapshot().provider?.slices.trainingPlan?.getAcademicWarnings),
      fetcher: async (activeProvider) => {
        const slice = requireSlice(activeProvider, "trainingPlan")
        if (!slice.getAcademicWarnings) {
          throw new Error("Academic warnings query is unavailable")
        }
        return slice.getAcademicWarnings()
      },
    })

    const recalculateCompletion = async (): Promise<AcademicCompletion> => {
      const activeProvider = provider.getActive()
      const slice = requireSlice(activeProvider, "trainingPlan")
      if (!slice.recalculateAcademicCompletion) {
        throw new Error("Academic completion recalculation is unavailable")
      }
      // Recalculation polls the backend periodically; tracking it as a single
      // network activity task keeps the top-bar indicator steady across poll gaps.
      const task = http.activity.beginTask({
        label: i18n.translate(
          TRAINING_PLAN_PLUGIN_ID,
          "academic.recalculatingTask",
          i18n.locale.getSnapshot()
        ),
        total: 1,
      })
      activeRecalcTask = task
      try {
        const updated = await slice.recalculateAcademicCompletion()
        query.invalidate({ feature: "academic-completion" })
        query.invalidate({ feature: "academic-warnings" })
        query.invalidate({ feature: "training-plan" })
        await completionSource.getSnapshot().refresh()
        task.report("ok")
        return updated
      } catch (err) {
        task.report("error")
        throw err
      } finally {
        if (activeRecalcTask === task) activeRecalcTask = null
      }
    }

    ui.registerPage(
      {
        id: "index",
        route: "training-plan",
        title: "培养方案",
        titleKey: "pageTitle",
        capability: "trainingPlan",
        dictionary: trainingPlanDictionary,
        pullRefresh: { onRefresh: () => refreshActiveQueries(query) },
        inject: (): TrainingPlanPageInject => ({
          hooks: {
            plans: plansSource,
            completion: completionSource,
            warnings: warningsSource,
            provider: provider.state,
          },
          recalculateCompletion,
        }),
      },
      TrainingPlanPage
    )

    ui.registerNavigation(trainingPlanNavSpec)

    ctx.effect(() => () => {
      disposed = true
      activeRecalcTask?.cancel()
      activeRecalcTask = null
    })
  },
})

export default trainingPlanPlugin
