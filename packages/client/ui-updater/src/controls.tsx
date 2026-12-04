import {
  AlertCircle,
  CheckCircle2,
  CircleFadingArrowUp,
  Download,
  RotateCcw,
  Settings,
} from "lucide-react"
import { useCallback, useState } from "react"
import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import type { PluginUpdateService, UpdateChannel, UpdateInfo } from "./contract"
import {
  blurActiveElement,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GroupedListIcon,
  Input,
  Separator,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
  useLongPress,
} from "@orahako/ui-primitives"
import type { UpdaterDictionary } from "./dictionary"
import type { PwaInstallState } from "./pwa"
import { isUpdateChannel, type UpdaterPreferencesStore } from "./store"

type CheckPhase = "idle" | "checking" | "up-to-date" | "error"

export function HarmonyUpdateAboutSection({ locale }: { locale: "zh" | "en" }) {
  return (
    <p className="text-sm text-muted-foreground">
      {locale === "zh"
        ? "此测试版通过安装新的 HAP 更新。"
        : "Install a new HAP to update this test build."}
    </p>
  )
}

const toMirrorToggleValue = (mirror: string): string => (mirror === "" ? "__direct__" : mirror)

export interface UpdaterAboutInject {
  readonly updater: PluginUpdateService
  readonly currentVersion: string
  readonly isNative: () => boolean
  readonly onPresentUpdate: (info: UpdateInfo) => void
  readonly promptPwaInstall: () => Promise<unknown>
  readonly hooks: {
    readonly installState: ObservableSource<PwaInstallState>
  }
}

export type UpdaterAboutSectionProps = DerivedComponentProps<
  Record<string, never>,
  UpdaterDictionary,
  undefined,
  UpdaterPreferencesStore,
  UpdaterAboutInject
>

