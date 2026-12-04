import { useState } from "react"
import { Bug } from "lucide-react"
import { Badge, GroupedList, Input } from "@orahako/ui-primitives"
import type {
  DerivedComponentProps,
  EnvironmentField,
  ObservableSource,
  SlotComponent,
} from "@orahako/sdk"
import "../slots-declare"
import { profileDictionary, type ProfileDictionary } from "../dictionary"
import type { DiagnosticsState } from "../diagnostics"

export const debugPageChildren = { "debug.panels": { kind: "list" } } as const
export interface DebugPageInject {
  readonly hooks: { readonly diagnostics: ObservableSource<DiagnosticsState> }
}
export type DebugPageProps = DerivedComponentProps<
  Record<string, never>,
  ProfileDictionary,
  typeof debugPageChildren,
  undefined,
  DebugPageInject
>

export const DebugPage: SlotComponent<DebugPageProps> = (props) => {
  const { t, renderSlot } = props
  const { data, loading } = props.useDiagnostics()
  const [search, setSearch] = useState("")
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(["system"]))
  const query = search.trim().toLowerCase()
  const fieldLabel = (field: EnvironmentField): string =>
    Object.hasOwn(profileDictionary.zh.debug.fields, field.key)
      ? t(`debug.fields.${field.key as keyof typeof profileDictionary.zh.debug.fields}`)
      : field.key
  const fieldValue = (field: EnvironmentField): string => {
    if (field.status !== "ok") return t(`debug.statuses.${field.status}`)
    if (typeof field.value === "boolean") return t(field.value ? "debug.yes" : "debug.no")
    if (
      (field.key === "installTime" || field.key === "updateTime") &&
      typeof field.value === "number"
    )
      return new Date(field.value).toISOString()
    return String(field.value)
  }
  const groups = (data?.sections ?? [])
    .map((section) => ({
      ...section,
      fields: section.fields.filter((field) =>
        `${t(`debug.sections.${section.id}`)} ${fieldLabel(field)} ${field.key} ${field.source} ${fieldValue(field)}`
          .toLowerCase()
          .includes(query)
      ),
    }))
    .filter((section) => section.fields.length > 0)
  return (
    <div
      className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 px-4 pb-6"
      data-page="debug"
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="hidden items-center gap-2 text-lg font-semibold md:flex">
          <Bug className="size-5" />
          {t("debug.title")}
        </h1>
        <span className="text-sm font-medium">{t("debug.platform")}</span>
        {data && (
          <Badge variant="secondary">
            {t(
              data.platform === "harmony"
                ? "debug.platformHarmony"
                : data.platform === "android"
                  ? "debug.platformAndroid"
                  : "debug.platformWeb"
            )}
          </Badge>
        )}
      </div>
      {data && (
        <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
          <p className="break-all">
            {t("debug.capturedAt")} · <time>{data.collectedAt}</time>
          </p>
          {data.nativeCollectedAt && (
            <p className="break-all">
              {t("debug.nativeCapturedAt")} · <time>{data.nativeCollectedAt}</time>
            </p>
          )}
        </div>
      )}
      <Input
        aria-label={t("debug.search")}
        placeholder={t("debug.search")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {loading && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("debug.loading")}
        </p>
      )}
      {data && groups.length === 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("debug.empty")}
        </p>
      )}
      {groups.map((section) => (
        <section
          key={section.id}
          className="flex min-w-0 flex-col gap-2"
          data-environment-section={section.id}
        >
          <button
            type="button"
            className="flex items-center justify-between gap-2 px-1 py-2 text-left text-sm font-medium"
            aria-expanded={!!query || expanded.has(section.id)}
            aria-controls={`environment-${section.id}`}
            onClick={() =>
              setExpanded((previous) => {
                const next = new Set(previous)
                if (next.has(section.id)) next.delete(section.id)
                else next.add(section.id)
                return next
              })
            }
          >
            <span>{t(`debug.sections.${section.id}`)}</span>
            <span className="text-xs text-muted-foreground">
              {section.fields.length} · {query || expanded.has(section.id) ? "−" : "+"}
            </span>
          </button>
          {(query || expanded.has(section.id)) && (
            <GroupedList id={`environment-${section.id}`}>
              {section.fields.map((field) => (
                <div
                  key={field.key}
                  className="flex min-w-0 flex-col gap-1 px-4 py-3"
                  data-environment-field={field.key}
                >
                  <p className="text-sm">{fieldLabel(field)}</p>
                  <code className="min-w-0 text-[10px] break-all text-muted-foreground">
                    {field.source}
                  </code>
                  <p
                    className={`min-w-0 font-mono text-xs break-all whitespace-pre-wrap select-text ${field.status === "ok" ? "text-foreground" : "text-muted-foreground"}`}
                    data-field-status={field.status}
                  >
                    {fieldValue(field)}
                  </p>
                </div>
              ))}
            </GroupedList>
          )}
        </section>
      ))}
      <p className="text-xs leading-relaxed text-muted-foreground">{t("debug.apiHint")}</p>
      <section className="flex min-w-0 flex-col gap-2">
        <h2 className="px-1 text-sm font-medium">
          {t("debug.nativeCapabilities")} ({data?.nativeCapabilities.length ?? 0})
        </h2>
        <GroupedList>
          {(data?.nativeCapabilities.length ?? 0) === 0 ? (
            <p className="px-4 py-3 text-xs text-muted-foreground">
              {t("debug.noNativeCapabilities")}
            </p>
          ) : (
            data?.nativeCapabilities.map((cap) => (
              <div
                key={`${cap.id}@${cap.version}`}
                className="flex min-w-0 flex-col gap-1 px-4 py-3 font-mono text-xs"
              >
                <span className="break-all">
                  {cap.id}@{cap.version}
                </span>
                <span className="break-all text-muted-foreground">{cap.methods.join(", ")}</span>
              </div>
            ))
          )}
        </GroupedList>
      </section>
      {renderSlot("debug.panels")}
    </div>
  )
}
