import { describe, expect, it } from "vitest"
import {
  collectRuntimeDiagnostics,
  DiagnosticsController,
  type RuntimeDiagnosticsSnapshot,
} from "../src/diagnostics"
import type { HarmonyEnvironmentInfo } from "@orahako/sdk"

const native: HarmonyEnvironmentInfo = {
  collectedAt: "2026-12-04T12:00:00.000Z",
  sections: [
    {
      id: "system",
      fields: [
        {
          key: "sdkMinorApiVersion",
          source: "deviceInfo.sdkMinorApiVersion",
          value: 0,
          status: "ok",
        },
        {
          key: "kernelVersion",
          source: "deviceInfo.kernelVersion",
          value: null,
          status: "unsupported",
        },
      ],
    },
    {
      id: "app",
      fields: [{ key: "appDebug", source: "applicationInfo.debug", value: false, status: "ok" }],
    },
  ],
}
const options = {
  platform: "harmony" as const,
  appVersion: "0.15.0-canary.11",
  appBuild: "test-build",
  route: "/?route=debug",
  capabilities: [],
  readNative: async () => native,
}
const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
describe("environment diagnostics", () => {
  it("merges typed native and Web information without dropping zero, false or per-field statuses", async () => {
    const result = await collectRuntimeDiagnostics(options, new AbortController().signal)
    expect(result.platform).toBe("harmony")
    expect(result.nativeCollectedAt).toBe(native.collectedAt)
    const fields = result.sections.flatMap((section) => section.fields)
    expect(fields.find((field) => field.key === "sdkMinorApiVersion")?.value).toBe(0)
    expect(fields.find((field) => field.key === "appDebug")?.value).toBe(false)
    expect(fields.find((field) => field.key === "kernelVersion")?.status).toBe("unsupported")
    expect(fields.find((field) => field.key === "webBuild")?.value).toBe("test-build")
    expect(fields.find((field) => field.key === "promiseWithResolvers")?.source).toContain(
      "current API presence"
    )
  })
  it("keeps Web diagnostics when the Harmony bridge fails and does not call it on other platforms", async () => {
    let calls = 0
    const readNative = async (): Promise<HarmonyEnvironmentInfo> => {
      calls++
      throw new Error("failed")
    }
    for (const platform of ["harmony", "android", "web"] as const) {
      const result = await collectRuntimeDiagnostics(
        { ...options, platform, readNative },
        new AbortController().signal
      )
      expect(result.sections[0]?.fields[0]?.status).toBe(
        platform === "harmony" ? "error" : "not-applicable"
      )
      expect(
        result.sections.find((section) => section.id === "web")?.fields.length
      ).toBeGreaterThan(10)
      expect(result.platform).toBe(platform)
    }
    expect(calls).toBe(1)
  })
  it("aborts previous refreshes and ignores late results after cancellation, reentry and disposal", async () => {
    const first = deferred<RuntimeDiagnosticsSnapshot>()
    const second = deferred<RuntimeDiagnosticsSnapshot>()
    const third = deferred<RuntimeDiagnosticsSnapshot>()
    const pending = [first, second, third]
    const signals: AbortSignal[] = []
    const controller = new DiagnosticsController((signal) => {
      signals.push(signal)
      return pending[signals.length - 1]!.promise
    })
    const base = await collectRuntimeDiagnostics(options, new AbortController().signal)
    const one = controller.refresh()
    const two = controller.refresh()
    expect(signals[0]?.aborted).toBe(true)
    second.resolve({ ...base, collectedAt: "new" })
    await two
    first.resolve({ ...base, collectedAt: "stale" })
    await one
    expect(controller.state.getSnapshot().data?.collectedAt).toBe("new")
    const three = controller.refresh()
    controller.cancel()
    expect(signals[2]?.aborted).toBe(true)
    third.resolve({ ...base, collectedAt: "cancelled" })
    await three
    expect(controller.state.getSnapshot().data?.collectedAt).toBe("new")
    controller.dispose()
    await controller.refresh()
    expect(controller.state.getSnapshot()).toEqual({ loading: false, data: null })
    expect(signals.length).toBe(3)
  })
})
