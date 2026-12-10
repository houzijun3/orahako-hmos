import { PluginRuntime } from "@orahako/kernel"
import {
  definePlugin,
  INITIAL_MEDIA_PLAYBACK_SNAPSHOT,
  NATIVE_MEDIA_PLAYBACK_ACTION_EVENT,
  NATIVE_MEDIA_PLAYBACK_CAPABILITY,
  NATIVE_MEDIA_PLAYBACK_CAPABILITY_ID,
  NATIVE_MEDIA_PLAYBACK_STATE_EVENT,
  PLUGIN_API_VERSION,
  type MediaPlaybackActionEvent,
  type NativeCapabilityDescriptor,
  type PluginMediaPlaybackService,
  type PluginNativeCapabilityService,
  type PluginNativeService,
} from "@orahako/sdk"
import { describe, expect, it, vi } from "vitest"
import { createMediaPlaybackService, mediaPlaybackRuntimePlugin } from "../src/media-playback"

function createNativeMock(
  options: { isNative?: boolean; capability?: boolean; failOnSubscribeCall?: number } = {}
) {
  const isNative = options.isNative ?? true
  const capability = options.capability ?? true
  const descriptors: NativeCapabilityDescriptor[] = capability
    ? [
        {
          id: "native.media-playback",
          version: 1,
          methods: [
            "getState",
            "pause",
            "play",
            "seekTo",
            "setLoop",
            "setMetadata",
            "setPlaybackRate",
            "setTrack",
            "setVolume",
            "stop",
          ],
        },
      ]
    : []

  const release = vi.fn(async () => {})
  const acquire = vi.fn(async () => release)
  let currentTrackId: string | undefined

  const invoke = vi.fn(async (_ref: string, method: string, payload?: Record<string, unknown>) => {
    if (method === "setTrack") {
      currentTrackId = payload?.trackId as string | undefined
      return {
        status: payload?.playing === false ? "paused" : "buffering",
        positionMs: payload?.positionMs ?? 0,
        durationMs: payload?.durationMs ?? 120_000,
        playbackRate: payload?.playbackRate ?? 1,
        volume: payload?.volume ?? 1,
        muted: payload?.muted ?? false,
        loop: payload?.loop ?? false,
        updatedAtMs: 1000,
        trackId: currentTrackId,
      }
    }
    if (method === "setMetadata") {
      if (payload && "trackId" in payload) {
        currentTrackId = (payload.trackId as string | null) ?? undefined
      }
      return {
        status: "playing",
        positionMs: 1000,
        durationMs: payload?.durationMs ?? 180_000,
        playbackRate: 1,
        volume: 1,
        muted: false,
        loop: false,
        updatedAtMs: 1200,
        trackId: currentTrackId,
      }
    }
    if (method === "pause") {
      return {
        status: "paused",
        positionMs: 5_000,
        durationMs: 120_000,
        playbackRate: 1,
        volume: 1,
        muted: false,
        loop: false,
        updatedAtMs: 2000,
        trackId: currentTrackId,
      }
    }
    if (method === "setLoop") {
      return {
        status: "playing",
        positionMs: 5_000,
        durationMs: 120_000,
        playbackRate: 1,
        volume: 1,
        muted: false,
        loop: payload?.loop === true,
        updatedAtMs: 2100,
        trackId: currentTrackId,
      }
    }
    if (method === "stop") {
      currentTrackId = undefined
      return INITIAL_MEDIA_PLAYBACK_SNAPSHOT
    }
    return INITIAL_MEDIA_PLAYBACK_SNAPSHOT
  })

  const listeners = new Map<string, (payload: Record<string, unknown>) => void>()
  const removeHandles: Array<ReturnType<typeof vi.fn>> = []
  let subscribeCalls = 0
  const subscribeEvent = vi.fn(
    async (capId: string, event: string, listener: (payload: never) => void) => {
      subscribeCalls += 1
      if (options.failOnSubscribeCall === subscribeCalls) {
        throw new Error("subscribe failed")
      }
      expect(capId).toBe(NATIVE_MEDIA_PLAYBACK_CAPABILITY_ID)
      listeners.set(event, (payload) => listener(payload as never))
      const remove = vi.fn(async () => {})
      removeHandles.push(remove)
      return { remove }
    }
  )

  const capabilities: PluginNativeCapabilityService = {
    list: () => descriptors,
    has: (ref) => capability && ref === NATIVE_MEDIA_PLAYBACK_CAPABILITY,
    acquire,
    invoke: invoke as PluginNativeCapabilityService["invoke"],
  }
  const native: PluginNativeService = {
    isNative,
    capabilities,
    saveImage: vi.fn(),
    requestNotificationPermission: vi.fn(),
    requestExactAlarmPermission: vi.fn(),
    requestBatteryOptimizationExemption: vi.fn(),
  }

  return {
    native,
    acquire,
    release,
    invoke,
    subscribeEvent,
    removeHandles,
    emitAction: (payload: Record<string, unknown>) =>
      listeners.get(NATIVE_MEDIA_PLAYBACK_ACTION_EVENT)?.(payload),
    emitState: (payload: Record<string, unknown>) =>
      listeners.get(NATIVE_MEDIA_PLAYBACK_STATE_EVENT)?.(payload),
  }
}

