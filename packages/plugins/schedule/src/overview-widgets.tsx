import { useMemo, useState, type MouseEvent, type ReactNode } from "react"
import { BookOpen, ChevronRight, Clock } from "lucide-react"
import {
  computeOverviewSchedule,
  courseEndSection,
  courseStartSection,
  formatMinutesClock,
  isCoursePast,
  resolveScheduleEntriesForDate,
  scheduleOccurrence,
} from "@orahako/academic-kit"
import {
  isProviderError,
  ProviderErrorCode,
  type ClassPeriod,
  type Course,
  type CurrentWeek,
  type ProviderRuntimeSnapshot,
  type QuerySnapshot,
  type SessionSnapshot,
  type TermCalendar,
} from "@orahako/academic-sdk"
import type {
  DerivedComponentProps,
  ObservableSource,
  ScheduleEffectiveSnapshot,
  ScheduleEntry,
  SlotComponent,
  Translator,
} from "@orahako/sdk"
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Progress,
  SectionCard,
  Skeleton,
  useIsMobile,
} from "@orahako/ui-primitives"
import { ScheduleEntryDetailDialog } from "./custom-dialogs"
import type { ScheduleDictionary } from "./dictionary"
import { CourseActivityModal, CourseSigninModal, type MobileLessonBridge } from "./modals"
import {
  computeEffectiveScheduleSnapshot,
  type ScheduleCustomizationsState,
  type SchedulePatchesStoreInstance,
} from "./stores"

export const COURSE_PROGRESS_WIDGET_ID = "course-progress"
export const TODAY_COURSES_WIDGET_ID = "today-courses"

interface OverviewQueryLike {
  readonly data: unknown
  readonly isLoading: boolean
  readonly isRefreshing: boolean
  readonly isStale: boolean
  readonly error: Error | null
  refresh(): Promise<unknown>
}

function hasErrorCode(error: Error | null, code: ProviderErrorCode): boolean {
  if (!error) return false
  if (isProviderError(error)) return error.code === code
  return "code" in error && error.code === code
}

function OverviewScheduleQueryState({
  queries,
  t,
  children,
}: {
  readonly queries: readonly OverviewQueryLike[]
  readonly t: Translator<ScheduleDictionary>
  readonly children: ReactNode
}): ReactNode {
  const missing = queries.filter((query) => query.data === undefined)
  const errors = queries.filter((query) => query.error !== null)
  const refreshing = queries.some((query) => query.isRefreshing)
  const stale = queries.some((query) => query.isStale)
  const authExpired = errors.some(
    (query) =>
      hasErrorCode(query.error, ProviderErrorCode.AUTH_SESSION_EXPIRED) ||
      hasErrorCode(query.error, ProviderErrorCode.AUTH_REQUIRED)
  )
  const unsupported = errors.some((query) =>
    hasErrorCode(query.error, ProviderErrorCode.FEATURE_NOT_SUPPORTED)
  )

  if (missing.some((query) => query.isLoading)) {
    return (
      <div className="flex flex-col gap-2" aria-label={t("overview.queryState.loading")}>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {errors.length > 0 && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>
              {t(
                unsupported
                  ? "overview.queryState.unsupported"
                  : authExpired
                    ? "overview.queryState.sessionExpired"
                    : stale || missing.length === 0
                      ? "overview.queryState.stale"
                      : "overview.queryState.failed"
              )}
            </span>
            {!unsupported && !authExpired && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={refreshing}
                onClick={() => void Promise.allSettled(queries.map((query) => query.refresh()))}
              >
                {t("overview.queryState.retry")}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {missing.length === 0
        ? children
        : errors.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("overview.queryState.loading")}</p>
          )}
      {stale && errors.length === 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          {t("overview.queryState.stale")}
        </p>
      )}
    </div>
  )
}

function handleSpaClick(event: MouseEvent<HTMLAnchorElement>, navigate: () => void): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return
  }
  event.preventDefault()
  navigate()
}

