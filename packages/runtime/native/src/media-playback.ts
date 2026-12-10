import type { PluginListenerHandle } from "@capacitor/core"
import {
  createObservableSource,
  definePlugin,
  hasMediaPlaybackCapability,
  INITIAL_MEDIA_PLAYBACK_SNAPSHOT,
  NATIVE_MEDIA_PLAYBACK_ACTION_EVENT,
  NATIVE_MEDIA_PLAYBACK_CAPABILITY,
  NATIVE_MEDIA_PLAYBACK_CAPABILITY_ID,
  NATIVE_MEDIA_PLAYBACK_STATE_EVENT,
  normalizeMediaPlaybackAction,
  normalizeMediaPlaybackSnapshot,
  onNativeCapabilityEvent,
  PLUGIN_API_VERSION,
  type MediaPlaybackActionEvent,
  type MediaPlaybackMetadataPatch,
  type MediaPlaybackSession,
  type MediaPlaybackSessionOptions,
  type MediaPlaybackSnapshot,
  type MediaPlaybackTrackSpec,
  type PluginMediaPlaybackService,
  type PluginNativeService,
} from "@orahako/sdk"

export const MEDIA_PLAYBACK_RUNTIME_PLUGIN_ID = "orahako.runtime.media-playback"

export interface MediaPlaybackServiceOptions {
  readonly subscribeEvent?: typeof onNativeCapabilityEvent
}

export interface DisposableMediaPlaybackService extends PluginMediaPlaybackService {
  dispose(): Promise<void>
}

interface SessionRecord {
  readonly id: string
  readonly state: ReturnType<typeof createObservableSource<MediaPlaybackSnapshot>>
  readonly actionListeners: Set<(event: MediaPlaybackActionEvent) => void>
  readonly interruptedListeners: Set<() => void>
  disposed: boolean
}

/**
 * Host service wrapping Android `native.media-playback@1`.
 *
 * Isolates multiple audio plugins via lightweight session handles:
 * - Only one session owns the native `MediaPlayer`, `MediaSession`, and foreground
 *   service at a time.
 * - Calling `setTrack` claims ownership, notifies the displaced session via
 *   `onInterrupted`, and routes lock-screen/notification actions exclusively to the
 *   active owner.
 * - Lazily acquires a single native capability lease and releases it atomically on
 *   stop, system dismissal, or async plugin disposal.
 */