describe("media playback runtime service", () => {
  it("acquires a single native lease on setTrack, forwards actions/states, and releases on stop", async () => {
    const mock = createNativeMock()
    const service = createMediaPlaybackService(mock.native, {
      subscribeEvent: mock.subscribeEvent,
    })
    const session = service.createSession({ id: "music" })
    const receivedActions: MediaPlaybackActionEvent[] = []
    const unsub = session.onAction((event) => receivedActions.push(event))

    try {
      expect(service.isAvailable()).toBe(true)
      expect(session.isActive()).toBe(false)

      // Calling play() or setMetadata() before setTrack must not acquire a lease.
      await session.play()
      await session.setMetadata({ title: "Ignored" })
      expect(mock.acquire).not.toHaveBeenCalled()

      const first = await session.setTrack({
        trackId: "track-1",
        url: "https://example.test/song.mp3",
        title: "Song",
        artist: "Artist",
        playing: true,
        loop: true,
        extras: { lyricInfo: '{"lrc":"[00:00.00]Hello"}' },
      })
      expect(first?.status).toBe("buffering")
      expect(first?.loop).toBe(true)
      expect(session.isActive()).toBe(true)
      expect(mock.acquire).toHaveBeenCalledTimes(1)
      expect(mock.subscribeEvent).toHaveBeenCalledTimes(2)

      mock.emitState({
        status: "playing",
        positionMs: 1200,
        durationMs: 180_000,
        bufferedPositionMs: 60_000,
        playbackRate: 1,
        volume: 1,
        muted: false,
        loop: true,
        updatedAtMs: 2000,
        trackId: "track-1",
      })
      expect(session.state.getSnapshot().status).toBe("playing")
      expect(service.state.getSnapshot().bufferedPositionMs).toBe(60_000)

      mock.emitAction({ action: "next", trackId: "track-1" })
      expect(receivedActions).toEqual([{ action: "next", trackId: "track-1" }])

      await session.setLoop(false)
      expect(session.state.getSnapshot().loop).toBe(false)

      await session.pause()
      expect(session.state.getSnapshot().status).toBe("paused")
      expect(mock.release).toHaveBeenCalledTimes(0)

      await session.stop()
      expect(session.isActive()).toBe(false)
      expect(session.state.getSnapshot()).toEqual(INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
      expect(service.state.getSnapshot()).toEqual(INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
      expect(mock.release).toHaveBeenCalledTimes(1)
      expect(mock.removeHandles).toHaveLength(2)
      for (const remove of mock.removeHandles) {
        expect(remove).toHaveBeenCalledTimes(1)
      }
    } finally {
      unsub()
      await service.dispose()
    }
  })

  it("isolates multiple sessions, notifies onInterrupted, and ignores displaced session calls", async () => {
    const mock = createNativeMock()
    const service = createMediaPlaybackService(mock.native, {
      subscribeEvent: mock.subscribeEvent,
    })
    const sessionA = service.createSession({ id: "plugin-a" })
    const sessionB = service.createSession({ id: "plugin-b" })
    const actionsA: MediaPlaybackActionEvent[] = []
    const actionsB: MediaPlaybackActionEvent[] = []
    const interruptedA = vi.fn()

    sessionA.onAction((event) => actionsA.push(event))
    sessionB.onAction((event) => actionsB.push(event))
    sessionA.onInterrupted(interruptedA)

    try {
      await sessionA.setTrack({
        trackId: "a-track",
        url: "https://example.test/a.mp3",
        title: "Track A",
      })
      expect(sessionA.isActive()).toBe(true)

      await sessionB.setTrack({
        trackId: "b-track",
        url: "https://example.test/b.mp3",
        title: "Track B",
      })
      expect(interruptedA).toHaveBeenCalledTimes(1)
      expect(sessionA.isActive()).toBe(false)
      expect(sessionA.state.getSnapshot()).toEqual(INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
      expect(sessionB.isActive()).toBe(true)

      mock.emitAction({ action: "pause", trackId: "b-track" })
      expect(actionsA).toEqual([])
      expect(actionsB).toEqual([{ action: "pause", trackId: "b-track" }])

      // Late calls or disposal from displaced Session A must not disturb Session B.
      const callsBefore = mock.invoke.mock.calls.length
      await sessionA.setMetadata({ title: "Stale" })
      await sessionA.pause()
      await sessionA.stop()
      await sessionA.dispose()
      expect(mock.invoke.mock.calls.length).toBe(callsBefore)
      expect(sessionB.isActive()).toBe(true)
    } finally {
      await service.dispose()
    }
  })

  it("rolls back acquired lease if event subscription fails mid-setup", async () => {
    const mock = createNativeMock({ failOnSubscribeCall: 2 })
    const service = createMediaPlaybackService(mock.native, {
      subscribeEvent: mock.subscribeEvent,
    })
    const session = service.createSession()

    try {
      await expect(
        session.setTrack({ url: "https://example.test/song.mp3", title: "Song" })
      ).rejects.toThrow("subscribe failed")
      expect(mock.acquire).toHaveBeenCalledTimes(1)
      expect(mock.release).toHaveBeenCalledTimes(1)
      expect(mock.removeHandles).toHaveLength(1)
      expect(mock.removeHandles[0]).toHaveBeenCalledTimes(1)
    } finally {
      await service.dispose()
    }
  })

  it("returns null on unsupported hosts without acquiring native capabilities", async () => {
    const web = createNativeMock({ isNative: false, capability: false })
    const service = createMediaPlaybackService(web.native)
    const session = service.createSession()
    try {
      expect(service.isAvailable()).toBe(false)
      await expect(
        session.setTrack({ url: "https://example.test/song.mp3", title: "Song" })
      ).resolves.toBeNull()
      expect(web.acquire).not.toHaveBeenCalled()
    } finally {
      await service.dispose()
    }
  })

  it("wires mediaPlaybackRuntimePlugin through PluginRuntime", async () => {
    const mock = createNativeMock({ isNative: false, capability: false })
    const runtime = new PluginRuntime()
    let injected: PluginMediaPlaybackService | undefined

    const provider = definePlugin({
      manifest: {
        id: "test.native",
        name: "Test Native",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "runtime",
        entry: "index.js",
        provides: ["native"],
      },
      apply(ctx) {
        ctx.set("native", mock.native)
      },
    })

    const consumer = definePlugin({
      manifest: {
        id: "test.player",
        name: "Test Player",
        version: "1.0.0",
        apiVersion: PLUGIN_API_VERSION,
        kind: "feature",
        entry: "index.js",
        inject: ["mediaPlayback"],
      },
      inject: ["mediaPlayback"] as const,
      apply(ctx) {
        injected = ctx.mediaPlayback
      },
    })

    try {
      runtime.register(provider, "builtin")
      runtime.register(mediaPlaybackRuntimePlugin, "builtin")
      runtime.register(consumer, "builtin")
      await runtime.startAndWait(provider.manifest.id)
      await runtime.startAndWait(mediaPlaybackRuntimePlugin.manifest.id)
      await runtime.startAndWait(consumer.manifest.id)

      expect(injected).toBeDefined()
      expect(injected?.isAvailable()).toBe(false)
      expect(injected?.state.getSnapshot()).toEqual(INITIAL_MEDIA_PLAYBACK_SNAPSHOT)
    } finally {
      runtime.dispose()
    }
  })
})
