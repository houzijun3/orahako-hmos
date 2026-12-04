import { afterEach, expect, it, vi } from "vitest"
import type { HarmonyHost } from "@orahako/sdk"
import { createSecureStorageAdapter } from "../src/adapters"

afterEach(() => vi.unstubAllGlobals())

it("never falls back to plaintext when Harmony secure storage fails", async () => {
  const call = vi.fn(async () => {
    throw new Error("HUKS unavailable")
  })
  const host: HarmonyHost = {
    protocolVersion: 1,
    ready: Promise.resolve(),
    call,
    addListener: async () => ({ remove: async () => {} }),
  }
  vi.stubGlobal("__orahakoHarmony", host)
  const plaintext = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }
  const adapter = createSecureStorageAdapter({ webFallback: plaintext })
  await expect(adapter.setItem("password", "secret")).rejects.toThrow("HUKS unavailable")
  await expect(adapter.getItem("password")).rejects.toThrow("HUKS unavailable")
  await expect(adapter.removeItem("password")).rejects.toThrow("HUKS unavailable")
  expect(plaintext.setItem).not.toHaveBeenCalled()
  expect(plaintext.getItem).not.toHaveBeenCalled()
  expect(plaintext.removeItem).not.toHaveBeenCalled()
})
