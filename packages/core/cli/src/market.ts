import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { parsePluginPackage } from "@orahako/kernel"
import {
  createMarketplaceReleaseFromManifest,
  findReleaseManifestMismatches,
  pickPluginReleaseMetadata,
  validateMarketplaceIndex,
  type MarketplaceIndex,
  type MarketplaceRelease,
  type MarketplaceReleasePublishInfo,
  type PluginManifest,
  type PluginReleaseMetadata,
} from "@orahako/sdk"

export interface InspectedPluginArchive {
  id: string
  version: string
  size: number
  sha256: string
  manifest: PluginManifest
  releaseMetadata: PluginReleaseMetadata
}

export interface MarketVerificationCheckedRelease {
  id: string
  version: string
  source: string
}

export interface MarketVerificationIssue {
  id: string
  version: string
  source: string
  message: string
}

export interface MarketVerificationResult {
  index: MarketplaceIndex
  checked: MarketVerificationCheckedRelease[]
  issues: MarketVerificationIssue[]
}

export interface VerifyMarketOptions {
  /** Require every packaged release ZIP to be present in the index. Default: `true`. */
  requirePresent?: boolean
}

export type MarketPackageInput = string | { name: string; bytes: Uint8Array }

async function readPackageInput(
  input: MarketPackageInput
): Promise<{ name: string; bytes: Uint8Array }> {
  if (typeof input === "string") {
    return { name: input, bytes: await readFile(input) }
  }
  return input
}

/**
 * Inspect an already-packed API v1 plugin ZIP and return its validated manifest
 * alongside canonical marketplace release metadata.
 */
export function inspectPluginArchiveBytes(bytes: Uint8Array): InspectedPluginArchive {
  const pkg = parsePluginPackage(bytes)
  return {
    id: pkg.manifest.id,
    version: pkg.manifest.version,
    size: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    manifest: pkg.manifest,
    releaseMetadata: pickPluginReleaseMetadata(pkg.manifest),
  }
}

/** Inspect a plugin `.zip` file on disk and return its manifest and release metadata. */
export async function inspectPluginArchive(zipPath: string): Promise<InspectedPluginArchive> {
  return inspectPluginArchiveBytes(await readFile(zipPath))
}

/** Build a complete `MarketplaceRelease` directly from a packed `.zip` archive. */
export async function buildMarketplaceReleaseFromArchive(
  zipPath: string,
  publish: Omit<MarketplaceReleasePublishInfo, "sha256" | "size">
): Promise<{ id: string; release: MarketplaceRelease }> {
  const archive = await inspectPluginArchive(zipPath)
  return {
    id: archive.id,
    release: createMarketplaceReleaseFromManifest(archive.manifest, {
      ...publish,
      sha256: archive.sha256,
      size: archive.size,
    }),
  }
}

/**
 * Verify a marketplace `plugins.json` index against one or more packaged plugin
 * ZIPs, checking presence, SHA-256/byte size, and every shared manifest field
 * (`hosts`, `customHosts`, `nativeCapabilities`, `minAppVersion`, etc.).
 */
export async function verifyMarketIndexAgainstPackages(
  indexInput: unknown,
  packages: readonly MarketPackageInput[],
  options: VerifyMarketOptions = {}
): Promise<MarketVerificationResult> {
  const index = validateMarketplaceIndex(indexInput)
  const requirePresent = options.requirePresent !== false
  const pluginMap = new Map(index.plugins.map((plugin) => [plugin.id, plugin]))
  const checked: MarketVerificationCheckedRelease[] = []
  const issues: MarketVerificationIssue[] = []

  for (const input of packages) {
    const { name, bytes } = await readPackageInput(input)
    const archive = inspectPluginArchiveBytes(bytes)
    const entry = pluginMap.get(archive.id)
    const release = entry?.versions.find((candidate) => candidate.version === archive.version)
    if (!release) {
      if (requirePresent) {
        issues.push({
          id: archive.id,
          version: archive.version,
          source: name,
          message: `Release ${archive.id}@${archive.version} was not found in marketplace index`,
        })
      }
      continue
    }

    checked.push({ id: archive.id, version: archive.version, source: name })
    if (release.size !== archive.size) {
      issues.push({
        id: archive.id,
        version: archive.version,
        source: name,
        message: `size mismatch: release has ${release.size}, archive has ${archive.size}`,
      })
    }
    if (release.sha256 !== archive.sha256) {
      issues.push({
        id: archive.id,
        version: archive.version,
        source: name,
        message: `sha256 mismatch: release has ${release.sha256}, archive has ${archive.sha256}`,
      })
    }
    for (const mismatch of findReleaseManifestMismatches(release, archive.manifest)) {
      issues.push({
        id: archive.id,
        version: archive.version,
        source: name,
        message: mismatch,
      })
    }
  }

  return { index, checked, issues }
}
