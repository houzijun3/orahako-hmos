import { platformFetch } from "@orahako/sdk"

export interface ResolvedReadmeSource {
  /** Ordered list of candidate README URLs (CDN mirror first, raw fallback second). */
  readonly candidateUrls: readonly string[]
  /** Base URL used to resolve relative image paths in Markdown. */
  readonly assetBaseUrl: string
  /** Base URL used to resolve relative document links in Markdown. */
  readonly linkBaseUrl: string
}

export interface ReadmeLoadResult {
  readonly markdown: string
  readonly sourceUrl: string
  readonly assetBaseUrl: string
  readonly linkBaseUrl: string
}

const GITHUB_TREE_OR_BLOB_RE =
  /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/(?:tree|blob)\/([^/]+)(?:\/(.*))?$/i
const GITHUB_REPO_ROOT_RE = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i
const GITHUB_RAW_RE = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i
const JSDELIVR_GH_RE = /^https:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+)\/([^/@]+)@([^/]+)\/(.+)$/i
const GITHUB_SLUG_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/

const MAX_README_BYTES = 256 * 1024

let cacheEpoch = 0
const readmeCache = new Map<string, ReadmeLoadResult | null>()
const inflightRequests = new Map<string, Promise<ReadmeLoadResult | null>>()

export function clearReadmeCache(): void {
  cacheEpoch += 1
  readmeCache.clear()
  inflightRequests.clear()
}

function trimSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, "")
}

function stripTrailingReadmeFile(path: string): string {
  const normalized = trimSlashes(path)
  if (/(?:^|\/)readme(?:\.[a-z0-9-]+)?$/i.test(normalized)) {
    const idx = normalized.lastIndexOf("/")
    return idx >= 0 ? normalized.slice(0, idx) : ""
  }
  return normalized
}

function buildGithubCandidateUrls(
  owner: string,
  repo: string,
  branches: readonly string[],
  subpath: string
): readonly string[] {
  const dir = subpath ? `${trimSlashes(subpath)}/` : ""
  const urls: string[] = []
  for (const branch of branches) {
    urls.push(`https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${dir}README.md`)
    urls.push(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${dir}README.md`)
  }
  return urls
}

/**
 * Resolve candidate README URLs and relative asset/link base URLs from a
 * plugin's `homepage` URL and/or GitHub `repository` slug (`owner/repo`).
 */
export function resolvePluginReadmeSource(options: {
  readonly homepage?: string
  readonly repository?: string
}): ResolvedReadmeSource | undefined {
  const homepage = options.homepage?.trim()
  if (homepage) {
    const cleanHomepage = homepage.split(/[?#]/)[0] ?? homepage
    const treeMatch = GITHUB_TREE_OR_BLOB_RE.exec(cleanHomepage)
    if (treeMatch) {
      const [, owner, repo, branch, rawSubpath = ""] = treeMatch
      const dir = stripTrailingReadmeFile(rawSubpath)
      const dirSuffix = dir ? `${dir}/` : ""
      return {
        candidateUrls: buildGithubCandidateUrls(owner!, repo!, [branch!], dir),
        assetBaseUrl: `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${dirSuffix}`,
        linkBaseUrl: `https://github.com/${owner}/${repo}/blob/${branch}/${dirSuffix}`,
      }
    }

    const rootMatch = GITHUB_REPO_ROOT_RE.exec(cleanHomepage)
    if (rootMatch) {
      const [, owner, repo] = rootMatch
      return {
        candidateUrls: buildGithubCandidateUrls(owner!, repo!, ["main", "master"], ""),
        assetBaseUrl: `https://cdn.jsdelivr.net/gh/${owner}/${repo}@main/`,
        linkBaseUrl: `https://github.com/${owner}/${repo}/blob/main/`,
      }
    }
  }

  const repository = options.repository?.trim()
  if (repository) {
    const slugMatch = GITHUB_SLUG_RE.exec(repository)
    if (slugMatch) {
      const [, owner, repo] = slugMatch
      return {
        candidateUrls: buildGithubCandidateUrls(owner!, repo!, ["main", "master"], ""),
        assetBaseUrl: `https://cdn.jsdelivr.net/gh/${owner}/${repo}@main/`,
        linkBaseUrl: `https://github.com/${owner}/${repo}/blob/main/`,
      }
    }
  }

  return undefined
}

/**
 * Resolve a Markdown link or image URL against a base URL while enforcing
 * safe protocols (`http:`, `https:`, and `mailto:` for links).
 */
export function resolveSafeMarkdownUrl(
  rawUrl: string | undefined,
  baseUrl: string,
  kind: "link" | "image"
): string | undefined {
  if (!rawUrl) return undefined
  const trimmed = rawUrl.trim()
  if (!trimmed) return undefined
  if (kind === "link" && trimmed.startsWith("#")) return undefined
  try {
    const resolved = new URL(trimmed, baseUrl)
    if (resolved.protocol === "https:" || resolved.protocol === "http:") {
      return resolved.href
    }
    if (kind === "link" && resolved.protocol === "mailto:") {
      return resolved.href
    }
    return undefined
  } catch {
    return undefined
  }
}

export async function loadPluginReadme(options: {
  readonly homepage?: string
  readonly repository?: string
  readonly fetchImpl?: typeof fetch
}): Promise<ReadmeLoadResult | null> {
  const source = resolvePluginReadmeSource(options)
  if (!source) return null

  const cacheKey = source.candidateUrls[0] ?? ""
  if (readmeCache.has(cacheKey)) {
    return readmeCache.get(cacheKey) ?? null
  }
  const existing = inflightRequests.get(cacheKey)
  if (existing) return existing

  const fetcher = options.fetchImpl ?? platformFetch
  if (typeof fetcher !== "function") return null

  const epoch = cacheEpoch
  const task = (async (): Promise<ReadmeLoadResult | null> => {
    for (const candidateUrl of source.candidateUrls) {
      try {
        const response = await fetcher(candidateUrl)
        if (!response.ok) continue
        const text = await response.text()
        if (!text.trim()) continue
        const bytes = new TextEncoder().encode(text).byteLength
        if (bytes > MAX_README_BYTES) continue
        const branchMatch = JSDELIVR_GH_RE.exec(candidateUrl) ?? GITHUB_RAW_RE.exec(candidateUrl)
        let assetBaseUrl = source.assetBaseUrl
        let linkBaseUrl = source.linkBaseUrl
        if (branchMatch) {
          const [, owner, repo, branch, filePath] = branchMatch
          const dir = stripTrailingReadmeFile(filePath!)
          const dirSuffix = dir ? `${dir}/` : ""
          assetBaseUrl = `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${dirSuffix}`
          linkBaseUrl = `https://github.com/${owner}/${repo}/blob/${branch}/${dirSuffix}`
        }
        const result: ReadmeLoadResult = {
          markdown: text,
          sourceUrl: candidateUrl,
          assetBaseUrl,
          linkBaseUrl,
        }
        if (epoch === cacheEpoch) {
          readmeCache.set(cacheKey, result)
        }
        return result
      } catch {
        // Try next candidate URL.
      }
    }
    if (epoch === cacheEpoch) {
      readmeCache.set(cacheKey, null)
    }
    return null
  })().finally(() => {
    if (epoch === cacheEpoch) {
      inflightRequests.delete(cacheKey)
    }
  })

  inflightRequests.set(cacheKey, task)
  return task
}