export interface ScheduleOverviewWidgetInject {
  readonly hooks: {
    readonly clockTick: ObservableSource<number>
    readonly provider: ObservableSource<ProviderRuntimeSnapshot>
    readonly session: ObservableSource<SessionSnapshot>
    readonly patchesHydrated: ObservableSource<boolean>
    readonly customizations: ObservableSource<ScheduleCustomizationsState>
    readonly customizationsHydrated: ObservableSource<boolean>
    readonly scheduleState: ObservableSource<ScheduleEffectiveSnapshot>
    readonly schedule: ObservableSource<QuerySnapshot<Course[]>>
    readonly currentWeek: ObservableSource<QuerySnapshot<CurrentWeek>>
    readonly termCalendar: ObservableSource<QuerySnapshot<TermCalendar>>
    readonly periods: ObservableSource<QuerySnapshot<ClassPeriod[]>>
  }
  readonly scheduleHref: string
  readonly openSchedule: () => void
  readonly routeHref?: (route: string) => string
  readonly openRoute?: (route: string) => void
  readonly mobileBridge: MobileLessonBridge
}

interface ActiveOverviewItem {
  readonly title: string
  readonly detail: string
  readonly range: [number, number]
  readonly ongoing: boolean
  readonly category: "course" | "exam" | "personal" | "custom"
  readonly route?: string
}

function formatScheduleEntryDetail(
  entry: ScheduleEntry,
  t: Translator<ScheduleDictionary>
): string {
  const seatNumber =
    typeof entry.metadata?.seatNumber === "string" ? entry.metadata.seatNumber.trim() : ""
  const seatLabel = seatNumber ? t("overview.seatNumber", { num: seatNumber }) : ""
  return [entry.subtitle, entry.location, seatLabel].filter(Boolean).join(" · ")
}

function entryToActiveItem(
  entry: ScheduleEntry,
  range: [number, number],
  ongoing: boolean,
  t: Translator<ScheduleDictionary>
): ActiveOverviewItem {
  return {
    title: entry.title,
    detail: formatScheduleEntryDetail(entry, t),
    range,
    ongoing,
    category: entry.category,
    ...(entry.route ? { route: entry.route } : {}),
  }
}

function courseToActiveItem(
  course: Course,
  range: [number, number],
  ongoing: boolean
): ActiveOverviewItem {
  return {
    title: course.name,
    detail: [course.teacher, course.classroom].filter(Boolean).join(" · "),
    range,
    ongoing,
    category: "course",
  }
}

