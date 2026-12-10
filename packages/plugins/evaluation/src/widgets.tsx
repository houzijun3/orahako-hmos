import type { MouseEvent, ReactNode } from "react"
import { ChevronRight, ClipboardCheck, Clock } from "lucide-react"
import {
  isProviderError,
  ProviderErrorCode,
  type EvaluationTask,
  type QuerySnapshot,
} from "@orahako/academic-sdk"
import type {
  DerivedComponentProps,
  ObservableSource,
  SlotComponent,
  Translator,
} from "@orahako/sdk"
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  cn,
  SectionCard,
  Skeleton,
  useIsMobile,
} from "@orahako/ui-primitives"
import type { EvaluationDictionary } from "./dictionary"
import {
  getNearestEvaluationDeadline,
  isEvaluationTaskActive,
  type EvaluationDeadlineSummary,
} from "./helpers"

export const PENDING_EVALUATIONS_WIDGET_ID = "pending-evaluations"
export const EVALUATION_SUMMARY_WIDGET_ID = "evaluation-summary"

function hasErrorCode(error: Error | null, code: ProviderErrorCode): boolean {
  if (!error) return false
  if (isProviderError(error)) return error.code === code
  return "code" in error && error.code === code
}

function WidgetQueryState({
  query,
  t,
  children,
}: {
  readonly query: QuerySnapshot<EvaluationTask[]>
  readonly t: Translator<EvaluationDictionary>
  readonly children: ReactNode
}): ReactNode {
  const missing = query.data === undefined
  const hasError = query.error !== null
  const authExpired =
    hasErrorCode(query.error, ProviderErrorCode.AUTH_SESSION_EXPIRED) ||
    hasErrorCode(query.error, ProviderErrorCode.AUTH_REQUIRED)
  const unsupported = hasErrorCode(query.error, ProviderErrorCode.FEATURE_NOT_SUPPORTED)

  if (missing && query.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-label={t("widget.loading")}>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {hasError && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>
              {t(
                unsupported
                  ? "widget.unsupported"
                  : authExpired
                    ? "widget.sessionExpired"
                    : query.isStale || !missing
                      ? "widget.stale"
                      : "widget.failed"
              )}
            </span>
            {!unsupported && !authExpired && (
              <Button
                size="sm"
                variant="ghost"
                disabled={query.isRefreshing}
                onClick={() => void query.refresh()}
              >
                {t("widget.retry")}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {!missing
        ? children
        : !hasError && <p className="text-sm text-muted-foreground">{t("widget.loading")}</p>}
      {query.isStale && !hasError && (
        <p role="status" className="text-xs text-muted-foreground">
          {t("widget.stale")}
        </p>
      )}
    </div>
  )
}

export interface PendingEvaluationsWidgetInject {
  readonly hooks: {
    readonly tasks: ObservableSource<QuerySnapshot<EvaluationTask[]>>
  }
  readonly evaluationHref: string
  readonly openEvaluation: () => void
}

export type PendingEvaluationsWidgetProps = DerivedComponentProps<
  Record<string, never>,
  EvaluationDictionary,
  undefined,
  undefined,
  PendingEvaluationsWidgetInject
>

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

function formatDeadlineRemaining(
  deadline: EvaluationDeadlineSummary,
  t: Translator<EvaluationDictionary>
): string {
  const { remainingMs } = deadline
  if (remainingMs < 60 * 60 * 1000) {
    return t("widget.deadlineMinutes", {
      count: Math.max(1, Math.ceil(remainingMs / (60 * 1000))),
    })
  }
  if (remainingMs < 24 * 60 * 60 * 1000) {
    return t("widget.deadlineHours", {
      count: Math.max(1, Math.floor(remainingMs / (60 * 60 * 1000))),
    })
  }
  return t("widget.deadlineDays", {
    count: Math.max(1, Math.floor(remainingMs / (24 * 60 * 60 * 1000))),
  })
}

export const PendingEvaluationsWidget: SlotComponent<PendingEvaluationsWidgetProps> = (props) => {
  const { t } = props
  const query = props.useTasks()
  const activeTasks = (query.data ?? []).filter((task) => isEvaluationTaskActive(task))

  if (activeTasks.length === 0) {
    return null
  }

  const deadline = getNearestEvaluationDeadline(activeTasks)
  const isCritical = deadline?.urgency === "critical"
  const isUrgent = deadline !== null && deadline.urgency !== "normal"
  const deadlineLabel = deadline
    ? deadline.urgency === "normal"
      ? t("widget.deadlineDate", {
          date:
            deadline.task.endAt?.slice(0, 10) ??
            deadline.task.endTime?.slice(0, 10) ??
            new Date(deadline.endTimestamp).toISOString().slice(0, 10),
        })
      : formatDeadlineRemaining(deadline, t)
    : null

  return (
    <SectionCard
      data-overview-wide=""
      data-evaluation-urgency={deadline?.urgency ?? "none"}
      title={t("widget.cardTitle")}
      icon={
        isCritical ? (
          <Clock className="size-4 text-destructive" />
        ) : (
          <ClipboardCheck
            className={cn(
              "size-4",
              isUrgent ? "text-amber-600 dark:text-amber-400" : "text-primary"
            )}
          />
        )
      }
      action={
        isUrgent ? (
          <Badge
            variant="secondary"
            data-evaluation-deadline-badge=""
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums",
              isCritical
                ? "bg-destructive/12 text-destructive"
                : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
            )}
          >
            {t("widget.dueSoonBadge")}
          </Badge>
        ) : undefined
      }
    >
      <WidgetQueryState query={query} t={t}>
        <a
          href={props.evaluationHref}
          data-evaluation-widget-link=""
          onClick={(event) => handleSpaClick(event, props.openEvaluation)}
          className="group flex items-center gap-3 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium text-foreground group-hover:underline">
              {t("widget.pendingEvaluation", { count: activeTasks.length })}
            </span>
            {deadlineLabel && (
              <span
                data-evaluation-deadline-text=""
                className={cn(
                  "text-xs tabular-nums",
                  isCritical
                    ? "font-medium text-destructive"
                    : isUrgent
                      ? "font-medium text-amber-700 dark:text-amber-300"
                      : "text-muted-foreground"
                )}
              >
                {deadlineLabel}
              </span>
            )}
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </a>
      </WidgetQueryState>
    </SectionCard>
  )
}

export type EvaluationSummaryWidgetProps = PendingEvaluationsWidgetProps

export const EvaluationSummaryWidget: SlotComponent<EvaluationSummaryWidgetProps> = (props) => {
  const { t, evaluationHref, openEvaluation } = props
  const query = props.useTasks()
  const compact = useIsMobile()
  const count = (query.data ?? []).filter((task) => isEvaluationTaskActive(task)).length

  return (
    <a
      href={evaluationHref}
      data-overview-evaluation-summary={compact ? "compact" : "inline"}
      data-overview-summary-item=""
      onClick={(event) => handleSpaClick(event, openEvaluation)}
      className="flex min-w-0 flex-col gap-0.5 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {query.data === undefined && query.isLoading ? (
        <Skeleton className={compact ? "h-5 w-10" : "h-6 w-12"} aria-label={t("widget.loading")} />
      ) : query.data === undefined ? (
        <span className="text-sm text-muted-foreground">{t("widget.unavailableShort")}</span>
      ) : (
        <span
          className={
            compact
              ? "text-[15px] leading-snug font-semibold text-foreground tabular-nums"
              : "text-lg leading-snug font-semibold text-foreground tabular-nums"
          }
        >
          {count}
        </span>
      )}
      <span
        data-overview-summary-label=""
        title={
          !compact ? t(count > 0 ? "evaluation.pendingTasks" : "evaluation.noTasks") : undefined
        }
        className="truncate text-xs text-muted-foreground"
      >
        {t("widget.summaryTitle")}
      </span>
    </a>
  )
}
