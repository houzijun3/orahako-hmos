import {
  hasSlice,
  requireSlice,
  type MakeupExamBatch,
  type MakeupExamCourse,
  type MakeupExamSignupInput,
} from "@orahako/academic-sdk"
import { definePlugin } from "@orahako/sdk"
import { refreshActiveQueries } from "@orahako/academic-kit"
import { makeupExamsDictionary, type MakeupExamsDictionary } from "./dictionary"
import { MAKEUP_EXAMS_ID, makeupExamsManifest, makeupExamsNavSpec } from "./meta"
import { MakeupExamsPage, type MakeupExamsPageInject } from "./page"
import { createMakeupCourseQueryController, type MakeupCourseFilter } from "./query-source"

export const MAKEUP_EXAMS_PLUGIN_ID = MAKEUP_EXAMS_ID

export type { MakeupCourseFilter, MakeupExamsDictionary }

export const makeupExamsPlugin = definePlugin({
  manifest: makeupExamsManifest,
  inject: ["ui", "i18n", "provider", "session", "query"] as const,
  apply(ctx) {
    const { ui, i18n, provider, session, query } = ctx
    i18n.register(makeupExamsDictionary)
    let disposed = false

    const MAKEUP_EXAMS_TTL_MS = 15 * 60 * 1000
    query.registerPolicy("makeup-exam-batches", { ttl: MAKEUP_EXAMS_TTL_MS, persist: false })
    query.registerPolicy("makeup-exam-courses", { ttl: MAKEUP_EXAMS_TTL_MS, persist: false })

    const batchesSource = query.source<MakeupExamBatch[], "makeupExams">({
      feature: "makeup-exam-batches",
      slice: "makeupExams",
      enabled: () =>
        !disposed &&
        session.getSnapshot().isAuthenticated &&
        hasSlice(provider.getSnapshot().provider, "makeupExams"),
      fetcher: (activeProvider) =>
        requireSlice(activeProvider, "makeupExams").getMakeupExamBatches(),
    })

    const coursesController = createMakeupCourseQueryController((filter) =>
      query.source<MakeupExamCourse[], "makeupExams">({
        feature: "makeup-exam-courses",
        slice: "makeupExams",
        params: {
          batchId: filter.batchId ?? null,
          registered: filter.registered,
        },
        enabled: () =>
          !disposed &&
          Boolean(filter.batchId) &&
          session.getSnapshot().isAuthenticated &&
          hasSlice(provider.getSnapshot().provider, "makeupExams"),
        fetcher: (activeProvider) =>
          requireSlice(activeProvider, "makeupExams").getMakeupExamCourses({
            batchId: filter.batchId,
            registered: filter.registered,
          }),
      })
    )

    const signupMakeupExam = async (input: MakeupExamSignupInput): Promise<void> => {
      const activeProvider = provider.getActive()
      await requireSlice(activeProvider, "makeupExams").signupMakeupExam(input)
      await Promise.all([coursesController.refresh(), batchesSource.getSnapshot().refresh()])
    }

    ui.registerPage(
      {
        id: "index",
        route: "makeup-exams",
        title: "补考查询",
        titleKey: "makeupExams.title",
        capability: "makeupExams",
        requiresProvider: true,
        dictionary: makeupExamsDictionary,
        pullRefresh: { onRefresh: () => refreshActiveQueries(query) },
        inject: (): MakeupExamsPageInject => ({
          hooks: {
            batches: batchesSource,
            courses: coursesController.source,
          },
          selectCourseFilter: (filter) => {
            coursesController.setFilter(filter)
          },
          signupMakeupExam,
        }),
      },
      MakeupExamsPage
    )

    ui.registerNavigation(makeupExamsNavSpec)

    ctx.effect(() => () => {
      disposed = true
      coursesController.dispose()
    })
  },
})

export default makeupExamsPlugin