function buildActiveOverviewItem(params: {
  readonly currentCourse: Course | null
  readonly currentRange: [number, number] | null
  readonly nextCourseInfo: { readonly course: Course; readonly range: [number, number] } | null
  readonly todayExtraEntries: readonly {
    readonly entry: ScheduleEntry
    readonly time: { readonly startMinute: number; readonly endMinute: number } | null
  }[]
  readonly nowMinutes: number
  readonly t: Translator<ScheduleDictionary>
}): ActiveOverviewItem | null {
  const { currentCourse, currentRange, nextCourseInfo, todayExtraEntries, nowMinutes, t } = params

  const ongoingExam =
    todayExtraEntries.find(
      (item) =>
        item.entry.category === "exam" &&
        item.time &&
        nowMinutes >= item.time.startMinute &&
        nowMinutes < item.time.endMinute
    ) ?? null
  if (ongoingExam?.time) {
    return entryToActiveItem(
      ongoingExam.entry,
      [ongoingExam.time.startMinute, ongoingExam.time.endMinute],
      true,
      t
    )
  }

  if (currentCourse && currentRange) {
    return courseToActiveItem(currentCourse, currentRange, true)
  }

  const ongoingOther =
    todayExtraEntries.find(
      (item) =>
        item.entry.category !== "exam" &&
        item.time &&
        nowMinutes >= item.time.startMinute &&
        nowMinutes < item.time.endMinute
    ) ?? null
  if (ongoingOther?.time) {
    return entryToActiveItem(
      ongoingOther.entry,
      [ongoingOther.time.startMinute, ongoingOther.time.endMinute],
      true,
      t
    )
  }

  const nextExam =
    todayExtraEntries.find(
      (item) => item.entry.category === "exam" && item.time && item.time.startMinute > nowMinutes
    ) ?? null
  const nextOther =
    todayExtraEntries.find(
      (item) => item.entry.category !== "exam" && item.time && item.time.startMinute > nowMinutes
    ) ?? null

  const candidates: Array<{
    readonly priority: number
    readonly startMinute: number
    readonly item: ActiveOverviewItem
  }> = []
  if (nextExam?.time) {
    candidates.push({
      priority: 0,
      startMinute: nextExam.time.startMinute,
      item: entryToActiveItem(
        nextExam.entry,
        [nextExam.time.startMinute, nextExam.time.endMinute],
        false,
        t
      ),
    })
  }
  if (nextCourseInfo) {
    candidates.push({
      priority: 1,
      startMinute: nextCourseInfo.range[0],
      item: courseToActiveItem(nextCourseInfo.course, nextCourseInfo.range, false),
    })
  }
  if (nextOther?.time) {
    candidates.push({
      priority: 2,
      startMinute: nextOther.time.startMinute,
      item: entryToActiveItem(
        nextOther.entry,
        [nextOther.time.startMinute, nextOther.time.endMinute],
        false,
        t
      ),
    })
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => a.startMinute - b.startMinute || a.priority - b.priority)
  return candidates[0]!.item
}

export type CourseProgressWidgetProps = DerivedComponentProps<
  Record<string, never>,
  ScheduleDictionary,
  undefined,
  SchedulePatchesStoreInstance,
  ScheduleOverviewWidgetInject
>

