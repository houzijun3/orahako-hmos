import { useCallback, useEffect, useRef, useState } from "react"
import { Bell, Copy, Play, Power, RefreshCw, RotateCw, Send, Shield, Trash2 } from "lucide-react"
import type { AcademicNotificationChannel, ProviderRuntimeSnapshot } from "@orahako/academic-sdk"
import type { DerivedComponentProps, ObservableSource, SlotComponent } from "@orahako/sdk"
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ScrollArea,
} from "@orahako/ui-primitives"
import {
  evaluateNotificationChannels,
  type NativePollingInspection,
  type PollingSyncDiagnostic,
} from "./controller"
import type { NotificationSettingsStoreInstance, NotificationsDictionary } from "./store"

export interface NotificationDebugInject {
  readonly hooks: {
    readonly provider: ObservableSource<ProviderRuntimeSnapshot>
    readonly channels: ObservableSource<readonly AcademicNotificationChannel[]>
  }
  readonly isNative: () => boolean
  readonly checkPermission: () => Promise<boolean>
  readonly requestPermission: () => Promise<boolean>
  readonly checkBatteryOptimization: () => Promise<boolean | null>
  readonly checkExactAlarmPermission: () => Promise<boolean | null>
  readonly hasAuthToken: () => Promise<boolean>
  readonly getSyncDiagnostic: () => PollingSyncDiagnostic
  readonly startPolling: () => Promise<void>
  readonly stopPolling: () => Promise<void>
  readonly checkNow: () => Promise<void>
  readonly forceResync: () => Promise<void>
  readonly sendTestNotification: () => Promise<void>
  readonly inspectPolling: () => Promise<NativePollingInspection | null>
  readonly inspectSystemChannels: () => Promise<readonly Record<string, unknown>[] | null>
}

export type NotificationDebugPanelProps = DerivedComponentProps<
  Record<string, never>,
  NotificationsDictionary,
  undefined,
  NotificationSettingsStoreInstance,
  NotificationDebugInject
>

