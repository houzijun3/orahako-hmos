import {
  estimateMediaPlaybackPosition,
  hasMediaPlaybackCapability,
  INITIAL_MEDIA_PLAYBACK_SNAPSHOT,
  NATIVE_MEDIA_PLAYBACK_CAPABILITY,
  normalizeMediaPlaybackAction,
  normalizeMediaPlaybackSnapshot,
  type PluginNativeService,
} from "../src"
import { describe, expect, it, vi } from "vitest"

function makeNative(options: { isNative: boolean; hasCapability: boolean }): PluginNativeService {
  return {
    isNative: options.isNative,
    capabilities: {
      list: () => [],
      has: (id) => options.hasCapability && id === NATIVE_MEDIA_PLAYBACK_CAPABILITY,
      acquire: vi.fn(),
      invoke: vi.fn(),
    },
    saveImage: vi.fn(),
    requestNotificationPermission: vi.fn(),
    requestExactAlarmPermission: vi.fn(),
    requestBatteryOptimizationExemption: vi.fn(),
  }
}

describe("sdk media-playback helpers", () => {
  it("checks capability availability only on native hosts with native.media-playback@1", () => {
    expect(hasMediaPlaybackCapability(makeNative({ isNative: true, hasCapability: true }))).toBe(
      true
    )
    expect(hasMediaPlaybackCapability(makeNative({ isNative: false, hasCapability: true }))).toBe(
      false
    )
    expect(hasMediaPlaybackCapability(makeNative({ isNative: true, hasCapability: false }))).toBe(
      false
    )
  })

  it("normalizes snapshots and clamps volume/rate while rejecting invalid payloads", () => {
    expect(
      normalizeMediaPlaybackSnapshot({
        status: "playing",
        positionMs: 1234,
        durationMs: 50000,
        bufferedPositionMs: 25000,
        playbackRate: 0.1,
        volume: 1.5,
        muted: false,
        loop: true,
        updatedAtMs: 1_700_000_000_000,
        trackId: "track-1",
      })
    ).toEqual({
      status: "playing",
      positionMs: 1234,
      durationMs: 50000,
      bufferedPositionMs: 25000,
      playbackRate: 0.25,
      volume: 1,
      muted: false,
      loop: true,
      updatedAtMs: 1_700_000_000_000,
      trackId: "track-1",
    })

    expect(normalizeMediaPlaybackSnapshot({ status: "idle", positionMs: -10 })).toEqual(
      INITIAL_MEDIA_PLAYBACK_SNAPSHOT
    )
    expect(normalizeMediaPlaybackSnapshot({ status: "bogus" })).toBeNull()
    expect(normalizeMediaPlaybackSnapshot(null)).toBeNull()
  })

  it("normalizes action events and preserves seek positionMs and trackId", () => {
    expect(normalizeMediaPlaybackAction({ action: "next", trackId: "track-1" })).toEqual({
      action: "next",
      trackId: "track-1",
    })
    expect(
      normalizeMediaPlaybackAction({ action: "seek", positionMs: 42000, trackId: "track-1" })
    ).toEqual({
      action: "seek",
      positionMs: 42000,
      trackId: "track-1",
    })
    expect(normalizeMediaPlaybackAction({ action: "seek", positionMs: -1 })).toEqual({
      action: "seek",
    })
    expect(normalizeMediaPlaybackAction({ action: "invalid" })).toBeNull()
  })

  it("estimates playback position from sampled snapshots without polling", () => {
    const playing = {
      ...INITIAL_MEDIA_PLAYBACK_SNAPSHOT,
      status: "playing" as const,
      positionMs: 10_000,
      durationMs: 60_000,
      playbackRate: 1.5,
      updatedAtMs: 1000,
    }
    expect(estimateMediaPlaybackPosition(playing, 3000)).toBe(13_000)
    expect(estimateMediaPlaybackPosition(playing, 100_000)).toBe(60_000)

    const paused = { ...playing, status: "paused" as const }
    expect(estimateMediaPlaybackPosition(paused, 5000)).toBe(10_000)
  })
})