export const CourseProgressWidget: SlotComponent<CourseProgressWidgetProps> = (props) => {
  const { t, useStore } = props
  const clockTick = props.useClockTick()
  const providerSnap = props.useProvider()
  const sessionSnap = props.useSession()
  const patchesHydrated = props.usePatchesHydrated()
  const customizationsState = props.useCustomizations()
  const customizationsHydrated = props.useCustomizationsHydrated()
  const scheduleState = props.useScheduleState()
  const scheduleQuery = props.useSchedule()
  const currentWeekQuery = props.useCurrentWeek()
  const termCalendarQuery = props.useTermCalendar()
  const periodsQuery = props.usePeriods()
  const patchesState = useStore()
  const timeZone = providerSnap.provider?.slices.timetable?.scheduleRules?.timeZone

  const rawWeek = currentWeekQuery.data ?? null
  const rawCalendar = termCalendarQuery.data
  const calendar =
    rawWeek?.semester && rawCalendar?.semester && rawWeek.semester !== rawCalendar.semester
      ? undefined
      : rawCalendar

  const effective = useMemo(
    () =>
      computeEffectiveScheduleSnapshot({
        rawCourses: scheduleQuery.data,
        calendar,
        currentWeek: rawWeek,
        providerSnapshot: providerSnap,
        sessionSnapshot: sessionSnap,
        patchesState,
        patchesHydrated,
        customizationsState,
        customizationsHydrated,
      }),
    [
      calendar,
      customizationsHydrated,
      customizationsState,
      patchesHydrated,
      patchesState,
      providerSnap,
      rawWeek,
      scheduleQuery.data,
      sessionSnap,
    ]
  )

  const overview = useMemo(
    () =>
      computeOverviewSchedule({
        courses: effective.ready ? effective.courses : (scheduleQuery.data ?? []),
        periods: periodsQuery.data ?? [],
        currentWeek: rawWeek,
        calendar,
        now: new Date(clockTick),
        timeZone,
      }),
    [
      calendar,
      clockTick,
      effective.courses,
      effective.ready,
      periodsQuery.data,
      rawWeek,
      scheduleQuery.data,
      timeZone,
    ]
  )

  const todayExtraEntries = useMemo(
    () =>
      resolveScheduleEntriesForDate(
        scheduleState.entries,
        overview.date,
        overview.weekday,
        overview.liveWeek?.week,
        overview.timeMap
      ).filter((item) => item.time !== null),
    [
      overview.date,
      overview.liveWeek?.week,
      overview.timeMap,
      overview.weekday,
      scheduleState.entries,
    ]
  )

  const { currentCourse, currentRange, nextCourseInfo, nowMinutes } = overview
  const activeItem = buildActiveOverviewItem({
    currentCourse,
    currentRange,
    nextCourseInfo,
    todayExtraEntries,
    nowMinutes,
    t,
  })

  const queries: readonly OverviewQueryLike[] = [scheduleQuery, currentWeekQuery, periodsQuery]
  const settled = queries.every((q) => q.data !== undefined && q.error === null)
  if (settled && !activeItem) {
    return null
  }

  const formatCountdown = (minutes: number): string => {
    if (minutes < 60) {
      return t("overview.minutesOnly", { minutes: Math.max(1, minutes) })
    }
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return rest > 0
      ? t("overview.hoursMinutes", { hours, minutes: rest })
      : t("overview.hoursOnly", { hours })
  }

  const noLiveWeek =
    (currentWeekQuery.data !== undefined || termCalendarQuery.data !== undefined) &&
    overview.liveWeek === null &&
    !activeItem

  const activeHeaderKey = activeItem?.ongoing
    ? activeItem.category === "exam"
      ? "overview.ongoingExamNow"
      : activeItem.category === "personal"
        ? "overview.ongoingEventNow"
        : "overview.ongoingNow"
    : activeItem?.category === "exam"
      ? "overview.nextExam"
      : "overview.nextCourse"
  const activeHref =
    activeItem?.route && props.routeHref ? props.routeHref(activeItem.route) : props.scheduleHref
  const openActive =
    activeItem?.route && props.openRoute
      ? () => props.openRoute!(activeItem.route!)
      : props.openSchedule

  return (
    <Card data-overview-wide="" data-overview-course-progress="" className="gap-3 py-4">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-5">
        <CardTitle className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {activeItem?.ongoing ? (
            <span className="inline-flex size-2 rounded-full bg-primary" />
          ) : (
            <Clock className="size-3.5 text-muted-foreground" />
          )}
          {t(activeHeaderKey)}
          {activeItem?.category === "exam" && (
            <Badge
              variant="secondary"
              className="h-4 bg-amber-500/15 px-1.5 text-[10px] font-medium tracking-normal text-amber-700 normal-case dark:text-amber-300"
            >
              {t("schedule.examTag")}
            </Badge>
          )}
        </CardTitle>
        {activeItem && (
          <Badge
            variant={activeItem.ongoing ? "default" : "secondary"}
            className="rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums"
          >
            {t(activeItem.ongoing ? "overview.remaining" : "overview.startsIn", {
              time: formatCountdown(
                activeItem.ongoing
                  ? activeItem.range[1] - nowMinutes
                  : activeItem.range[0] - nowMinutes
              ),
            })}
          </Badge>
        )}
      </CardHeader>
      <CardContent className="px-5">
        <OverviewScheduleQueryState queries={queries} t={t}>
          {noLiveWeek && (
            <p className="text-sm text-muted-foreground">
              {t("overview.queryState.unavailableShort")}
            </p>
          )}
          {activeItem && (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-col gap-0.5">
                <a
                  href={activeHref}
                  onClick={(event) => handleSpaClick(event, openActive)}
                  className="rounded-sm text-xl leading-snug font-bold tracking-tight outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {activeItem.title}
                </a>
                {activeItem.detail && (
                  <p className="text-sm text-muted-foreground">{activeItem.detail}</p>
                )}
              </div>
              {activeItem.ongoing && (
                <Progress
                  aria-label={t(activeHeaderKey)}
                  value={Math.min(
                    100,
                    Math.max(
                      0,
                      ((nowMinutes - activeItem.range[0]) /
                        Math.max(1, activeItem.range[1] - activeItem.range[0])) *
                        100
                    )
                  )}
                  className="h-2"
                />
              )}
              <p className="font-mono text-xs text-muted-foreground tabular-nums">
                {formatMinutesClock(activeItem.range[0])} –{" "}
                {formatMinutesClock(activeItem.range[1])}
              </p>
            </div>
          )}
        </OverviewScheduleQueryState>
      </CardContent>
    </Card>
  )
}

