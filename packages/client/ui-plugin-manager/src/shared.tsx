import { AlertTriangle, ArrowRight, Globe, Server, ShieldAlert } from "lucide-react"
import { useState } from "react"
import type {
  MarketplacePlugin,
  MarketplacePluginWithdrawn,
  MarketplaceRelease,
  TranslationKeyOf,
} from "@orahako/sdk"
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@orahako/ui-primitives"
import type { PluginsDictionary } from "./dictionary"

type TranslateFn = (
  key: TranslationKeyOf<PluginsDictionary>,
  params?: Record<string, string | number>
) => string

export interface PendingInstallConfirmation {
  readonly plugin: MarketplacePlugin
  readonly release: MarketplaceRelease
  readonly isUpdate: boolean
}

export function UpdatesDot() {
  return (
    <span
      aria-hidden="true"
      data-plugin-updates-dot=""
      className="absolute -top-0.5 -right-1 size-2 rounded-full bg-primary ring-2 ring-background"
    />
  )
}

export function InstallConfirmDialog({
  pending,
  locked,
  t,
  onCancel,
  onConfirm,
}: {
  readonly pending: PendingInstallConfirmation | null
  readonly locked: boolean
  readonly t: TranslateFn
  readonly onCancel: () => void
  readonly onConfirm: () => void
}) {
  const [rendered, setRendered] = useState<PendingInstallConfirmation | null>(pending)
  if (pending !== null && pending !== rendered) {
    setRendered(pending)
  }
  const active = pending ?? rendered
  const hosts = active?.release.hosts ?? []
  const customHosts = active?.release.customHosts === true
  const hasNetworkDisclosure = hosts.length > 0 || customHosts
  const dialogDescriptionKey: TranslationKeyOf<PluginsDictionary> =
    hosts.length > 0 && customHosts
      ? "installDialogHostsAndCustomDesc"
      : hosts.length > 0
        ? "installDialogHostsDesc"
        : customHosts
          ? "installDialogCustomHostsDesc"
          : "installDialogUnreviewedDesc"

  return (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      {active && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              <span>
                {t(active.isUpdate ? "updateDialogTitle" : "installDialogTitle", {
                  name: active.plugin.name,
                })}
              </span>
              <span className="font-mono text-xs font-normal text-muted-foreground">
                v{active.release.version}
              </span>
            </DialogTitle>
            <DialogDescription>{t(dialogDescriptionKey)}</DialogDescription>
          </DialogHeader>
          {active.plugin.trust === "unreviewed" && (
            <div
              data-install-unreviewed-warning
              className="flex items-start gap-2 rounded-xl bg-amber-500/12 px-3 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200"
            >
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
              <span>{t("unreviewedWarning")}</span>
            </div>
          )}
          {hasNetworkDisclosure && (
            <div className="flex flex-col gap-2.5">
              {hosts.length > 0 && (
                <ul className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl bg-muted/50 p-3">
                  {hosts.map((host) => (
                    <li
                      key={host}
                      className="flex items-center gap-2 font-mono text-xs text-foreground"
                    >
                      <Globe className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{host}</span>
                    </li>
                  ))}
                </ul>
              )}
              {customHosts && (
                <div
                  data-install-custom-hosts=""
                  className="flex items-start gap-2.5 rounded-xl bg-primary/10 px-3 py-2.5 text-xs text-foreground dark:bg-primary/14"
                >
                  <Server className="mt-0.5 size-3.5 shrink-0 text-primary" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium">{t("customHostsLabel")}</div>
                    <p className="leading-relaxed text-muted-foreground">{t("customHostsHint")}</p>
                  </div>
                </div>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("installDialogHostsNote")}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onCancel}>
              {t("installDialogCancel")}
            </Button>
            <Button disabled={locked} onClick={onConfirm}>
              {t(active.isUpdate ? "installDialogConfirmUpdate" : "installDialogConfirmInstall")}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}

export function WithdrawnNotice({
  withdrawn,
  message,
  t,
  onOpenReplacement,
  className,
  dataAttr,
}: {
  readonly withdrawn: MarketplacePluginWithdrawn
  readonly message: string
  readonly t: TranslateFn
  readonly onOpenReplacement?: (id: string) => void
  readonly className?: string
  readonly dataAttr?: Record<string, string | boolean>
}) {
  return (
    <div
      {...dataAttr}
      className={cn(
        "flex flex-col gap-2 rounded-xl bg-amber-500/12 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200",
        className
      )}
    >
      <div className="flex items-start gap-2 leading-relaxed">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        <span>{message}</span>
      </div>
      {withdrawn.replacedBy && onOpenReplacement && (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-lg px-2.5 text-xs"
            data-plugin-replacement={withdrawn.replacedBy}
            onClick={() => onOpenReplacement(withdrawn.replacedBy!)}
          >
            {t("viewReplacement")}
            <ArrowRight data-icon="inline-end" className="size-3.5" />
          </Button>
        </div>
      )}
    </div>
  )
}
