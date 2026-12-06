import {
  getSlice,
  hasSlice,
  supportsPlugin,
  type AcademicNotificationChannel,
  type AcademicNotificationService,
  type NativePollingSlice,
  type ProviderRuntimeService,
  type SchoolProvider,
  type SessionService,
} from "@orahako/academic-sdk"
import {
  loadNativeCapabilities,
  type PluginNativeService,
  type PluginWidgetService,
} from "@orahako/sdk"
import type { NotificationSettingsStoreInstance } from "./store"

export const NOTIFICATIONS_CORE_CAPABILITY = "notifications.core@1"
export const BACKGROUND_TASKS_CAPABILITY = "background.tasks@1"

export interface EvaluatedNotificationChannel {
  readonly channel: AcademicNotificationChannel
  readonly supported: boolean
  readonly userEnabled: boolean
  readonly active: boolean
  readonly participatesInPolling: boolean
}

export interface ComputedPollingPlan {
  readonly channels: readonly EvaluatedNotificationChannel[]
  readonly flags: Readonly<Record<string, boolean>>
  readonly hasEnabledFlag: boolean
}

export function evaluateNotificationChannels(
  channels: readonly AcademicNotificationChannel[],
  provider: SchoolProvider | null,
  disabledChannels: Readonly<Record<string, boolean>>
): ComputedPollingPlan {
  const evaluated: EvaluatedNotificationChannel[] = []
  const flags: Record<string, boolean> = {}

  for (const channel of channels) {
    const supported =
      provider !== null &&
      supportsPlugin(provider.supportedPlugins, channel.pluginId) &&
      (channel.slice === undefined || hasSlice(provider, channel.slice))
    const userEnabled = disabledChannels[channel.id] !== true
    const active = supported && userEnabled
    const participatesInPolling = channel.toPollingFlag !== undefined

    evaluated.push({
      channel,
      supported,
      userEnabled,
      active,
      participatesInPolling,
    })

    const mapping = channel.toPollingFlag
    if (mapping === undefined) continue
    if (typeof mapping === "string") {
      flags[mapping] = active
    } else {
      const mapped = mapping(active)
      if (typeof mapped === "boolean") {
        flags[channel.id] = mapped
      } else {
        for (const [flagKey, flagValue] of Object.entries(mapped)) {
          flags[flagKey] = Boolean(flagValue)
        }
      }
    }
  }

  const hasEnabledFlag = Object.values(flags).some(Boolean)
  return {
    channels: evaluated,
    flags,
    hasEnabledFlag,
  }
}