export type TodayCoursesWidgetProps = DerivedComponentProps<
  Record<string, never>,
  ScheduleDictionary,
  undefined,
  SchedulePatchesStoreInstance,
  ScheduleOverviewWidgetInject
>

export const TodayCoursesWidget: SlotComponent<TodayCoursesWidgetProps> = (props) => {
  const { t, useStore } = props
  const clockTick = props.useClockTick()
  const providerSnap = props.useProvider()
  const sessionSnap = props.useSession()
  const patchesHydrated = props.usePatchesHydrated()
  const customizationsState = props.useCustomizations()
  const customizationsHydrated = props.useCustomizationsHydrated()
  const scheduleState = props.useScheduleState()
  const scheduleQuery = props.useSchedule()
  const currentWeekQuery = props.useCurrentWeek()
  const termCalendarQuery = props.useTermCalendar()
  const periodsQuery = props.usePeriods()
  const patchesState = useStore()
  const compact = useIsMobile()
  const timeZone = providerSnap.provider?.slices.timetable?.scheduleRules?.timeZone

  const [activityCourse, setActivityCourse] = useState<Course | null>(null)
  const [activityWeek, setActivityWeek] = useState(1)
  const [activityOpen, setActivityOpen] = useState(false)
  const [detailEntry, setDetailEntry] = useState<ScheduleEntry | null>(null)
  const [signinActivityId, setSigninActivityId] = useState<string | null>(null)
  const [signinType, setSigninType] = useState(1)
  const [signinOpen, setSigninOpen] = useState(false)

  const rawWeek = currentWeekQuery.data ?? null
  const rawCalendar = termCalendarQuery.data
  const calendar =
    rawWeek?.semester && rawCalendar?.semester && rawWeek.semester !== rawCalendar.semester
      ? undefined
      : rawCalendar

  const effective = useMemo(
    () =>
      computeEffectiveScheduleSnapshot({
        rawCourses: scheduleQuery.data,
        calendar,
        currentWeek: rawWeek,
        providerSnapshot: providerSnap,
        sessionSnapshot: sessionSnap,
        patchesState,
        patchesHydrated,
        customizationsState,
        customizationsHydrated,
      }),
    [
      calendar,
      customizationsHydrated,
      customizationsState,
      patchesHydrated,
      patchesState,
      providerSnap,
      rawWeek,
      scheduleQuery.data,
      sessionSnap,
    ]
  )

  const overview = useMemo(
    () =>
      computeOverviewSchedule({
        courses: effective.ready ? effective.courses : (scheduleQuery.data ?? []),
        periods: periodsQuery.data ?? [],
        currentWeek: rawWeek,
        calendar,
        now: new Date(clockTick),
        timeZone,
      }),
    [
      calendar,
      clockTick,
      effective.courses,
      effective.ready,
      periodsQuery.data,
      rawWeek,
      scheduleQuery.data,
      timeZone,
    ]
  )

  const todayExtraEntries = useMemo(
    () =>
      resolveScheduleEntriesForDate(
        scheduleState.entries,
        overview.date,
        overview.weekday,
        overview.liveWeek?.week,
        overview.timeMap
      ),
    [
      overview.date,
      overview.liveWeek?.week,
      overview.timeMap,
      overview.weekday,
      scheduleState.entries,
    ]
  )

  const unifiedTodayItems = useMemo(() => {
    const items: Array<
      | {
          readonly kind: "course"
          readonly key: string
          readonly priority: number
          readonly startMinute: number
          readonly startSection: number
          readonly course: Course
          readonly range: [number, number] | null
        }
      | {
          readonly kind: "entry"
          readonly key: string
          readonly priority: number
          readonly startMinute: number
          readonly startSection: number
          readonly entry: ScheduleEntry
          readonly range: [number, number] | null
        }
    > = []

    overview.todayCourses.forEach((course, index) => {
      const range = overview.courseTimeRange(course)
      items.push({
        kind: "course",
        key: `course:${course.scheduleId ?? course.name}-${course.startSection}-${index}`,
        priority: 1,
        startMinute: range ? range[0] : Number.POSITIVE_INFINITY,
        startSection: courseStartSection(course),
        course,
        range,
      })
    })

    for (const resolved of todayExtraEntries) {
      items.push({
        kind: "entry",
        key: `entry:${resolved.entry.id}`,
        priority: resolved.entry.category === "exam" ? 0 : 2,
        startMinute: resolved.time ? resolved.time.startMinute : Number.POSITIVE_INFINITY,
        startSection: resolved.entry.sections?.startSection ?? Number.POSITIVE_INFINITY,
        entry: resolved.entry,
        range: resolved.time ? [resolved.time.startMinute, resolved.time.endMinute] : null,
      })
    }

    return items.sort(
      (a, b) =>
        a.startMinute - b.startMinute || a.priority - b.priority || a.startSection - b.startSection
    )
  }, [overview, todayExtraEntries])

  const noLiveWeek =
    (currentWeekQuery.data !== undefined || termCalendarQuery.data !== undefined) &&
    overview.liveWeek === null &&
    todayExtraEntries.length === 0

  const openCourse = (course: Course): void => {
    const occurrence = scheduleOccurrence(course)
    setActivityCourse(course)
    setActivityWeek(occurrence ? occurrence.source.week : (overview.liveWeek?.week ?? 1))
    setActivityOpen(true)
  }

  const listContent = (
    <OverviewScheduleQueryState queries={[scheduleQuery, currentWeekQuery]} t={t}>
      {noLiveWeek ? (
        <p className="text-sm text-muted-foreground">{t("overview.queryState.unavailableShort")}</p>
      ) : unifiedTodayItems.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("overview.noCoursesToday")}</p>
      ) : (
        <div className="flex flex-col divide-y divide-border/60">
          {unifiedTodayItems.map((item) => {
            if (item.kind === "course") {
              const { course, range } = item
              const isCurrent = course === overview.currentCourse
              const isPast =
                !isCurrent && isCoursePast(course, overview.nowMinutes, overview.timeMap)
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => openCourse(course)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3.5 px-0 py-3.5 text-left transition-colors outline-none first:pt-0 last:pb-0 hover:bg-transparent focus-visible:ring-2 focus-visible:ring-ring",
                    isPast && "opacity-55"
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "w-1 shrink-0 self-stretch rounded-full",
                      isCurrent ? "bg-primary" : isPast ? "bg-border/70" : "bg-primary/30"
                    )}
                  />
                  {range && (
                    <span className="flex w-11 shrink-0 flex-col gap-0.5 font-mono text-xs leading-tight text-muted-foreground tabular-nums">
                      <span className="font-medium text-foreground">
                        {formatMinutesClock(range[0])}
                      </span>
                      <span>{formatMinutesClock(range[1])}</span>
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 truncate text-sm font-medium">
                      {course.deliveryMode === "online" && (
                        <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                          {t("schedule.onlineTag")}
                        </Badge>
                      )}
                      <span className="truncate">{course.name}</span>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[course.teacher, course.classroom].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <Badge
                    variant="ghost"
                    className={cn(
                      "shrink-0 px-0 text-xs font-normal text-muted-foreground hover:bg-transparent",
                      isCurrent && "font-semibold text-primary"
                    )}
                  >
                    {isCurrent
                      ? t("overview.ongoingNow")
                      : t("overview.sectionRange", {
                          start: courseStartSection(course),
                          end: courseEndSection(course),
                        })}
                  </Badge>
                </button>
              )
            }

            const { entry, range } = item
            const isExam = entry.category === "exam"
            const isCurrent =
              range !== null && overview.nowMinutes >= range[0] && overview.nowMinutes < range[1]
            const isPast = range !== null && !isCurrent && overview.nowMinutes >= range[1]
            const entryDetail = formatScheduleEntryDetail(entry, t)
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setDetailEntry(entry)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-3.5 px-0 py-3.5 text-left transition-colors outline-none first:pt-0 last:pb-0 hover:bg-transparent focus-visible:ring-2 focus-visible:ring-ring",
                  isPast && "opacity-55"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "w-1 shrink-0 self-stretch rounded-full",
                    isCurrent
                      ? "bg-primary"
                      : isPast
                        ? "bg-border/70"
                        : isExam
                          ? "bg-amber-500/75"
                          : "bg-primary/30"
                  )}
                />
                {range && (
                  <span className="flex w-11 shrink-0 flex-col gap-0.5 font-mono text-xs leading-tight text-muted-foreground tabular-nums">
                    <span className="font-medium text-foreground">
                      {formatMinutesClock(range[0])}
                    </span>
                    <span>{formatMinutesClock(range[1])}</span>
                  </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium">{entry.title}</span>
                  {entryDetail && (
                    <span className="truncate text-xs text-muted-foreground">{entryDetail}</span>
                  )}
                </span>
                <Badge
                  variant="ghost"
                  className={cn(
                    "shrink-0 px-0 text-xs font-normal text-muted-foreground hover:bg-transparent",
                    isCurrent && "font-semibold text-primary",
                    !isCurrent && isExam && "font-medium text-amber-600 dark:text-amber-400"
                  )}
                >
                  {isCurrent
                    ? t(isExam ? "overview.ongoingExamNow" : "overview.ongoingEventNow")
                    : entry.badge ||
                      t(
                        isExam
                          ? "schedule.examTag"
                          : entry.category === "custom"
                            ? "schedule.customTag"
                            : "schedule.personalTag"
                      )}
                </Badge>
              </button>
            )
          })}
        </div>
      )}
    </OverviewScheduleQueryState>
  )

  return (
    <>
      <SectionCard
        data-overview-today-courses=""
        compact={compact}
        title={t("overview.todayCourses.title")}
        icon={<BookOpen className="size-4 text-muted-foreground" />}
        action={
          <a
            href={props.scheduleHref}
            aria-label={t("navTitle")}
            onClick={(event) => handleSpaClick(event, props.openSchedule)}
            className={cn(
              "flex items-center gap-0.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
              compact
                ? "text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                : "p-2 hover:bg-muted"
            )}
          >
            {compact && <span>{t("navTitle")}</span>}
            <ChevronRight className={compact ? "size-3.5" : "size-4"} />
          </a>
        }
      >
        {listContent}
      </SectionCard>

      <ScheduleEntryDetailDialog entry={detailEntry} t={t} onClose={() => setDetailEntry(null)} />

      <CourseActivityModal
        course={activityCourse}
        week={activityWeek}
        open={activityOpen}
        mobileBridge={props.mobileBridge}
        t={t}
        onOpenChange={setActivityOpen}
        onSigninActivity={(activityId, type) => {
          setSigninActivityId(activityId)
          setSigninType(type)
          setSigninOpen(true)
        }}
      />
      <CourseSigninModal
        activityId={signinActivityId}
        signinType={signinType}
        open={signinOpen}
        mobileBridge={props.mobileBridge}
        t={t}
        onOpenChange={setSigninOpen}
      />
    </>
  )
}
