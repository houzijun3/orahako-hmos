import {
  hasSlice,
  requireSlice,
  supportsPlugin,
  type ClassPeriod,
  type ClassroomInfo,
  type ClassroomQueryOptions,
  type CodeItem,
  type Course,
  type CurrentWeek,
  type MajorInfo,
  type ProviderQueryPolicy,
  type SchoolClassInfo,
  type SchoolClassQueryOptions,
  type TermCalendar,
} from "@orahako/academic-sdk"
import {
  createMinuteClockSource,
  createParameterizedQuerySource,
  refreshActiveQueries,
} from "@orahako/academic-kit"
import { createObservableSource, definePlugin, type RouteLocation } from "@orahako/sdk"
import { schoolScheduleDictionary, type SchoolScheduleDictionary } from "./dictionary"
import {
  SCHOOL_SCHEDULE_ID,
  SCHOOL_SCHEDULE_INJECT,
  schoolScheduleManifest,
  schoolScheduleNavSpec,
} from "./meta"
import {
  SchoolSchedulePage,
  type SchoolSchedulePageInject,
  type SchoolSchedulePageProps,
} from "./page"
import {
  FILTER_ALL,
  schoolScheduleFilterStore,
  schoolSchedulePrefsStore,
  type SchoolScheduleFilterState,
  type SchoolScheduleFilterStoreInstance,
  type SchoolSchedulePrefsState,
  type SchoolSchedulePrefsStoreInstance,
  type SchoolScheduleTab,
  type SelectedClassroom,
  type SelectedSchoolClass,
} from "./store"

export const SCHOOL_SCHEDULE_PLUGIN_ID = SCHOOL_SCHEDULE_ID

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

const SCHOOL_SCHEDULE_QUERY_POLICIES: Readonly<Record<string, ProviderQueryPolicy>> = {
  "current-week": { ttl: 12 * HOUR_MS, persist: true },
  "term-calendar": { ttl: 7 * DAY_MS, persist: true },
  "class-periods": { ttl: 7 * DAY_MS, persist: true },
  "school-grade-years": { ttl: 7 * DAY_MS, persist: true },
  "school-departments": { ttl: 7 * DAY_MS, persist: true },
  "school-majors": { ttl: 7 * DAY_MS, persist: true },
  "school-classes": { ttl: DAY_MS, persist: true },
  "school-class-schedule": { ttl: 7 * DAY_MS, persist: true },
  "school-campuses": { ttl: 7 * DAY_MS, persist: true },
  "school-buildings": { ttl: 7 * DAY_MS, persist: true },
  "school-classrooms": { ttl: 7 * DAY_MS, persist: true },
  "school-classroom-schedule": { ttl: 7 * DAY_MS, persist: true },
}

export type {
  SchoolScheduleDictionary,
  SchoolScheduleFilterState,
  SchoolScheduleFilterStoreInstance,
  SchoolSchedulePageInject,
  SchoolSchedulePageProps,
  SchoolSchedulePrefsState,
  SchoolSchedulePrefsStoreInstance,
  SchoolScheduleTab,
  SelectedClassroom,
  SelectedSchoolClass,
}

