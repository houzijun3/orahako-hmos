import { afterEach, expect, it, vi } from "vitest"
import type { HarmonyHost } from "@orahako/sdk"
import { createScopedStorage, formatPluginStorageKey } from "../src/index"
import { createSecureStorageAdapter } from "../src/adapters"

afterEach(() => vi.unstubAllGlobals())

it("keeps existing Harmony session keys on the secure bridge after the Android migration", async () => {
  const key = formatPluginStorageKey("orahako.session", "castgc")
  const existing = new Map([[key, "existing-session"]])
  const call = vi.fn(async (service: string, method: string, payload?: Record<string, unknown>) => {
    expect(service).toBe("secure")
    const storageKey = String(payload?.key)
    if (method === "getItem") return existing.get(storageKey) ?? null
    if (method === "setItem") existing.set(storageKey, String(payload?.value))
    else if (method === "removeItem") existing.delete(storageKey)
    else throw new Error(`Unexpected method: ${method}`)
  })
  const host: HarmonyHost = {
    protocolVersion: 1,
    ready: Promise.resolve(),
    call: call as HarmonyHost["call"],
    addListener: async () => ({ remove: async () => {} }),
  }
  vi.stubGlobal("__orahakoHarmony", host)
  const plaintext = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }
  const scoped = createScopedStorage("orahako.session", {
    secure: createSecureStorageAdapter({ webFallback: plaintext }),
  })
  expect(await scoped.secure.getItem("castgc")).toBe("existing-session")
  await scoped.secure.setItem("castgc", "renewed-session")
  expect(existing.get(key)).toBe("renewed-session")
  expect(await scoped.secure.getItem("missing")).toBeNull()
  await scoped.secure.removeItem("castgc")
  expect(await scoped.secure.getItem("castgc")).toBeNull()
  expect(call).toHaveBeenCalledWith("secure", "getItem", { key }, undefined)
  for (const operation of Object.values(plaintext)) expect(operation).not.toHaveBeenCalled()
})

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