export function createMediaPlaybackService(
  native: PluginNativeService,
  options: MediaPlaybackServiceOptions = {}
): DisposableMediaPlaybackService {
  const subscribeEvent = options.subscribeEvent ?? onNativeCapabilityEvent
  const globalState = createObservableSource<MediaPlaybackSnapshot>(INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
  const sessions = new Set<SessionRecord>()

  let nextSessionSeq = 1
  let activeSession: SessionRecord | null = null
  let disposed = false
  let leaseRelease: (() => Promise<void>) | null = null
  let actionHandle: PluginListenerHandle | null = null
  let stateHandle: PluginListenerHandle | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const isServiceAvailable = () => !disposed && hasMediaPlaybackCapability(native)

  const setSnapshots = (owner: SessionRecord | null, next: MediaPlaybackSnapshot) => {
    globalState.set(next)
    if (owner && !owner.disposed) {
      owner.state.set(next)
    }
  }

  const publishRawSnapshot = (
    owner: SessionRecord | null,
    raw: Record<string, unknown> | null | undefined
  ): MediaPlaybackSnapshot | null => {
    const next = normalizeMediaPlaybackSnapshot(raw)
    if (!next) return null
    setSnapshots(owner, next)
    return next
  }

  const notifyInterrupted = (previous: SessionRecord) => {
    previous.state.set(INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
    if (previous.disposed) return
    for (const listener of [...previous.interruptedListeners]) {
      try {
        listener()
      } catch {
        // Isolate subscriber failures so ownership transfer always completes.
      }
    }
  }

  const releaseNativeLease = async (): Promise<void> => {
    const currentActionHandle = actionHandle
    actionHandle = null
    const currentStateHandle = stateHandle
    stateHandle = null
    const release = leaseRelease
    leaseRelease = null

    if (currentActionHandle) {
      await currentActionHandle.remove().catch(() => {})
    }
    if (currentStateHandle) {
      await currentStateHandle.remove().catch(() => {})
    }
    if (release) {
      await release().catch(() => {})
    }
  }

  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const task = queue.then(work, work)
    queue = task.catch(() => {})
    return task
  }

  const ensureNativeLease = async (): Promise<boolean> => {
    if (!isServiceAvailable()) return false
    try {
      if (!leaseRelease) {
        leaseRelease = await native.capabilities.acquire(NATIVE_MEDIA_PLAYBACK_CAPABILITY)
        if (disposed) {
          await releaseNativeLease()
          return false
        }
      }
      if (!actionHandle) {
        actionHandle = await subscribeEvent<Record<string, unknown>>(
          NATIVE_MEDIA_PLAYBACK_CAPABILITY_ID,
          NATIVE_MEDIA_PLAYBACK_ACTION_EVENT,
          (payload) => {
            if (disposed) return
            const event = normalizeMediaPlaybackAction(payload)
            if (!event) return
            const owner = activeSession
            if (owner && !owner.disposed) {
              for (const listener of [...owner.actionListeners]) {
                try {
                  listener(event)
                } catch {
                  // Isolate subscriber failures.
                }
              }
            }
            if (event.action === "stop") {
              void enqueue(async () => {
                if (globalState.getSnapshot().status === "idle" && activeSession === owner) {
                  activeSession = null
                  setSnapshots(owner, INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
                  await releaseNativeLease()
                }
              })
            }
          }
        )
        if (disposed) {
          await releaseNativeLease()
          return false
        }
      }
      if (!stateHandle) {
        stateHandle = await subscribeEvent<Record<string, unknown>>(
          NATIVE_MEDIA_PLAYBACK_CAPABILITY_ID,
          NATIVE_MEDIA_PLAYBACK_STATE_EVENT,
          (payload) => {
            if (disposed) return
            publishRawSnapshot(activeSession, payload)
          }
        )
        if (disposed) {
          await releaseNativeLease()
          return false
        }
      }
      return true
    } catch (error) {
      await releaseNativeLease()
      throw error
    }
  }

  const claimOwnership = (session: SessionRecord): boolean => {
    if (session.disposed) return false
    if (activeSession === session) return true
    const previous = activeSession
    activeSession = session
    if (previous) {
      notifyInterrupted(previous)
    }
    return true
  }

  const invokeOwned = (
    session: SessionRecord,
    method: string,
    payload: Record<string, unknown> | undefined,
    claim: boolean
  ): Promise<MediaPlaybackSnapshot | null> =>
    enqueue(async () => {
      if (session.disposed || !isServiceAvailable()) return null

      if (claim) {
        if (!claimOwnership(session)) {
          return session.state.getSnapshot()
        }
      } else if (activeSession !== session || !leaseRelease) {
        return session.state.getSnapshot()
      }

      if (!(await ensureNativeLease())) return null
      const raw = await native.capabilities.invoke<Record<string, unknown>>(
        NATIVE_MEDIA_PLAYBACK_CAPABILITY,
        method,
        payload
      )
      return publishRawSnapshot(activeSession === session ? session : activeSession, raw)
    })

  const stopOwnerInternal = (
    session: SessionRecord | null,
    forceOnDispose = false
  ): Promise<MediaPlaybackSnapshot | null> =>
    enqueue(async () => {
      if (disposed && !forceOnDispose) return null
      if (session !== null && activeSession !== session) {
        session.state.set(INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
        return INITIAL_MEDIA_PLAYBACK_SNAPSHOT
      }

      const owner = activeSession
      activeSession = null
      let snapshot: MediaPlaybackSnapshot | null = null
      if (hasMediaPlaybackCapability(native) && leaseRelease) {
        const raw = await native.capabilities
          .invoke<Record<string, unknown>>(NATIVE_MEDIA_PLAYBACK_CAPABILITY, "stop")
          .catch(() => null)
        snapshot = normalizeMediaPlaybackSnapshot(raw)
      }
      await releaseNativeLease()
      const finalSnapshot = snapshot ?? INITIAL_MEDIA_PLAYBACK_SNAPSHOT
      setSnapshots(owner, finalSnapshot)
      return finalSnapshot
    })

  const createSession = (
    sessionOptions: MediaPlaybackSessionOptions = {}
  ): MediaPlaybackSession => {
    const id = sessionOptions.id?.trim() || `media-session-${nextSessionSeq++}`
    const record: SessionRecord = {
      id,
      state: createObservableSource<MediaPlaybackSnapshot>(INITIAL_MEDIA_PLAYBACK_SNAPSHOT),
      actionListeners: new Set(),
      interruptedListeners: new Set(),
      disposed: false,
    }
    sessions.add(record)

    return {
      id,
      state: record.state,
      isActive: () => !disposed && !record.disposed && activeSession === record,
      setTrack(spec: MediaPlaybackTrackSpec) {
        return invokeOwned(record, "setTrack", { ...spec }, true)
      },
      setMetadata(patch: MediaPlaybackMetadataPatch) {
        return invokeOwned(record, "setMetadata", { ...patch }, false)
      },
      play(positionMs?: number) {
        return invokeOwned(
          record,
          "play",
          positionMs !== undefined ? { positionMs } : undefined,
          false
        )
      },
      pause() {
        return invokeOwned(record, "pause", undefined, false)
      },
      seekTo(positionMs: number) {
        return invokeOwned(record, "seekTo", { positionMs }, false)
      },
      setVolume(volumeOptions) {
        return invokeOwned(record, "setVolume", { ...volumeOptions }, false)
      },
      setPlaybackRate(playbackRate: number) {
        return invokeOwned(record, "setPlaybackRate", { playbackRate }, false)
      },
      setLoop(loop: boolean) {
        return invokeOwned(record, "setLoop", { loop }, false)
      },
      getState() {
        return invokeOwned(record, "getState", undefined, false)
      },
      stop() {
        if (record.disposed || !isServiceAvailable()) {
          return Promise.resolve(null)
        }
        return stopOwnerInternal(record)
      },
      onAction(listener) {
        if (disposed || record.disposed) return () => {}
        record.actionListeners.add(listener)
        return () => {
          record.actionListeners.delete(listener)
        }
      },
      onInterrupted(listener) {
        if (disposed || record.disposed) return () => {}
        record.interruptedListeners.add(listener)
        return () => {
          record.interruptedListeners.delete(listener)
        }
      },
      async dispose() {
        if (record.disposed) return
        record.disposed = true
        record.actionListeners.clear()
        record.interruptedListeners.clear()
        sessions.delete(record)
        await stopOwnerInternal(record, true)
      },
    }
  }

  return {
    state: globalState,
    isAvailable: isServiceAvailable,
    createSession,
    async dispose() {
      if (disposed) return
      disposed = true
      for (const session of [...sessions]) {
        session.disposed = true
        session.actionListeners.clear()
        session.interruptedListeners.clear()
        session.state.set(INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
      }
      sessions.clear()
      await stopOwnerInternal(null, true)
    },
  }
}

export const mediaPlaybackRuntimePlugin = definePlugin({
  manifest: {
    id: MEDIA_PLAYBACK_RUNTIME_PLUGIN_ID,
    name: "Native media playback",
    version: "1.0.0",
    apiVersion: PLUGIN_API_VERSION,
    kind: "runtime",
    entry: "index.js",
    inject: ["native"],
    provides: ["mediaPlayback"],
    description:
      "Native background audio playback, foreground keep-alive, and MediaSession controls backed by native.media-playback@1",
  },
  inject: ["native"] as const,
  apply(ctx) {
    const service = createMediaPlaybackService(ctx.native)
    ctx.effect(() => () => service.dispose())
    ctx.set("mediaPlayback", service)
  },
})
