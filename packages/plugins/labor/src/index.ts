import { refreshActiveQueries } from "@orahako/academic-kit"
import {
  hasSlice,
  requireSlice,
  type EnrollableActivity,
  type LaborRecord,
  type LaborSummary,
} from "@orahako/academic-sdk"
import { definePlugin } from "@orahako/sdk"
import { laborDictionary, type LaborDictionary } from "./dictionary"
import { LABOR_ID, laborManifest, laborNavSpec } from "./meta"
import {
  LaborPage,
  laborUiStore,
  type LaborPageInject,
  type LaborPageProps,
  type LaborTab,
  type LaborUiState,
  type LaborUiStoreInstance,
} from "./page"

export const LABOR_PLUGIN_ID = LABOR_ID

const ONE_HOUR_TTL_MS = 1000 * 60 * 60
const SIX_HOUR_TTL_MS = 1000 * 60 * 60 * 6

export type {
  LaborDictionary,
  LaborPageInject,
  LaborPageProps,
  LaborTab,
  LaborUiState,
  LaborUiStoreInstance,
}

export const laborPlugin = definePlugin({
  manifest: laborManifest,
  inject: ["ui", "i18n", "provider", "session", "query"] as const,
  apply(ctx) {
    const { ui, i18n, provider, session, query } = ctx
    i18n.register(laborDictionary)

    let disposed = false
    const uiStore = laborUiStore.create()

    query.registerPolicy("labor-summary", { ttl: SIX_HOUR_TTL_MS, persist: true })
    query.registerPolicy("labor-records", { ttl: SIX_HOUR_TTL_MS, persist: true })
    query.registerPolicy("labor-activities", { ttl: ONE_HOUR_TTL_MS, persist: true })

    const isEnabled = (): boolean =>
      !disposed &&
      session.getSnapshot().isAuthenticated &&
      hasSlice(provider.getSnapshot().provider, "labor")

    const summarySource = query.source<LaborSummary, "labor">({
      feature: "labor-summary",
      slice: "labor",
      enabled: isEnabled,
      fetcher: (activeProvider) => requireSlice(activeProvider, "labor").getLaborSummary(),
    })

    const recordsSource = query.source<LaborRecord[], "labor">({
      feature: "labor-records",
      slice: "labor",
      enabled: isEnabled,
      fetcher: (activeProvider) => requireSlice(activeProvider, "labor").getLaborRecords(),
    })

    const activitiesSource = query.source<EnrollableActivity[], "labor">({
      feature: "labor-activities",
      slice: "labor",
      enabled: isEnabled,
      fetcher: (activeProvider) => requireSlice(activeProvider, "labor").getLaborActivities(),
    })

    ui.registerPage(
      {
        id: "index",
        route: "labor",
        title: "劳动教育",
        titleKey: "labor.title",
        capability: "labor",
        dictionary: laborDictionary,
        store: uiStore,
        pullRefresh: { onRefresh: () => refreshActiveQueries(query) },
        inject: (): LaborPageInject => ({
          hooks: {
            summary: summarySource,
            records: recordsSource,
            activities: activitiesSource,
          },
        }),
      },
      LaborPage
    )

    ui.registerNavigation(laborNavSpec)

    ctx.effect(() => () => {
      disposed = true
      uiStore.dispose()
    })
  },
})

export default laborPlugin