export const UpdaterAboutSection: SlotComponent<UpdaterAboutSectionProps> = (props) => {
  const {
    t,
    useStore,
    actions,
    updater,
    isNative,
    onPresentUpdate,
    promptPwaInstall,
    useInstallState,
  } = props

  const mirror = useStore((s) => s.mirror)
  const channel = useStore((s) => s.channel)
  const installState = useInstallState()
  const mirrors = updater.getMirrors()
  const native = isNative()

  const [checkPhase, setCheckPhase] = useState<CheckPhase>("idle")
  const [errorMsg, setErrorMsg] = useState("")
  const [showMirrorDialog, setShowMirrorDialog] = useState(false)
  const [dialogPreset, setDialogPreset] = useState("")
  const [dialogCustomValue, setDialogCustomValue] = useState("")
  const [dialogChannel, setDialogChannel] = useState<UpdateChannel>("stable")
  const [showIosInstructions, setShowIosInstructions] = useState(false)
  const [promptingInstall, setPromptingInstall] = useState(false)

  const openMirrorDialog = useCallback(() => {
    const isPreset = mirrors.some((m) => m.value === mirror)
    if (isPreset) {
      setDialogPreset(toMirrorToggleValue(mirror))
      setDialogCustomValue("")
    } else {
      setDialogPreset("__custom__")
      setDialogCustomValue(mirror)
    }
    setDialogChannel(channel)
    setShowMirrorDialog(true)
  }, [channel, mirror, mirrors])

  const longPressHandlers = useLongPress(openMirrorDialog)

  const confirmMirror = () => {
    const nextMirror =
      dialogPreset === "__custom__"
        ? dialogCustomValue.trim()
        : dialogPreset === "__direct__"
          ? ""
          : dialogPreset
    actions.setMirror(nextMirror)
    actions.setChannel(dialogChannel)
    if (dialogChannel !== channel || nextMirror !== mirror) {
      setCheckPhase("idle")
      setErrorMsg("")
    }
    setShowMirrorDialog(false)
  }

  const handleCheck = useCallback(async () => {
    if (!native) return
    setCheckPhase("checking")
    try {
      const info = await updater.checkForUpdate({
        automatic: false,
        mirror,
        channel,
      })
      if (info.available || info.apkUpdateAvailable) {
        blurActiveElement()
        onPresentUpdate(info)
        setCheckPhase("idle")
      } else {
        setCheckPhase("up-to-date")
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : ""
      setErrorMsg(message === "RATE_LIMIT" ? t("errorRateLimit") : t("errorNetwork"))
      setCheckPhase("error")
    }
  }, [channel, mirror, native, onPresentUpdate, t, updater])

  const handleReset = useCallback(async () => {
    try {
      await updater.resetToBuiltin()
      setCheckPhase("idle")
    } catch {
      // Ignore reset errors on unmodified bundles.
    }
  }, [updater])

  const showInstallRow =
    !native &&
    !installState.installed &&
    (Boolean(installState.deferredPrompt) || installState.isIos)

  const handleInstallPwa = async () => {
    if (!installState.deferredPrompt) {
      setShowIosInstructions(true)
      return
    }
    setPromptingInstall(true)
    try {
      await promptPwaInstall()
    } finally {
      setPromptingInstall(false)
    }
  }

  const channelLabel =
    channel === "beta"
      ? t("channelBeta")
      : channel === "canary"
        ? t("channelCanary")
        : t("channelStable")
  const dialogChannelDesc =
    dialogChannel === "beta"
      ? t("channelBetaDesc")
      : dialogChannel === "canary"
        ? t("channelCanaryDesc")
        : t("channelStableDesc")

  if (!native && !showInstallRow) return null

  return (
    <div data-updater-about="" className="flex flex-col divide-y divide-border/50">
      {showInstallRow && (
        <>
          <button
            type="button"
            onClick={() => void handleInstallPwa()}
            disabled={promptingInstall}
            className="flex items-center gap-3 px-4 py-3 transition-colors active:bg-muted/60 disabled:opacity-50"
          >
            <GroupedListIcon>
              <Download className="size-4" />
            </GroupedListIcon>
            <span className="flex-1 text-left text-[15px] font-medium text-foreground">
              {t("installApp")}
            </span>
            <span className="text-xs text-muted-foreground">{t("installAppDesc")}</span>
          </button>

          <Dialog open={showIosInstructions} onOpenChange={setShowIosInstructions}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("installAppIosTitle")}</DialogTitle>
                <DialogDescription>{t("installAppDesc")}</DialogDescription>
              </DialogHeader>
              <ol className="ml-5 list-decimal space-y-2 text-sm">
                <li>{t("installAppIosStep1")}</li>
                <li>{t("installAppIosStep2")}</li>
                <li>{t("installAppIosStep3")}</li>
              </ol>
              <DialogFooter>
                <Button variant="secondary" onClick={() => setShowIosInstructions(false)}>
                  {t("ok")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}

      {native && (
        <>
          {checkPhase === "idle" && (
            <button
              type="button"
              onClick={() => void handleCheck()}
              {...longPressHandlers}
              className="flex items-center gap-3 px-4 py-3 transition-colors active:bg-muted/60"
            >
              <GroupedListIcon>
                <CircleFadingArrowUp className="size-4" />
              </GroupedListIcon>
              <span className="flex-1 text-left text-[15px] font-medium text-foreground">
                {t("checkUpdate")}
              </span>
              <span className="text-xs text-muted-foreground">{channelLabel}</span>
            </button>
          )}
          {checkPhase === "checking" && (
            <div className="flex items-center gap-3 px-4 py-3">
              <GroupedListIcon>
                <Spinner className="size-4" />
              </GroupedListIcon>
              <span className="flex-1 text-left text-[15px] text-muted-foreground">
                {t("checking")}
              </span>
            </div>
          )}
          {checkPhase === "up-to-date" && (
            <button
              type="button"
              onClick={() => void handleCheck()}
              {...longPressHandlers}
              className="flex items-center gap-3 px-4 py-3 transition-colors active:bg-muted/60"
            >
              <GroupedListIcon>
                <CheckCircle2 className="size-4" />
              </GroupedListIcon>
              <span className="flex-1 text-left text-[15px] text-muted-foreground">
                {t("upToDateDesc")}
              </span>
              <span className="text-xs text-muted-foreground">{channelLabel}</span>
            </button>
          )}
          {checkPhase === "error" && (
            <div className="flex flex-col gap-2 px-4 py-3">
              <div className="flex items-center gap-3">
                <GroupedListIcon className="bg-destructive/12 text-destructive">
                  <AlertCircle className="size-4" />
                </GroupedListIcon>
                <span className="flex-1 text-left text-sm text-destructive">{errorMsg}</span>
              </div>
              <div className="ml-11 flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void handleCheck()}>
                  {t("retry")}
                </Button>
                <Button size="sm" variant="outline" onClick={openMirrorDialog}>
                  <Settings className="size-3.5" />
                  {t("mirrorSettings")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void handleReset()}>
                  {t("resetToFactory")}
                </Button>
              </div>
            </div>
          )}

          <Dialog open={showMirrorDialog} onOpenChange={setShowMirrorDialog}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("mirrorSettings")}</DialogTitle>
                <DialogDescription>{t("mirrorSettingsDesc")}</DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                <ToggleGroup
                  type="single"
                  value={dialogPreset}
                  onValueChange={(v) => {
                    if (v) setDialogPreset(v)
                  }}
                  variant="outline"
                  size="sm"
                  className="flex flex-wrap"
                >
                  {mirrors.map((m) => (
                    <ToggleGroupItem
                      key={m.value}
                      value={toMirrorToggleValue(m.value)}
                      className="text-xs"
                    >
                      {m.label}
                    </ToggleGroupItem>
                  ))}
                  <ToggleGroupItem value="__custom__" className="text-xs">
                    {t("mirrorCustom")}
                  </ToggleGroupItem>
                </ToggleGroup>
                {dialogPreset === "__custom__" && (
                  <Input
                    placeholder={t("mirrorPlaceholder")}
                    value={dialogCustomValue}
                    onChange={(e) => setDialogCustomValue(e.target.value)}
                    className="text-xs"
                  />
                )}
                <Separator />
                <div className="flex flex-col gap-2">
                  <span className="text-sm font-medium">{t("channel")}</span>
                  <ToggleGroup
                    type="single"
                    value={dialogChannel}
                    onValueChange={(v) => {
                      if (isUpdateChannel(v)) setDialogChannel(v)
                    }}
                    variant="outline"
                    size="sm"
                    className="flex flex-wrap"
                  >
                    <ToggleGroupItem value="stable" className="text-xs">
                      {t("channelStable")}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="beta" className="text-xs">
                      {t("channelBeta")}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="canary" className="text-xs">
                      {t("channelCanary")}
                    </ToggleGroupItem>
                  </ToggleGroup>
                  <p className="text-xs text-muted-foreground">{dialogChannelDesc}</p>
                </div>
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">{t("resetToFactory")}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setShowMirrorDialog(false)
                    void handleReset()
                  }}
                >
                  <RotateCcw className="size-3.5" />
                  {t("resetToFactory")}
                </Button>
              </div>
              <DialogFooter>
                <Button onClick={confirmMirror}>{t("confirm")}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  )
}
