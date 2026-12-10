import type { PluginNativeService } from "./native"
import type { ObservableSource } from "./observable"

export const NATIVE_MEDIA_PLAYBACK_CAPABILITY = "native.media-playback@1"
export const NATIVE_MEDIA_PLAYBACK_CAPABILITY_ID = "native.media-playback"
export const NATIVE_MEDIA_PLAYBACK_ACTION_EVENT = "action"
export const NATIVE_MEDIA_PLAYBACK_STATE_EVENT = "state"

export type MediaPlaybackStatus = "idle" | "buffering" | "playing" | "paused" | "ended" | "error"

export type MediaPlaybackAction = "play" | "pause" | "next" | "previous" | "seek" | "stop"

export interface MediaPlaybackControls {
  readonly canNext?: boolean
  readonly canPrevious?: boolean
  readonly canSeek?: boolean
}

export interface MediaPlaybackMetadata {
  readonly trackId?: string
  readonly title?: string
  readonly artist?: string
  readonly album?: string
  readonly artworkUrl?: string | null
  readonly artworkHeaders?: Readonly<Record<string, string>>
  readonly durationMs?: number
  readonly deepLink?: string | null
  /**
   * Optional string extras forwarded to Android `MediaMetadata.Builder.putString`
   * (for example OEM lock-screen lyric payloads). Pass `null` to remove a key.
   */
  readonly extras?: Readonly<Record<string, string | null>>
}

/** Track specification for native `MediaPlayer`-managed background audio playback. */
export interface MediaPlaybackTrackSpec extends MediaPlaybackMetadata, MediaPlaybackControls {
  readonly url: string
  readonly headers?: Readonly<Record<string, string>>
  readonly positionMs?: number
  readonly playing?: boolean
  readonly loop?: boolean
  readonly playbackRate?: number
  readonly volume?: number
  readonly muted?: boolean
}

/** Incremental metadata & control-button update for the active track. */
export interface MediaPlaybackMetadataPatch extends MediaPlaybackControls {
  readonly trackId?: string | null
  readonly title?: string
  readonly artist?: string
  readonly album?: string
  readonly artworkUrl?: string | null
  readonly artworkHeaders?: Readonly<Record<string, string>> | null
  readonly durationMs?: number
  readonly deepLink?: string | null
  readonly extras?: Readonly<Record<string, string | null>>
}

export interface MediaPlaybackSnapshot {
  readonly status: MediaPlaybackStatus
  /** Non-negative position in milliseconds sampled at `updatedAtMs`. */
  readonly positionMs: number
  readonly durationMs: number
  readonly bufferedPositionMs?: number
  readonly playbackRate: number
  readonly volume: number
  readonly muted: boolean
  readonly loop: boolean
  /** Epoch milliseconds when this snapshot was sampled; use for smooth UI interpolation. */
  readonly updatedAtMs: number
  readonly trackId?: string
  readonly errorMessage?: string
}

export interface MediaPlaybackActionEvent {
  readonly action: MediaPlaybackAction
  readonly positionMs?: number
  readonly trackId?: string
}

export interface MediaPlaybackSessionOptions {
  /** Optional human-readable identifier for diagnostics. */
  readonly id?: string
}

export const INITIAL_MEDIA_PLAYBACK_SNAPSHOT: MediaPlaybackSnapshot = {
  status: "idle",
  positionMs: 0,
  durationMs: 0,
  playbackRate: 1,
  volume: 1,
  muted: false,
  loop: false,
  updatedAtMs: 0,
}

/**
 * Plugin-scoped media playback session handle.
 *
 * Only one session owns the host's native `MediaPlayer`, `MediaSession`, and
 * foreground service at a time. When another session calls `setTrack`, the
 * previous session receives `onInterrupted` and stops receiving lock-screen or
 * notification `onAction` events.
 */
export interface MediaPlaybackSession {
  readonly id: string
  /** Reactive snapshot scoped to this session (`idle` when not the active owner). */
  readonly state: ObservableSource<MediaPlaybackSnapshot>
  isActive(): boolean
  /** Claims playback ownership and loads/plays an HTTP(S) audio track natively. */
  setTrack(spec: MediaPlaybackTrackSpec): Promise<MediaPlaybackSnapshot | null>
  /** Updates metadata, artwork, controls, or OEM extras while this session is active. */
  setMetadata(patch: MediaPlaybackMetadataPatch): Promise<MediaPlaybackSnapshot | null>
  play(positionMs?: number): Promise<MediaPlaybackSnapshot | null>
  pause(): Promise<MediaPlaybackSnapshot | null>
  seekTo(positionMs: number): Promise<MediaPlaybackSnapshot | null>
  setVolume(options: {
    readonly volume?: number
    readonly muted?: boolean
  }): Promise<MediaPlaybackSnapshot | null>
  setPlaybackRate(playbackRate: number): Promise<MediaPlaybackSnapshot | null>
  setLoop(loop: boolean): Promise<MediaPlaybackSnapshot | null>
  getState(): Promise<MediaPlaybackSnapshot | null>
  stop(): Promise<MediaPlaybackSnapshot | null>
  /** Subscribes to system MediaSession / notification / Bluetooth actions while active. */
  onAction(listener: (event: MediaPlaybackActionEvent) => void): () => void
  /** Called when another session takes ownership of the host media playback service. */
  onInterrupted(listener: () => void): () => void
  /** Releases this session; stops native playback if this session is currently active. */
  dispose(): Promise<void>
}

