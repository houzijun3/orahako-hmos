import { createHash } from "node:crypto"
import { zipSync } from "fflate"
import { afterEach, expect, it, vi } from "vitest"
import type { HarmonyHost, PluginManifest } from "@orahako/sdk"
import { createMemoryPackageBackend, PluginHost, PluginPackageStore } from "@orahako/kernel"

const lifecycle = vi.hoisted(() => ({ started: vi.fn(), disposed: vi.fn() }))
vi.mock("../src/external-loader", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/external-loader")>()
  return {
    ...original,
    loadExternalPlugin: vi.fn(async (pkg: { manifest: PluginManifest }) => ({
      manifest: pkg.manifest,
      definition: {
        apply(ctx: { effect(callback: () => () => void): void }) {
          lifecycle.started()
          ctx.effect(() => lifecycle.disposed)
        },
      },
      styles: [],
      assets: new Map(),
      dispose: vi.fn(),
    })),
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function zip(extra: Partial<PluginManifest> = {}) {
  return zipSync({
    "manifest.json": new TextEncoder().encode(
      JSON.stringify({
        id: "test.harmony",
        name: "Harmony",
        version: "1.0.0",
        apiVersion: 1,
        kind: "feature",
        entry: "index.js",
        platforms: ["harmony"],
        ...extra,
      })
    ),
    "index.js": new TextEncoder().encode("export default { apply() {} }"),
  })
}

function fixture() {
  const call = vi.fn<HarmonyHost["call"]>()
  const bridge: HarmonyHost = {
    protocolVersion: 1,
    ready: Promise.resolve(),
    call: call as HarmonyHost["call"],
    addListener: async () => ({ remove: async () => {} }),
  }
  vi.stubGlobal("__orahakoHarmony", bridge)
  const packages = new PluginPackageStore({ backend: createMemoryPackageBackend() })
  const createHost = () =>
    new PluginHost(
      {
        appVersion: "0.15.0-canary.11",
        appBuild: "test-harmony",
        composition: { id: "test.host", version: 1, defaults: {}, plugins: [] },
        plugins: [],
      },
      { packages, platformModules: {} }
    )
  return { call, packages, createHost }
}

it("rejects legacy, Web-only and unavailable-native ZIPs before writing storage", async () => {
  const { packages, createHost } = fixture()
  const host = createHost()
  try {
    await expect(host.install(zip({ platforms: undefined }))).rejects.toThrow(/harmony/)
    await expect(host.install(zip({ platforms: ["web"] }))).rejects.toThrow(/harmony/)
    await expect(
      host.install(zip({ nativeCapabilities: ["notifications.core@1"] }))
    ).rejects.toThrow(/unavailable native/)
    expect(await packages.list()).toEqual([])
  } finally {
    await host.dispose()
  }
})

it("installs, updates, restarts and unloads a compatible local ZIP", async () => {
  const { createHost } = fixture()
  let host = createHost()
  await host.install(zip())
  expect(host.runtime.get("test.harmony")?.status).toBe("active")
  await host.install(zip({ version: "1.1.0" }))
  expect(host.runtime.get("test.harmony")?.manifest.version).toBe("1.1.0")
  await host.dispose()
  host = createHost()
  try {
    await host.bootstrap()
    expect(host.loadErrors.size).toBe(0)
    expect(host.runtime.get("test.harmony")?.status).toBe("active")
    await host.uninstall("test.harmony")
    expect(host.runtime.get("test.harmony")).toBeUndefined()
    expect(lifecycle.disposed).toHaveBeenCalled()
  } finally {
    await host.dispose()
  }
})

it("revalidates stored legacy packages after restart", async () => {
  const { packages, createHost } = fixture()
  await packages.install(zip({ platforms: ["web"] }))
  const host = createHost()
  try {
    await host.bootstrap()
    expect(host.loadErrors.get("test.harmony")).toMatch(/harmony/)
    expect(lifecycle.started).not.toHaveBeenCalled()
  } finally {
    await host.dispose()
  }
})

it("downloads marketplace ZIPs through the native bridge and verifies SHA-256", async () => {
  const { call, createHost } = fixture()
  const bytes = zip()
  call.mockResolvedValue({
    status: 200,
    url: "https://market.example.test/plugin.zip",
    headers: {},
    bodyBase64: Buffer.from(bytes).toString("base64"),
  })
  const host = createHost()
  try {
    const expected = { id: "test.harmony", version: "1.0.0" }
    await expect(
      host.installFromUrl("https://market.example.test/plugin.zip", "0".repeat(64), expected)
    ).rejects.toThrow(/SHA-256/)
    const sha = createHash("sha256").update(bytes).digest("hex")
    await host.installFromUrl("https://market.example.test/plugin.zip", sha, expected)
    expect(host.runtime.get(expected.id)?.status).toBe("active")
    expect(call).toHaveBeenCalledWith(
      "http",
      "send",
      expect.objectContaining({ url: "https://market.example.test/plugin.zip" }),
      expect.any(Object)
    )
  } finally {
    await host.dispose()
  }
})