export function hashNotifyAccount(providerId: string, username: string): string {
  let hash = 2166136261
  const input = `${providerId}:${username}`
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

function stableFlagsEntries(
  flags: Readonly<Record<string, boolean>>
): ReadonlyArray<readonly [string, boolean]> {
  return Object.keys(flags)
    .sort()
    .map((key) => [key, Boolean(flags[key])] as const)
}

async function readPollingToken(slice: NativePollingSlice): Promise<string | undefined> {
  try {
    return (await slice.getAuthToken()) ?? undefined
  } catch {
    return undefined
  }
}

async function readExtraPayload(slice: NativePollingSlice): Promise<Record<string, unknown>> {
  if (typeof slice.getExtraPayload !== "function") return {}
  try {
    const extra = await slice.getExtraPayload()
    return extra && typeof extra === "object" && !Array.isArray(extra) ? extra : {}
  } catch {
    return {}
  }
}

export interface PollingSyncDiagnostic {
  readonly status: "idle" | "registered" | "stopped" | "skipped" | "error"
  readonly reason: string
  readonly updatedAt: string
  readonly task?: { readonly pluginId: string; readonly taskId: string }
  readonly hasAuthToken?: boolean
  readonly error?: string
}

export interface NativePollingInspection {
  readonly taskId?: string
  readonly pluginId?: string
  readonly registered?: boolean
  readonly task?: Readonly<Record<string, unknown>>
  readonly lastExecution?: Readonly<Record<string, unknown>>
  readonly workInfos?: readonly Readonly<Record<string, unknown>>[]
  readonly state?: Readonly<Record<string, unknown>>
}

type BackgroundTaskRef = {
  readonly pluginId: string
  readonly taskId: string
}

export interface AcademicPollingControllerOptions {
  readonly store: NotificationSettingsStoreInstance
  readonly notifications: AcademicNotificationService
  readonly provider: ProviderRuntimeService
  readonly session: SessionService
  readonly native: PluginNativeService
  readonly widgets: PluginWidgetService
  readonly loadCapabilities?: () => Promise<unknown>
}

export class AcademicPollingController {
  private readonly store: NotificationSettingsStoreInstance
  private readonly notifications: AcademicNotificationService
  private readonly provider: ProviderRuntimeService
  private readonly session: SessionService
  private readonly native: PluginNativeService
  private readonly widgets: PluginWidgetService
  private readonly ensureCapabilitiesLoaded: () => Promise<unknown>

  private nativeQueue: Promise<void> = Promise.resolve()
  private pollingSync: Promise<void> = Promise.resolve()
  private pollingRevision = 0
  private lifecycleRevision = 0
  private permissionRevision = 0
  private stopped = false
  private disposed = false
  private lastPollingHash = ""
  private lastBoundTask: BackgroundTaskRef | undefined
  private pendingTokenRefresh = false
  private pendingCheck = false
  private lastSync: PollingSyncDiagnostic = {
    status: "idle",
    reason: "not_synced_yet",
    updatedAt: new Date(0).toISOString(),
  }

  private previousProviderId: string | null = null
  private previousActiveChannels = new Map<string, AcademicNotificationChannel>()
  private previousSessionSnapshot: {
    isAuthenticated: boolean
    username: string | null
    credential: string | null
    sessionExpired: boolean
    hasHydrated: boolean
  }
  private previousStoreEnabled: boolean
  private readonly unsubscribers: Array<() => void> = []

  constructor(options: AcademicPollingControllerOptions) {
    this.store = options.store
    this.notifications = options.notifications
    this.provider = options.provider
    this.session = options.session
    this.native = options.native
    this.widgets = options.widgets
    this.ensureCapabilitiesLoaded = options.loadCapabilities ?? loadNativeCapabilities

    const initialSession = this.session.getSnapshot()
    this.stopped = !initialSession.isAuthenticated
    this.previousSessionSnapshot = {
      isAuthenticated: initialSession.isAuthenticated,
      username: initialSession.username,
      credential: initialSession.credential,
      sessionExpired: initialSession.sessionExpired,
      hasHydrated: initialSession.hasHydrated,
    }
    this.previousStoreEnabled = this.store.source.getSnapshot().enabled

    this.attachSubscriptions()
    this.reconcileChannels()
    void this.sync()
  }

  getPlan(): ComputedPollingPlan {
    return evaluateNotificationChannels(
      this.notifications.getSnapshot(),
      this.provider.getSnapshot().provider,
      this.store.source.getSnapshot().disabledChannels
    )
  }

  private resolveTask(): BackgroundTaskRef | undefined {
    const activeProvider = this.provider.getSnapshot().provider
    if (!activeProvider) return undefined
    const pollingSlice = getSlice(activeProvider, "nativePolling")
    if (!pollingSlice) return undefined
    return {
      pluginId: pollingSlice.pluginId ?? `${activeProvider.id}.provider`,
      taskId: pollingSlice.handlerId ?? activeProvider.id,
    }
  }

  async checkNotificationPermission(): Promise<boolean> {
    const result = await this.callNotifications<{ granted?: boolean }>("checkPermissions")
    return result?.granted === true
  }

  async requestNotificationPermission(): Promise<boolean> {
    if (await this.checkNotificationPermission()) return true
    const result = await this.callNotifications<{ granted?: boolean }>("requestPermissions")
    return result?.granted === true
  }

  async checkBatteryOptimization(): Promise<boolean | null> {
    if (!this.native.isNative) return null
    const result = await this.callNotifications<{ ignored?: boolean }>("checkBatteryOptimization")
    if (!result) return null
    return result.ignored === true
  }

  async checkExactAlarmPermission(): Promise<boolean | null> {
    if (!this.native.isNative) return null
    const result = await this.callNotifications<{ granted?: boolean }>("checkExactAlarmPermission")
    if (!result) return null
    return result.granted === true
  }

  async openNotificationSettings(): Promise<boolean> {
    if (!this.native.isNative) return false
    const result = await this.callNotifications<{ opened?: boolean }>("openNotificationSettings")
    return result?.opened === true
  }

  getSyncDiagnostic(): PollingSyncDiagnostic {
    return this.lastSync
  }

  async hasAuthToken(): Promise<boolean> {
    const activeProvider = this.provider.getSnapshot().provider
    const pollingSlice = getSlice(activeProvider, "nativePolling")
    if (!pollingSlice) return false
    return Boolean(await readPollingToken(pollingSlice))
  }

  async inspectSystemChannels(): Promise<readonly Record<string, unknown>[] | null> {
    if (!this.native.isNative) return null
    const result = await this.callNotifications<{ channels?: Record<string, unknown>[] }>(
      "getChannelStatus"
    )
    return Array.isArray(result?.channels) ? result.channels : null
  }

  async sendTestNotification(): Promise<void> {
    if (!this.native.isNative) return
    const granted = await this.checkNotificationPermission()
    if (!granted) {
      throw new Error("Notification permission not granted")
    }
    const activeProvider = this.provider.getSnapshot().provider
    const pollingSlice = getSlice(activeProvider, "nativePolling")
    const providerChannels = pollingSlice?.getNotificationChannels?.() ?? []
    const targetChannel = providerChannels[0] ?? {
      id: "orahako_debug",
      name: "通知调试",
      description: "用于验证本地通知通道是否正常",
      importance: "high" as const,
      sound: true,
      vibration: true,
    }
    await this.callNotifications("ensureChannel", { ...targetChannel })
    await this.callNotifications("post", {
      channelId: targetChannel.id,
      title: "酸橙盒测试通知",
      body: `本地通知通道（${targetChannel.name}）工作正常 · ${new Date().toLocaleTimeString()}`,
      priority: "high",
      category: "status",
      tag: "orahako_debug_test",
    })
  }

  async forceResync(): Promise<void> {
    this.lastPollingHash = ""
    await this.sync({ refreshToken: true })
  }

  async inspect(): Promise<NativePollingInspection | null> {
    const task = this.resolveTask() ?? this.lastBoundTask
    if (!task) return null
    const result = await this.callBackgroundTasks<NativePollingInspection>("inspect", task)
    if (!result) return null
    return result
  }

  private recordSync(
    status: PollingSyncDiagnostic["status"],
    reason: string,
    extra: Partial<Pick<PollingSyncDiagnostic, "task" | "hasAuthToken" | "error">> = {}
  ): void {
    this.lastSync = {
      status,
      reason,
      updatedAt: new Date().toISOString(),
      ...extra,
    }
  }

  sync(options: { checkNow?: boolean; refreshToken?: boolean } = {}): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const revision = ++this.pollingRevision
    this.pendingTokenRefresh ||= options.refreshToken === true
    this.pendingCheck ||= options.checkNow === true

    this.pollingSync = this.enqueueNative(async () => {
      if (this.disposed || !this.native.isNative || revision !== this.pollingRevision) return

      const sessionSnap = this.session.getSnapshot()
      const storeHydrated = this.store.hydrated.getSnapshot()
      if (!sessionSnap.hasHydrated || !storeHydrated) {
        this.recordSync("skipped", "awaiting_hydration")
        return
      }

      const settings = this.store.source.getSnapshot()
      const activeProvider = this.provider.getSnapshot().provider
      const pollingSlice = getSlice(activeProvider, "nativePolling")
      const providerId = activeProvider?.id
      const task =
        activeProvider && pollingSlice
          ? {
              pluginId: pollingSlice.pluginId ?? `${activeProvider.id}.provider`,
              taskId: pollingSlice.handlerId ?? activeProvider.id,
            }
          : undefined
      const registeredChannels = this.notifications.getSnapshot()
      const plan = evaluateNotificationChannels(
        registeredChannels,
        activeProvider,
        settings.disabledChannels
      )

      const isValid = (): boolean =>
        !this.disposed &&
        revision === this.pollingRevision &&
        !this.stopped &&
        this.session.getSnapshot().isAuthenticated

      // During cold start, feature plugins (grades/exams) may register their
      // notification channels slightly after notificationsPlugin activates.
      // Never unregister the persisted native task (which wipes diagnostics)
      // just because no channels have registered yet.
      if (
        isValid() &&
        settings.enabled &&
        !settings.notifyNetworkError &&
        registeredChannels.length === 0
      ) {
        this.recordSync("skipped", "awaiting_channels", { task })
        return
      }

      const stopReason = !isValid()
        ? "not_authenticated"
        : !settings.enabled && !this.pendingTokenRefresh
          ? "disabled"
          : !plan.hasEnabledFlag && !settings.notifyNetworkError
            ? "no_enabled_channels"
            : sessionSnap.sessionExpired
              ? "session_expired"
              : !activeProvider || !providerId
                ? "no_provider"
                : !pollingSlice || !task
                  ? "no_polling_slice"
                  : !sessionSnap.username
                    ? "missing_username"
                    : null

      if (stopReason !== null) {
        const stopTarget = task ?? this.lastBoundTask
        await this.stopPollingNative(stopTarget)
        this.lastPollingHash = ""
        this.recordSync("stopped", stopReason, { task: stopTarget })
        return
      }

      const resolvedTask = task!
      const resolvedSlice = pollingSlice!
      const resolvedProviderId = providerId!
      this.lastBoundTask = resolvedTask
      const authToken = await readPollingToken(resolvedSlice)
      if (!isValid()) return
      if (!authToken) {
        await this.stopPollingNative(resolvedTask)
        this.lastPollingHash = ""
        this.recordSync("stopped", "missing_auth_token", {
          task: resolvedTask,
          hasAuthToken: false,
        })
        return
      }

      const extraPayload = await readExtraPayload(resolvedSlice)
      if (!isValid()) return

      const hash = JSON.stringify([
        resolvedProviderId,
        resolvedTask.pluginId,
        resolvedTask.taskId,
        sessionSnap.username,
        authToken,
        extraPayload,
        settings.checkInterval,
        stableFlagsEntries(plan.flags),
        settings.notifyNetworkError,
      ])

      if (hash === this.lastPollingHash && !this.pendingTokenRefresh && !this.pendingCheck) {
        this.recordSync("registered", "unchanged", {
          task: resolvedTask,
          hasAuthToken: true,
        })
        return
      }

      if (!settings.enabled) {
        this.pendingCheck = false
        await this.stopPollingNative(resolvedTask)
        this.lastPollingHash = ""
        this.recordSync("stopped", "disabled", { task: resolvedTask, hasAuthToken: true })
        return
      }

      if (!(await this.checkNotificationPermission())) {
        if (!isValid()) return
        this.store.actions.setEnabled(false)
        this.recordSync("stopped", "permission_denied", {
          task: resolvedTask,
          hasAuthToken: true,
        })
        return
      }
      if (!isValid()) return

      const channels = resolvedSlice.getNotificationChannels?.()
      if (channels && channels.length > 0) {
        await this.callNotifications("ensureChannels", { channels })
      }
      if (!isValid()) return

      const script = resolvedSlice.getBackgroundScript?.()
      if (!script) {
        await this.stopPollingNative(resolvedTask)
        this.lastPollingHash = ""
        this.recordSync("stopped", "missing_background_script", {
          task: resolvedTask,
          hasAuthToken: true,
        })
        return
      }

      try {
        await this.callBackgroundTasks("register", {
          ...resolvedTask,
          script,
          intervalMinutes: settings.checkInterval,
          requiresNetwork: true,
          payload: {
            ...extraPayload,
            serverConfig: resolvedSlice.getServerConfig(),
            providerId: resolvedProviderId,
            accountHash: hashNotifyAccount(resolvedProviderId, sessionSnap.username!),
            authToken,
            ...plan.flags,
            notifyNetworkError: settings.notifyNetworkError,
          },
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.recordSync("error", "register_failed", {
          task: resolvedTask,
          hasAuthToken: true,
          error: message,
        })
        throw err
      }
      if (!isValid()) return

      this.lastPollingHash = hash
      this.pendingTokenRefresh = false
      this.recordSync("registered", "synced", {
        task: resolvedTask,
        hasAuthToken: true,
      })
      if (this.pendingCheck) {
        this.pendingCheck = false
        await this.callBackgroundTasks("runNow", resolvedTask)
      }
    })

    return this.pollingSync
  }

  async setPollingEnabled(enabled: boolean): Promise<boolean> {
    if (this.disposed) return false
    const plan = this.getPlan()
    const hasPollingChannels = plan.channels.some(
      (item) => item.supported && item.participatesInPolling
    )
    if (enabled && !hasPollingChannels && !this.store.source.getSnapshot().notifyNetworkError) {
      return false
    }

    const revision = ++this.permissionRevision
    const lifecycle = this.lifecycleRevision
    const sessionBefore = this.session.getSnapshot()

    if (!enabled) {
      this.store.actions.setEnabled(false)
      await this.pollingSync
      return true
    }

    if (!this.native.isNative || this.stopped || !sessionBefore.isAuthenticated) {
      return false
    }
    if (!(await this.capabilityAvailable(BACKGROUND_TASKS_CAPABILITY))) {
      return false
    }

    let granted = await this.checkNotificationPermission()
    if (!granted) {
      granted = await this.requestNotificationPermission()
    }
    const sessionAfter = this.session.getSnapshot()
    if (
      !granted ||
      this.disposed ||
      revision !== this.permissionRevision ||
      lifecycle !== this.lifecycleRevision ||
      this.stopped ||
      !sessionAfter.isAuthenticated ||
      sessionAfter.username !== sessionBefore.username
    ) {
      return false
    }

    this.store.actions.setEnabled(true)
    await this.pollingSync
    return true
  }

  async start(): Promise<void> {
    const alreadyEnabled = this.store.source.getSnapshot().enabled
    if (!(await this.setPollingEnabled(true))) {
      throw new Error("Notification permission not granted or polling unavailable")
    }
    if (alreadyEnabled) {
      await this.sync({ checkNow: true })
    }
  }

  async stop(): Promise<void> {
    await this.setPollingEnabled(false)
    await this.pollingSync
  }

  checkNow(): Promise<void> {
    const task = this.resolveTask() ?? this.lastBoundTask
    if (!task) return Promise.resolve()
    return this.enqueueNative(async () => {
      if (this.disposed || !this.native.isNative) return
      await this.callBackgroundTasks("runNow", task)
    })
  }

  stopAll(): Promise<void> {
    const task = this.resolveTask() ?? this.lastBoundTask
    this.stopped = true
    this.lifecycleRevision += 1
    this.pollingRevision += 1
    this.lastPollingHash = ""
    this.pendingTokenRefresh = false
    this.pendingCheck = false

    return this.enqueueNative(async () => {
      if (!this.native.isNative) return
      await Promise.allSettled([this.stopPollingNative(task), this.callNotifications("cancelAll")])
    })
  }

  dispose(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    for (const unsubscribe of this.unsubscribers.splice(0)) {
      unsubscribe()
    }
    const channelCleanup = this.notifyAllChannelsDisabled()
    const stopping = this.stopAll()
    this.disposed = true
    return Promise.allSettled([channelCleanup, stopping]).then(() => undefined)
  }

  private attachSubscriptions(): void {
    this.unsubscribers.push(
      this.store.source.subscribe(() => {
        const currentEnabled = this.store.source.getSnapshot().enabled
        const enabledJustTurnedOn = currentEnabled && !this.previousStoreEnabled
        this.previousStoreEnabled = currentEnabled
        this.reconcileChannels()
        void this.sync({ checkNow: enabledJustTurnedOn })
      }),
      this.store.hydrated.subscribe(() => {
        this.reconcileChannels()
        void this.sync()
      }),
      this.notifications.state.subscribe(() => {
        this.reconcileChannels()
        void this.sync()
      }),
      this.provider.state.subscribe(() => {
        this.reconcileChannels()
        void this.sync()
      }),
      this.session.state.subscribe(() => {
        const current = this.session.getSnapshot()
        const prev = this.previousSessionSnapshot
        const loggedOutOrSwitchedUser =
          (prev.isAuthenticated && !current.isAuthenticated) || current.username !== prev.username
        const reloggedIn = current.isAuthenticated && prev.sessionExpired && !current.sessionExpired

        this.previousSessionSnapshot = {
          isAuthenticated: current.isAuthenticated,
          username: current.username,
          credential: current.credential,
          sessionExpired: current.sessionExpired,
          hasHydrated: current.hasHydrated,
        }

        if (loggedOutOrSwitchedUser) {
          this.notifyAllChannelsDisabled()
          void this.widgets.clear()
          void this.stopAll()
        }
        if (
          current.isAuthenticated &&
          (!prev.isAuthenticated || current.username !== prev.username)
        ) {
          this.stopped = false
        }

        this.reconcileChannels()
        if (
          current.isAuthenticated !== prev.isAuthenticated ||
          current.username !== prev.username ||
          current.credential !== prev.credential ||
          current.sessionExpired !== prev.sessionExpired ||
          current.hasHydrated !== prev.hasHydrated
        ) {
          void this.sync({
            checkNow: reloggedIn,
            refreshToken: reloggedIn,
          })
        }
      })
    )
  }

  private reconcileChannels(): void {
    const activeProvider = this.provider.getSnapshot().provider
    const currentProviderId = activeProvider?.id ?? null
    const disabledMap = this.store.source.getSnapshot().disabledChannels
    const plan = evaluateNotificationChannels(
      this.notifications.getSnapshot(),
      activeProvider,
      disabledMap
    )

    const nextActive = new Map<string, AcademicNotificationChannel>()
    for (const entry of plan.channels) {
      if (entry.active) {
        nextActive.set(entry.channel.id, entry.channel)
      }
    }

    const providerChanged =
      this.previousProviderId !== null && currentProviderId !== this.previousProviderId
    const previousActive = this.previousActiveChannels

    if (providerChanged) {
      if (this.previousBoundTaskNeedsStop(currentProviderId)) {
        const previousTask = this.lastBoundTask
        void this.enqueueNative(async () => {
          await this.stopPollingNative(previousTask)
        })
      }
      for (const prevChannel of previousActive.values()) {
        void this.invokeChannelHook(prevChannel, "onDisable")
      }
      void this.widgets.clear()
    } else {
      for (const [channelId, prevChannel] of previousActive.entries()) {
        if (!nextActive.has(channelId)) {
          void this.invokeChannelHook(prevChannel, "onDisable")
        }
      }
    }

    for (const [channelId, channel] of nextActive.entries()) {
      if (providerChanged || !previousActive.has(channelId)) {
        void this.invokeChannelHook(channel, "onEnable")
      }
    }

    this.previousProviderId = currentProviderId
    this.previousActiveChannels = nextActive
  }

  private previousBoundTaskNeedsStop(nextProviderId: string | null): boolean {
    return Boolean(this.lastBoundTask && this.previousProviderId !== nextProviderId)
  }

  private notifyAllChannelsDisabled(): Promise<void> {
    const tasks: Promise<void>[] = []
    for (const channel of this.previousActiveChannels.values()) {
      tasks.push(this.invokeChannelHook(channel, "onDisable"))
    }
    this.previousActiveChannels.clear()
    return Promise.allSettled(tasks).then(() => undefined)
  }

  private invokeChannelHook(
    channel: AcademicNotificationChannel,
    hook: "onDisable" | "onEnable"
  ): Promise<void> {
    const callback = channel[hook]
    if (typeof callback !== "function") return Promise.resolve()
    try {
      return Promise.resolve(callback()).then(
        () => undefined,
        () => undefined
      )
    } catch {
      // A single channel's lifecycle hook must never interrupt reconciliation.
      return Promise.resolve()
    }
  }

  private enqueueNative(operation: () => Promise<void>): Promise<void> {
    const next = this.nativeQueue.then(operation)
    this.nativeQueue = next.catch(() => {})
    return next
  }

  private async capabilityAvailable(capabilityId: string): Promise<boolean> {
    if (!this.native.isNative) return false
    await this.ensureCapabilitiesLoaded().catch(() => {})
    return this.native.capabilities.has(capabilityId)
  }

  private async callBackgroundTasks<T = Record<string, unknown>>(
    method: string,
    payload: Record<string, unknown> = {}
  ): Promise<T | undefined> {
    if (!(await this.capabilityAvailable(BACKGROUND_TASKS_CAPABILITY))) return undefined
    return this.native.capabilities.invoke<T>(BACKGROUND_TASKS_CAPABILITY, method, payload)
  }

  private async callNotifications<T = Record<string, unknown>>(
    method: string,
    payload: Record<string, unknown> = {}
  ): Promise<T | undefined> {
    if (!(await this.capabilityAvailable(NOTIFICATIONS_CORE_CAPABILITY))) return undefined
    return this.native.capabilities.invoke<T>(NOTIFICATIONS_CORE_CAPABILITY, method, payload)
  }

  private async stopPollingNative(task: BackgroundTaskRef | undefined): Promise<void> {
    if (!task) return
    await this.callBackgroundTasks("unregister", task)
  }
}
