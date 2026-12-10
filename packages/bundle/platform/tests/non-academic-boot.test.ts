import { afterEach, describe, expect, it, vi } from "vitest"
import { createMemoryPackageBackend, PluginHost, PluginPackageStore } from "@orahako/kernel"
import { composeBundles } from "@orahako/sdk"
import { platformModules } from "../../../../app/composition/platform-modules"
import { platformPlugins } from "../../../../app/composition/plugins"
import { createDefaultCompositionSource } from "../../../../app/composition/source"
import { platformBundle } from "../src"

const defaultCompositionSource = createDefaultCompositionSource({ deployment: "native" })
const appVersion = defaultCompositionSource.appVersion
const marketUrl = defaultCompositionSource.composition.market?.indexUrl ?? ""
const defaultEntries = new Map(
  defaultCompositionSource.composition.plugins.map(({ id, config }) => [id, config])
)
const composition = composeBundles(
  "test.nonacademic",
  [platformBundle],
  [
    {
      id: "test.deployment",
      defaults: { landing: "me" },
      plugins: platformBundle.plugins.map(({ id }) => ({ id, config: defaultEntries.get(id) })),
    },
  ]
)

afterEach(() => vi.unstubAllGlobals())

describe("platform-only application composition", () => {
  it("does not include YSU or deployment-specific plugins", () => {
    const bundleIds = platformBundle.plugins.map(({ id }) => id)
    expect(bundleIds).not.toContain("orahako.edge-proxy")
    expect(bundleIds).not.toContain("orahako.meter")
    expect(bundleIds).not.toContain("orahako.mfa")
    const pluginIds = platformPlugins.map(({ manifest }) => manifest.id)
    expect(pluginIds).not.toContain("orahako.edge-proxy")
    expect(pluginIds).not.toContain("orahako.meter")
    expect(pluginIds).not.toContain("orahako.mfa")
  })

  it("boots without academic services and exposes the host profile route", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 503 })
    )
    vi.stubGlobal("fetch", fetchMock)
    const host = new PluginHost(
      {
        appVersion,
        appBuild: "test",
        composition: { ...composition, market: { indexUrl: marketUrl } },
        plugins: platformPlugins,
      },
      {
        platformModules,
        packages: new PluginPackageStore({ backend: createMemoryPackageBackend() }),
      }
    )

    try {
      await host.bootstrap()
      expect(host.loadErrors.size).toBe(0)
      for (const service of [
        "providers",
        "session",
        "provider",
        "query",
        "notifications",
      ] as const) {
        expect(host.runtime.context.get(service)).toBeUndefined()
      }
      expect(host.runtime.get("orahako.edge-proxy")).toBeUndefined()
      expect(host.runtime.get("orahako.meter")).toBeUndefined()
      expect(host.runtime.get("orahako.shell")?.status).toBe("active")
      expect(host.navigation?.resolve("me")).toMatchObject({
        pluginId: "orahako.profile",
        pageId: "me",
      })
      expect(host.navigation?.landing("me")).toBe("/?plugin=orahako.profile&page=me")
    } finally {
      host.dispose()
    }
  })
})
