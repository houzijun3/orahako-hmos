import { useMemo, useState } from "react"
import { BookOpen, ExternalLink } from "lucide-react"
import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import {
  Button,
  GroupedList,
  GroupedListItem,
  GroupedListIcon,
  Input,
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
  ResponsiveModalDescription,
  useBackHandler,
} from "@orahako/ui-primitives"
import type { ProfileDictionary } from "../dictionary"

export interface OpenSourcePackage {
  readonly name: string
  readonly version: string
  readonly license: string
  readonly url: string
  readonly author: string
  readonly texts: readonly { readonly name: string; readonly text: string }[]
}
export interface OpenSourceNotices {
  readonly packages: readonly OpenSourcePackage[]
}
export type AcknowledgmentsProps = DerivedComponentProps<
  Record<string, never>,
  ProfileDictionary,
  undefined,
  undefined,
  {
    readonly hooks: {
      readonly notices: ObservableSource<{
        readonly data: OpenSourceNotices | null
        readonly error: boolean
      }>
    }
    readonly retry: () => void
  }
>
export const AcknowledgmentsPage: SlotComponent<AcknowledgmentsProps> = ({
  t,
  useNotices,
  retry,
}) => {
  const { data: notices, error: loadError } = useNotices()
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<OpenSourcePackage | null>(null)
  useBackHandler(() => setSelected(null), selected !== null)
  const filtered = useMemo(
    () =>
      (notices?.packages ?? []).filter((entry) =>
        `${entry.name} ${entry.license}`.toLowerCase().includes(search.trim().toLowerCase())
      ),
    [notices, search]
  )
  return (
    <div
      className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pb-6"
      data-page="acknowledgments"
    >
      <p className="text-sm leading-relaxed text-muted-foreground">{t("oss.intro")}</p>
      <section className="flex flex-col gap-2">
        <h2 className="px-1 text-xs font-medium text-muted-foreground">{t("oss.origin")}</h2>
        <GroupedList inset="icon">
          <a
            href="https://github.com/Youwenqwq/orahako"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 px-4 py-3"
          >
            <GroupedListIcon>
              <BookOpen className="size-4" />
            </GroupedListIcon>
            <div className="min-w-0 flex-1">
              <p className="text-[15px]">Orahako · Youwenqwq</p>
              <p className="text-xs text-muted-foreground">GPL-3.0 · {t("oss.upstream")}</p>
            </div>
            <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
          </a>
          <div className="px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            {t("oss.portable")}
          </div>
        </GroupedList>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="px-1 text-xs font-medium text-muted-foreground">
          {t("oss.dependencies")} {notices ? `· ${notices.packages.length}` : ""}
        </h2>
        <Input
          aria-label={t("oss.search")}
          placeholder={t("oss.search")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {!notices && (
          <p role="status" className="text-sm text-muted-foreground">
            {loadError ? t("oss.error") : t("oss.loading")}
          </p>
        )}
        {loadError && (
          <Button variant="outline" onClick={retry}>
            {t("oss.retry")}
          </Button>
        )}
        {notices && (
          <GroupedList>
            {filtered.map((entry) => (
              <GroupedListItem
                key={`${entry.name}@${entry.version}`}
                title={entry.name}
                description={`${entry.version} · ${entry.license}`}
                chevron
                onClick={() => setSelected(entry)}
              />
            ))}
          </GroupedList>
        )}
        {notices && filtered.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("oss.empty")}</p>
        )}
      </section>
      <ResponsiveModal
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
      >
        <ResponsiveModalContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-2xl">
          <ResponsiveModalHeader>
            <ResponsiveModalTitle className="break-all">{selected?.name}</ResponsiveModalTitle>
            <ResponsiveModalDescription>
              {selected?.version} · {selected?.license}
            </ResponsiveModalDescription>
          </ResponsiveModalHeader>
          <div className="min-h-0 overflow-y-auto px-4 pb-5 text-xs leading-relaxed sm:px-0">
            {selected && (
              <>
                <a
                  className="inline-flex items-center gap-1 text-primary"
                  href={selected.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("oss.project")}
                  <ExternalLink className="size-3" />
                </a>
                {selected.author && (
                  <p className="mt-2 break-words text-muted-foreground">{selected.author}</p>
                )}
                {selected.texts.length ? (
                  selected.texts.map((text) => (
                    <pre key={text.name} className="mt-4 font-mono break-words whitespace-pre-wrap">
                      {text.text}
                    </pre>
                  ))
                ) : (
                  <p className="mt-4 text-muted-foreground">{t("oss.declarationOnly")}</p>
                )}
              </>
            )}
          </div>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </div>
  )
}
