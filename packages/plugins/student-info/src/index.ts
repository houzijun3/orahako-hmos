import { refreshActiveQueries } from "@orahako/academic-kit"
import { hasSlice, requireSlice, type StudentInfo } from "@orahako/academic-sdk"
import { definePlugin } from "@orahako/sdk"
import { studentInfoDictionary, type StudentInfoDictionary } from "./dictionary"
import { STUDENT_INFO_ID, studentInfoManifest, studentInfoNavSpec } from "./meta"
import { StudentInfoPage, type StudentInfoPageInject, type StudentInfoPageProps } from "./page"

export const STUDENT_INFO_PLUGIN_ID = STUDENT_INFO_ID

const LONG_TTL_MS = 1000 * 60 * 60 * 24 * 7

export type { StudentInfoDictionary, StudentInfoPageInject, StudentInfoPageProps }

export const studentInfoPlugin = definePlugin({
  manifest: studentInfoManifest,
  inject: ["ui", "i18n", "provider", "session", "query"] as const,
  apply(ctx) {
    const { ui, i18n, provider, session, query } = ctx
    i18n.register(studentInfoDictionary)
    let disposed = false

    query.registerPolicy("student-info", { ttl: LONG_TTL_MS, persist: true })

    const studentInfoSource = query.source<StudentInfo, "studentProfile">({
      feature: "student-info",
      slice: "studentProfile",
      enabled: () =>
        !disposed &&
        session.getSnapshot().isAuthenticated &&
        hasSlice(provider.getSnapshot().provider, "studentProfile"),
      fetcher: (activeProvider) => requireSlice(activeProvider, "studentProfile").getStudentInfo(),
    })

    ui.registerPage(
      {
        id: "index",
        route: "student-info",
        title: "学生信息",
        titleKey: "pageTitle",
        capability: "studentProfile",
        parent: "me",
        dictionary: studentInfoDictionary,
        pullRefresh: { onRefresh: () => refreshActiveQueries(query) },
        inject: (): StudentInfoPageInject => ({
          hooks: {
            student: studentInfoSource,
          },
        }),
      },
      StudentInfoPage
    )

    ui.registerNavigation(studentInfoNavSpec)

    ctx.effect(() => () => {
      disposed = true
    })
  },
})

export default studentInfoPlugin