export const schoolSchedulePlugin = definePlugin({
  manifest: schoolScheduleManifest,
  inject: SCHOOL_SCHEDULE_INJECT,
  apply(ctx) {
    const { ui, router, i18n, storage, provider, session, query } = ctx
    i18n.register(schoolScheduleDictionary)
    for (const [feature, policy] of Object.entries(SCHOOL_SCHEDULE_QUERY_POLICIES)) {
      query.registerPolicy(feature, policy)
    }

    let disposed = false
    const prefsStore = schoolSchedulePrefsStore.create(storage)
    const filterStore = schoolScheduleFilterStore.create()
    const minuteClock = createMinuteClockSource()

    // Combined state snapshot for parameterized query sources that depend on both prefs & view state.
    const combinedState = createObservableSource<{
      readonly prefs: SchoolSchedulePrefsState
      readonly filter: SchoolScheduleFilterState
    }>({
      prefs: prefsStore.source.getSnapshot(),
      filter: filterStore.source.getSnapshot(),
    })
    const syncCombined = () => {
      if (disposed) return
      combinedState.set({
        prefs: prefsStore.source.getSnapshot(),
        filter: filterStore.source.getSnapshot(),
      })
    }
    const unsubPrefs = prefsStore.source.subscribe(syncCombined)
    const unsubFilter = filterStore.source.subscribe(syncCombined)

    const isSchoolScheduleEnabled = (): boolean =>
      !disposed &&
      session.getSnapshot().isAuthenticated &&
      supportsPlugin(
        provider.getSnapshot().provider?.supportedPlugins,
        SCHOOL_SCHEDULE_PLUGIN_ID
      ) &&
      hasSlice(provider.getSnapshot().provider, "schoolSchedule")

    const currentWeekSource = query.source<CurrentWeek, "timetable">({
      feature: "current-week",
      slice: "timetable",
      enabled: () =>
        isSchoolScheduleEnabled() &&
        Boolean(provider.getSnapshot().provider?.slices.timetable?.getCurrentWeek),
      fetcher: async (activeProvider) => {
        const timetable = requireSlice(activeProvider, "timetable")
        if (!timetable.getCurrentWeek) {
          throw new Error("Current week query is unavailable")
        }
        return timetable.getCurrentWeek()
      },
    })

    const termCalendarSource = query.source<TermCalendar, "timetable">({
      feature: "term-calendar",
      slice: "timetable",
      enabled: () =>
        isSchoolScheduleEnabled() &&
        Boolean(provider.getSnapshot().provider?.slices.timetable?.getTermCalendar),
      fetcher: async (activeProvider) => {
        const timetable = requireSlice(activeProvider, "timetable")
        if (!timetable.getTermCalendar) {
          throw new Error("Term calendar query is unavailable")
        }
        return timetable.getTermCalendar()
      },
    })

    const periodsSource = query.source<ClassPeriod[], "timetable">({
      feature: "class-periods",
      slice: "timetable",
      enabled: () =>
        isSchoolScheduleEnabled() &&
        Boolean(provider.getSnapshot().provider?.slices.timetable?.getClassPeriods),
      fetcher: async (activeProvider) => {
        const timetable = requireSlice(activeProvider, "timetable")
        if (!timetable.getClassPeriods) {
          throw new Error("Class periods query is unavailable")
        }
        return timetable.getClassPeriods()
      },
    })

    const gradeYearsSource = createParameterizedQuerySource<
      SchoolSchedulePrefsState,
      boolean,
      CodeItem[]
    >({
      state: prefsStore.source,
      selectKey: (state) => state.tab === "class",
      serializeKey: (active) => (active ? "1" : "0"),
      resolveSource: (active) =>
        active
          ? query.source<CodeItem[], "schoolSchedule">({
              feature: "school-grade-years",
              slice: "schoolSchedule",
              enabled: isSchoolScheduleEnabled,
              fetcher: (activeProvider) =>
                requireSlice(activeProvider, "schoolSchedule").getSchoolGradeYears(),
            })
          : null,
    })

    const departmentsSource = createParameterizedQuerySource<
      SchoolSchedulePrefsState,
      boolean,
      CodeItem[]
    >({
      state: prefsStore.source,
      selectKey: (state) => state.tab === "class",
      serializeKey: (active) => (active ? "1" : "0"),
      resolveSource: (active) =>
        active
          ? query.source<CodeItem[], "schoolSchedule">({
              feature: "school-departments",
              slice: "schoolSchedule",
              enabled: isSchoolScheduleEnabled,
              fetcher: (activeProvider) =>
                requireSlice(activeProvider, "schoolSchedule").getSchoolDepartments(),
            })
          : null,
    })

    const majorsSource = createParameterizedQuerySource<
      SchoolSchedulePrefsState,
      { readonly active: boolean; readonly department: string | undefined },
      MajorInfo[]
    >({
      state: prefsStore.source,
      selectKey: (state) => ({
        active: state.tab === "class",
        department: state.department === FILTER_ALL ? undefined : state.department,
      }),
      serializeKey: ({ active, department }) => `${active ? "1" : "0"}:${department ?? ""}`,
      resolveSource: ({ active, department }) =>
        active
          ? query.source<MajorInfo[], "schoolSchedule">({
              feature: "school-majors",
              slice: "schoolSchedule",
              params: department,
              releaseOnInactive: true,
              enabled: isSchoolScheduleEnabled,
              fetcher: (activeProvider) =>
                requireSlice(activeProvider, "schoolSchedule").getSchoolMajors(department),
            })
          : null,
    })

    const classesSource = createParameterizedQuerySource<
      { readonly prefs: SchoolSchedulePrefsState; readonly filter: SchoolScheduleFilterState },
      SchoolClassQueryOptions | null,
      SchoolClassInfo[]
    >({
      state: combinedState,
      selectKey: ({ prefs, filter }) => {
        if (prefs.tab !== "class" || filter.selectedClass !== null) return null
        const hasFilter =
          prefs.grade !== FILTER_ALL ||
          prefs.department !== FILTER_ALL ||
          prefs.major !== FILTER_ALL
        if (!hasFilter) return null
        return {
          ...(prefs.grade !== FILTER_ALL ? { grade: prefs.grade } : {}),
          ...(prefs.department !== FILTER_ALL ? { department: prefs.department } : {}),
          ...(prefs.major !== FILTER_ALL ? { major: prefs.major } : {}),
        }
      },
      serializeKey: (filter) => JSON.stringify(filter),
      resolveSource: (filter) => {
        if (!filter) return null
        return query.source<SchoolClassInfo[], "schoolSchedule">({
          feature: "school-classes",
          slice: "schoolSchedule",
          params: filter,
          releaseOnInactive: true,
          enabled: isSchoolScheduleEnabled,
          fetcher: (activeProvider) =>
            requireSlice(activeProvider, "schoolSchedule").getSchoolClasses(filter),
        })
      },
    })

    const classScheduleSource = createParameterizedQuerySource<
      { readonly prefs: SchoolSchedulePrefsState; readonly filter: SchoolScheduleFilterState },
      string | null,
      Course[]
    >({
      state: combinedState,
      selectKey: ({ prefs, filter }) =>
        prefs.tab === "class" ? (filter.selectedClass?.classId ?? null) : null,
      serializeKey: (classId) => classId ?? "",
      resolveSource: (classId) => {
        if (!classId) return null
        return query.source<Course[], "schoolSchedule">({
          feature: "school-class-schedule",
          slice: "schoolSchedule",
          params: [classId, undefined],
          releaseOnInactive: true,
          enabled: isSchoolScheduleEnabled,
          fetcher: (activeProvider) =>
            requireSlice(activeProvider, "schoolSchedule").getSchoolClassSchedule(classId),
        })
      },
    })

    const campusesSource = createParameterizedQuerySource<
      SchoolSchedulePrefsState,
      boolean,
      CodeItem[]
    >({
      state: prefsStore.source,
      selectKey: (state) => state.tab === "room",
      serializeKey: (active) => (active ? "1" : "0"),
      resolveSource: (active) =>
        active
          ? query.source<CodeItem[], "schoolSchedule">({
              feature: "school-campuses",
              slice: "schoolSchedule",
              enabled: isSchoolScheduleEnabled,
              fetcher: (activeProvider) =>
                requireSlice(activeProvider, "schoolSchedule").getSchoolCampuses(),
            })
          : null,
    })

    const buildingsSource = createParameterizedQuerySource<
      SchoolSchedulePrefsState,
      { readonly active: boolean; readonly campus: string | undefined },
      CodeItem[]
    >({
      state: prefsStore.source,
      selectKey: (state) => ({
        active: state.tab === "room",
        campus: state.campus === FILTER_ALL ? undefined : state.campus,
      }),
      serializeKey: ({ active, campus }) => `${active ? "1" : "0"}:${campus ?? ""}`,
      resolveSource: ({ active, campus }) =>
        active
          ? query.source<CodeItem[], "schoolSchedule">({
              feature: "school-buildings",
              slice: "schoolSchedule",
              params: campus,
              releaseOnInactive: true,
              enabled: isSchoolScheduleEnabled,
              fetcher: (activeProvider) =>
                requireSlice(activeProvider, "schoolSchedule").getSchoolBuildings(campus),
            })
          : null,
    })

    const roomsSource = createParameterizedQuerySource<
      { readonly prefs: SchoolSchedulePrefsState; readonly filter: SchoolScheduleFilterState },
      ClassroomQueryOptions | null,
      ClassroomInfo[]
    >({
      state: combinedState,
      selectKey: ({ prefs, filter }) => {
        if (prefs.tab !== "room" || filter.selectedRoom !== null) return null
        const hasFilter =
          filter.searchedRoomName !== "" ||
          prefs.campus !== FILTER_ALL ||
          prefs.building !== FILTER_ALL
        if (!hasFilter) return null
        return {
          ...(filter.searchedRoomName !== "" ? { name: filter.searchedRoomName } : {}),
          ...(prefs.campus !== FILTER_ALL ? { campus: prefs.campus } : {}),
          ...(prefs.building !== FILTER_ALL ? { building: prefs.building } : {}),
        }
      },
      serializeKey: (filter) => JSON.stringify(filter),
      resolveSource: (filter) => {
        if (!filter) return null
        return query.source<ClassroomInfo[], "schoolSchedule">({
          feature: "school-classrooms",
          slice: "schoolSchedule",
          params: filter,
          releaseOnInactive: true,
          enabled: isSchoolScheduleEnabled,
          fetcher: (activeProvider) =>
            requireSlice(activeProvider, "schoolSchedule").getSchoolClassrooms(filter),
        })
      },
    })

    const roomScheduleSource = createParameterizedQuerySource<
      { readonly prefs: SchoolSchedulePrefsState; readonly filter: SchoolScheduleFilterState },
      string | null,
      Course[]
    >({
      state: combinedState,
      selectKey: ({ prefs, filter }) =>
        prefs.tab === "room" ? (filter.selectedRoom?.code ?? null) : null,
      serializeKey: (code) => code ?? "",
      resolveSource: (code) => {
        if (!code) return null
        return query.source<Course[], "schoolSchedule">({
          feature: "school-classroom-schedule",
          slice: "schoolSchedule",
          params: [code, undefined],
          releaseOnInactive: true,
          enabled: isSchoolScheduleEnabled,
          fetcher: (activeProvider) =>
            requireSlice(activeProvider, "schoolSchedule").getSchoolClassroomSchedule(code),
        })
      },
    })

    const isOwnPage = (location: RouteLocation) =>
      location.route === "school-schedule" || location.pluginId === SCHOOL_SCHEDULE_PLUGIN_ID

    router.registerBackGuard(() => {
      const location = router.current.getSnapshot()
      if (!isOwnPage(location)) return true
      const tab = prefsStore.source.getSnapshot().tab
      const state = filterStore.source.getSnapshot()
      if (tab === "class" && state.selectedClass !== null) {
        filterStore.actions.selectClass(null)
        return false
      }
      if (tab === "room" && state.selectedRoom !== null) {
        filterStore.actions.selectRoom(null)
        return false
      }
      return true
    })

    ui.registerPage(
      {
        id: "index",
        route: "school-schedule",
        title: "全校课表",
        titleKey: "title",
        capability: "schoolSchedule",
        requiresProvider: true,
        dictionary: schoolScheduleDictionary,
        store: filterStore,
        pullRefresh: { onRefresh: () => refreshActiveQueries(query) },
        inject: (): SchoolSchedulePageInject => ({
          setTab: (tab) => prefsStore.actions.setTab(tab),
          setGrade: (grade) => prefsStore.actions.setGrade(grade),
          setDepartment: (department) => prefsStore.actions.setDepartment(department),
          setMajor: (major) => prefsStore.actions.setMajor(major),
          setCampus: (campus) => prefsStore.actions.setCampus(campus),
          setBuilding: (building) => prefsStore.actions.setBuilding(building),
          toggleFavoriteClass: (cls) => prefsStore.actions.toggleFavoriteClass(cls),
          toggleFavoriteRoom: (room) => prefsStore.actions.toggleFavoriteRoom(room),
          hooks: {
            clockTick: minuteClock.source,
            provider: provider.state,
            prefs: prefsStore.source,
            currentWeek: currentWeekSource,
            termCalendar: termCalendarSource,
            periods: periodsSource,
            gradeYears: gradeYearsSource,
            departments: departmentsSource,
            majors: majorsSource,
            classes: classesSource,
            classSchedule: classScheduleSource,
            campuses: campusesSource,
            buildings: buildingsSource,
            rooms: roomsSource,
            roomSchedule: roomScheduleSource,
          },
        }),
      },
      SchoolSchedulePage
    )

    ui.registerNavigation(schoolScheduleNavSpec)

    ctx.effect(() => () => {
      disposed = true
      unsubPrefs()
      unsubFilter()
      minuteClock.dispose()
      filterStore.dispose()
      prefsStore.dispose()
    })
  },
})

export default schoolSchedulePlugin
