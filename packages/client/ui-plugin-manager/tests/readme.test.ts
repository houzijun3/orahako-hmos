import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clearReadmeCache,
  loadPluginReadme,
  resolvePluginReadmeSource,
  resolveSafeMarkdownUrl,
} from "../src/readme"

describe("plugin detail README loader", () => {
  afterEach(() => {
    clearReadmeCache()
  })

  it("resolves monorepo homepage tree URLs and falls back to repository slug", () => {
    const monorepo = resolvePluginReadmeSource({
      homepage: "https://github.com/Youwenqwq/orahako-plugins/tree/main/plugins/skbird",
      repository: "Youwenqwq/orahako-plugins",
    })
    expect(monorepo?.candidateUrls).toEqual([
      "https://cdn.jsdelivr.net/gh/Youwenqwq/orahako-plugins@main/plugins/skbird/README.md",
      "https://raw.githubusercontent.com/Youwenqwq/orahako-plugins/main/plugins/skbird/README.md",
    ])

    const fromRepoOnly = resolvePluginReadmeSource({
      homepage: "https://example.com/landing",
      repository: "orahako-community/sample-plugin",
    })
    expect(fromRepoOnly?.candidateUrls[0]).toBe(
      "https://cdn.jsdelivr.net/gh/orahako-community/sample-plugin@main/README.md"
    )
    expect(fromRepoOnly?.candidateUrls[2]).toBe(
      "https://cdn.jsdelivr.net/gh/orahako-community/sample-plugin@master/README.md"
    )
  })

  it("enforces safe protocols for markdown links and images", () => {
    const base = "https://cdn.jsdelivr.net/gh/a/b@main/"
    expect(resolveSafeMarkdownUrl("./preview.png", base, "image")).toBe(
      "https://cdn.jsdelivr.net/gh/a/b@main/preview.png"
    )
    expect(resolveSafeMarkdownUrl("javascript:alert(1)", base, "link")).toBeUndefined()
    expect(resolveSafeMarkdownUrl("data:image/svg+xml,<svg/>", base, "image")).toBeUndefined()
    expect(resolveSafeMarkdownUrl("mailto:hi@example.com", base, "link")).toBe(
      "mailto:hi@example.com"
    )
    expect(resolveSafeMarkdownUrl("mailto:hi@example.com", base, "image")).toBeUndefined()
    expect(resolveSafeMarkdownUrl("#section", base, "link")).toBeUndefined()
  })

  it("falls back to raw.githubusercontent.com, caches results, and resets on clearReadmeCache", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response("# Hello Plugin\n\nDemo", { status: 200 }))

    const first = await loadPluginReadme({
      repository: "orahako-community/demo",
      fetchImpl: fetchMock,
    })
    expect(first?.markdown).toContain("# Hello Plugin")
    expect(first?.sourceUrl).toBe(
      "https://raw.githubusercontent.com/orahako-community/demo/main/README.md"
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Cached hit does not call fetch again.
    const second = await loadPluginReadme({
      repository: "orahako-community/demo",
      fetchImpl: fetchMock,
    })
    expect(second?.markdown).toBe(first?.markdown)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Clearing cache forces a fresh fetch on next load.
    clearReadmeCache()
    fetchMock.mockResolvedValueOnce(new Response("# Updated", { status: 200 }))
    const third = await loadPluginReadme({
      repository: "orahako-community/demo",
      fetchImpl: fetchMock,
    })
    expect(third?.markdown).toBe("# Updated")
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})