/** Shared host service wrapping Android `native.media-playback@1`. */
export interface PluginMediaPlaybackService {
  /** Global read-only snapshot of whichever session is currently active. */
  readonly state: ObservableSource<MediaPlaybackSnapshot>
  isAvailable(): boolean
  createSession(options?: MediaPlaybackSessionOptions): MediaPlaybackSession
}

const VALID_STATUSES: ReadonlySet<MediaPlaybackStatus> = new Set([
  "idle",
  "buffering",
  "playing",
  "paused",
  "ended",
  "error",
])

const VALID_ACTIONS: ReadonlySet<MediaPlaybackAction> = new Set([
  "play",
  "pause",
  "next",
  "previous",
  "seek",
  "stop",
])

interface RawSnapshotPayload {
  readonly status?: unknown
  readonly positionMs?: unknown
  readonly durationMs?: unknown
  readonly bufferedPositionMs?: unknown
  readonly playbackRate?: unknown
  readonly volume?: unknown
  readonly muted?: unknown
  readonly loop?: unknown
  readonly updatedAtMs?: unknown
  readonly trackId?: unknown
  readonly errorMessage?: unknown
}

interface RawActionPayload {
  readonly action?: unknown
  readonly positionMs?: unknown
  readonly trackId?: unknown
}

function nonNegativeNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function isMediaPlaybackStatus(value: unknown): value is MediaPlaybackStatus {
  return typeof value === "string" && VALID_STATUSES.has(value as MediaPlaybackStatus)
}

function isMediaPlaybackAction(value: unknown): value is MediaPlaybackAction {
  return typeof value === "string" && VALID_ACTIONS.has(value as MediaPlaybackAction)
}

/** Normalizes a raw native playback snapshot payload, returning `null` if invalid. */
export function normalizeMediaPlaybackSnapshot(
  raw: RawSnapshotPayload | null | undefined
): MediaPlaybackSnapshot | null {
  if (!raw || !isMediaPlaybackStatus(raw.status)) return null
  const bufferedPositionMs =
    typeof raw.bufferedPositionMs === "number" &&
    Number.isFinite(raw.bufferedPositionMs) &&
    raw.bufferedPositionMs >= 0
      ? raw.bufferedPositionMs
      : undefined
  return {
    status: raw.status,
    positionMs: nonNegativeNumber(raw.positionMs, 0),
    durationMs: nonNegativeNumber(raw.durationMs, 0),
    ...(bufferedPositionMs !== undefined ? { bufferedPositionMs } : {}),
    playbackRate: Math.min(4, Math.max(0.25, finiteNumber(raw.playbackRate, 1))),
    volume: Math.min(1, Math.max(0, finiteNumber(raw.volume, 1))),
    muted: raw.muted === true,
    loop: raw.loop === true,
    updatedAtMs: nonNegativeNumber(raw.updatedAtMs, 0),
    ...(typeof raw.trackId === "string" && raw.trackId ? { trackId: raw.trackId } : {}),
    ...(typeof raw.errorMessage === "string" && raw.errorMessage
      ? { errorMessage: raw.errorMessage }
      : {}),
  }
}

/** Normalizes a raw native playback action event payload, returning `null` if invalid. */
export function normalizeMediaPlaybackAction(
  raw: RawActionPayload | null | undefined
): MediaPlaybackActionEvent | null {
  if (!raw || !isMediaPlaybackAction(raw.action)) return null
  const positionMs =
    typeof raw.positionMs === "number" && Number.isFinite(raw.positionMs) && raw.positionMs >= 0
      ? raw.positionMs
      : undefined
  const trackId = typeof raw.trackId === "string" && raw.trackId ? raw.trackId : undefined
  return {
    action: raw.action,
    ...(positionMs !== undefined ? { positionMs } : {}),
    ...(trackId !== undefined ? { trackId } : {}),
  }
}

/**
 * Estimates the current playback position in milliseconds from a sampled snapshot.
 *
 * Useful for driving smooth progress bars without polling `getState()`.
 */
export function estimateMediaPlaybackPosition(
  snapshot: MediaPlaybackSnapshot,
  nowMs: number = Date.now()
): number {
  if (snapshot.status !== "playing" || snapshot.updatedAtMs <= 0) {
    return snapshot.positionMs
  }
  const elapsedMs = Math.max(0, nowMs - snapshot.updatedAtMs) * snapshot.playbackRate
  const estimated = snapshot.positionMs + elapsedMs
  return snapshot.durationMs > 0 ? Math.min(snapshot.durationMs, estimated) : estimated
}

/** Returns whether the current Android host exposes `native.media-playback@1`. */
export function hasMediaPlaybackCapability(native: PluginNativeService): boolean {
  return native.isNative && native.capabilities.has(NATIVE_MEDIA_PLAYBACK_CAPABILITY)
}
