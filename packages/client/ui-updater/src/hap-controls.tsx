import { CircleFadingArrowUp } from "lucide-react"
import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import { Button, GroupedListIcon, Progress, Spinner } from "@orahako/ui-primitives"
import type { HapDownloadState, HapUpdateController } from "./hap"
import type { UpdaterDictionary } from "./dictionary"

export type HapUpdateAboutProps = DerivedComponentProps<
  Record<string, never>,
  UpdaterDictionary,
  undefined,
  undefined,
  {
    readonly hooks: { readonly hapState: ObservableSource<HapDownloadState> }
    readonly check: () => Promise<void>
    readonly save: () => Promise<void>
    readonly cancel: () => Promise<void>
  }
>
export const HapUpdateAboutSection: SlotComponent<HapUpdateAboutProps> = ({
  t,
  useHapState,
  check,
  save,
  cancel,
}) => {
  const state = useHapState()
  const busy = ["checking", "downloading", "verifying", "saving"].includes(state.phase)
  const downloaded = ["downloaded", "saving", "saved"].includes(state.phase)
  const label =
    state.phase === "error" && state.error === "RATE_LIMIT"
      ? t("errorRateLimit")
      : t(`hap.${state.phase}`)
  return (
    <div className="flex flex-col gap-3 px-4 py-3" data-hap-updater="">
      <div className="flex items-center gap-3">
        <GroupedListIcon>
          <CircleFadingArrowUp className="size-4" />
        </GroupedListIcon>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] text-foreground">{t("checkUpdate")}</p>
          <p role="status" className="text-xs text-muted-foreground">
            {label}
            {state.release && state.phase !== "up-to-date"
              ? ` · v${state.release.versionName}`
              : ""}
          </p>
        </div>
        {busy ? (
          <Spinner className="size-4" />
        ) : (
          <Button size="sm" variant="ghost" onClick={() => void check()}>
            {state.phase === "error" ? t("retry") : t("checkUpdate")}
          </Button>
        )}
      </div>
      {state.phase === "downloading" && (
        <Progress value={state.percent} aria-label={t("downloading")} />
      )}
      {state.release?.body && state.phase !== "up-to-date" && (
        <details className="pl-10 text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("releaseNotes")}</summary>
          <p className="mt-2 max-h-40 overflow-y-auto break-words whitespace-pre-wrap">
            {state.release.body}
          </p>
        </details>
      )}
      {downloaded && (
        <div className="flex flex-col gap-2 pl-10">
          <p className="text-xs leading-relaxed text-muted-foreground">{t("hap.unsignedHint")}</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}>
            {t("hap.save")}
          </Button>
          {state.error === "EXPORT" && (
            <p role="alert" className="text-xs text-destructive">
              {t("hap.exportError")}
            </p>
          )}
        </div>
      )}
      {busy && state.phase !== "saving" && (
        <Button className="self-end" size="sm" variant="ghost" onClick={() => void cancel()}>
          {t("cancel")}
        </Button>
      )}
    </div>
  )
}
export function hapControls(controller: HapUpdateController) {
  return {
    hooks: { hapState: controller.state },
    check: () => controller.checkAndDownload(),
    save: () => controller.save(),
    cancel: () => controller.cancel(),
  }
}