function renderStatusBadge(value: boolean | null | undefined) {
  if (value === true) {
    return (
      <Badge variant="default" className="text-[10px]">
        OK
      </Badge>
    )
  }
  if (value === false) {
    return (
      <Badge variant="destructive" className="text-[10px]">
        OFF
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="text-[10px]">
      N/A
    </Badge>
  )
}

export const NotificationDebugPanel: SlotComponent<NotificationDebugPanelProps> = (props) => {
  const { t, useStore } = props
  const providerSnap = props.useProvider()
  const channels = props.useChannels()

  const enabled = useStore((s) => s.enabled)
  const checkInterval = useStore((s) => s.checkInterval)
  const notifyNetworkError = useStore((s) => s.notifyNetworkError)
  const disabledChannels = useStore((s) => s.disabledChannels)

  const [permissionGranted, setPermissionGranted] = useState<boolean | null>(null)
  const [batteryIgnored, setBatteryIgnored] = useState<boolean | null>(null)
  const [exactAlarmGranted, setExactAlarmGranted] = useState<boolean | null>(null)
  const [authTokenPresent, setAuthTokenPresent] = useState<boolean | null>(null)
  const [syncDiag, setSyncDiag] = useState<PollingSyncDiagnostic | null>(null)
  const [inspectState, setInspectState] = useState<NativePollingInspection | null>(null)
  const [systemChannels, setSystemChannels] = useState<readonly Record<string, unknown>[] | null>(
    null
  )
  const [logs, setLogs] = useState<string[]>([])
  const followUpTimersRef = useRef<ReturnType<typeof setTimeout>[]>([])

  const plan = evaluateNotificationChannels(channels, providerSnap.provider, disabledChannels)
  const activeChannelIds = plan.channels
    .filter((entry) => entry.active)
    .map((entry) => entry.channel.id)
  const flagSummary = Object.entries(plan.flags)
    .map(([key, val]) => `${key}=${String(val)}`)
    .join(", ")

  const appendLog = useCallback((message: string) => {
    setLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${message}`])
  }, [])

  const {
    isNative,
    checkPermission,
    checkBatteryOptimization,
    checkExactAlarmPermission,
    hasAuthToken,
    getSyncDiagnostic,
    inspectPolling,
    inspectSystemChannels,
  } = props

  const refreshAllDiagnostics = useCallback(async () => {
    setSyncDiag(getSyncDiagnostic())
    const tokenOk = await hasAuthToken().catch(() => false)
    setAuthTokenPresent(tokenOk)
    if (!isNative()) return
    const [perm, battery, alarm, inspect, sysChannels] = await Promise.all([
      checkPermission().catch(() => null),
      checkBatteryOptimization().catch(() => null),
      checkExactAlarmPermission().catch(() => null),
      inspectPolling().catch(() => null),
      inspectSystemChannels().catch(() => null),
    ])
    setPermissionGranted(perm)
    setBatteryIgnored(battery)
    setExactAlarmGranted(alarm)
    setInspectState(inspect)
    setSystemChannels(sysChannels)
  }, [
    checkBatteryOptimization,
    checkExactAlarmPermission,
    checkPermission,
    getSyncDiagnostic,
    hasAuthToken,
    inspectPolling,
    inspectSystemChannels,
    isNative,
  ])

  useEffect(() => {
    void refreshAllDiagnostics()
    return () => {
      for (const timer of followUpTimersRef.current) clearTimeout(timer)
      followUpTimersRef.current = []
    }
  }, [refreshAllDiagnostics])

  async function runNativeAction(name: string, fn: () => Promise<void>) {
    if (!props.isNative()) {
      appendLog(t("debug.nativeOnly"))
      return
    }
    try {
      await fn()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      appendLog(`${name}: ${msg}`)
    }
  }

  function scheduleFollowUpInspect() {
    for (const timer of followUpTimersRef.current) clearTimeout(timer)
    followUpTimersRef.current = [2_000, 5_000].map((delay) =>
      setTimeout(() => {
        void inspectPolling()
          .then((state) => {
            setInspectState(state)
            setSyncDiag(getSyncDiagnostic())
          })
          .catch(() => {})
      }, delay)
    )
  }

  async function copyDiagnostics() {
    const payload = {
      enabled,
      checkInterval,
      notifyNetworkError,
      activeChannelIds,
      flags: plan.flags,
      permissionGranted,
      batteryIgnored,
      exactAlarmGranted,
      authTokenPresent,
      syncDiag,
      inspectState,
      systemChannels,
    }
    try {
      await navigator.clipboard?.writeText(JSON.stringify(payload, null, 2))
      appendLog(t("debug.copied"))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      appendLog(`copy: ${msg}`)
    }
  }

  const syncSummary = syncDiag
    ? `${syncDiag.status}: ${syncDiag.reason}${syncDiag.error ? ` (${syncDiag.error})` : ""}`
    : t("debug.none")

  return (
    <Card data-notification-debug="">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between gap-2 text-sm">
          <span className="flex items-center gap-2">
            <Bell className="size-4" />
            {t("debug.title")}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => void copyDiagnostics()}
          >
            <Copy className="mr-1 size-3" />
            {t("debug.copyDiagnostics")}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t("debug.enabled")}</span>
          {renderStatusBadge(enabled)}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t("debug.interval")}</span>
          <span className="font-mono text-xs">
            {t("debug.intervalMinutes", { minutes: checkInterval })}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t("debug.networkError")}</span>
          {renderStatusBadge(notifyNetworkError)}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t("debug.permission")}</span>
          {renderStatusBadge(permissionGranted)}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t("debug.batteryIgnored")}</span>
          {renderStatusBadge(batteryIgnored)}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t("debug.exactAlarm")}</span>
          {renderStatusBadge(exactAlarmGranted)}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t("debug.authToken")}</span>
          {renderStatusBadge(authTokenPresent)}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t("debug.taskRegistered")}</span>
          {renderStatusBadge(inspectState?.registered ?? null)}
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="shrink-0 text-muted-foreground">{t("debug.syncStatus")}</span>
          <span className="truncate font-mono text-xs">{syncSummary}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">{t("debug.channels")}</span>
          <span className="font-mono text-xs">
            {activeChannelIds.length > 0 ? activeChannelIds.join(", ") : t("debug.none")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">{t("debug.flags")}</span>
          <span className="font-mono text-xs">{flagSummary || t("debug.none")}</span>
        </div>
        {inspectState && (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{t("debug.nativeState")}</span>
            <pre className="max-h-56 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px]">
              {JSON.stringify(inspectState, null, 2)}
            </pre>
          </div>
        )}
        {systemChannels && systemChannels.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{t("debug.systemChannels")}</span>
            <pre className="max-h-36 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px]">
              {JSON.stringify(systemChannels, null, 2)}
            </pre>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void runNativeAction("checkPermission", async () => {
                const granted = await props.checkPermission()
                setPermissionGranted(granted)
                appendLog(`checkPermissions=${String(granted)}`)
              })
            }
          >
            <Shield className="mr-1 size-3.5" />
            {t("debug.checkPermission")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void runNativeAction("requestPermission", async () => {
                const granted = await props.requestPermission()
                setPermissionGranted(granted)
                appendLog(`requestPermissions=${String(granted)}`)
              })
            }
          >
            <Shield className="mr-1 size-3.5" />
            {t("debug.requestPermission")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void runNativeAction("startPolling", async () => {
                await props.startPolling()
                appendLog("polling started")
                await refreshAllDiagnostics()
              })
            }
          >
            <Play className="mr-1 size-3.5" />
            {t("debug.startPolling")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void runNativeAction("stopPolling", async () => {
                await props.stopPolling()
                appendLog("polling stopped")
                await refreshAllDiagnostics()
              })
            }
          >
            <Power className="mr-1 size-3.5" />
            {t("debug.stopPolling")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void runNativeAction("checkNow", async () => {
                await props.checkNow()
                appendLog("polling checkNow triggered")
                await refreshAllDiagnostics()
                scheduleFollowUpInspect()
              })
            }
          >
            <RefreshCw className="mr-1 size-3.5" />
            {t("debug.checkNow")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void runNativeAction("forceResync", async () => {
                await props.forceResync()
                appendLog("polling force resynced")
                await refreshAllDiagnostics()
              })
            }
          >
            <RotateCw className="mr-1 size-3.5" />
            {t("debug.forceResync")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void runNativeAction("sendTestNotification", async () => {
                await props.sendTestNotification()
                appendLog("test notification posted")
              })
            }
          >
            <Send className="mr-1 size-3.5" />
            {t("debug.sendTestNotification")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void runNativeAction("inspect", async () => {
                await refreshAllDiagnostics()
                appendLog("inspect refreshed")
              })
            }
          >
            <RefreshCw className="mr-1 size-3.5" />
            {t("debug.refreshInspect")}
          </Button>
        </div>

        {logs.length > 0 && (
          <div className="flex flex-col gap-1 pt-1">
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" onClick={() => setLogs([])}>
                <Trash2 className="mr-1 size-3.5" />
                {t("debug.clearLog")}
              </Button>
            </div>
            <ScrollArea className="h-24 rounded-md border bg-muted/30 p-2">
              <div className="flex flex-col gap-0.5 font-mono text-[11px] text-muted-foreground">
                {logs.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            </ScrollArea>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
