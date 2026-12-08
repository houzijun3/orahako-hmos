import semver from "semver"
import type { PluginPlatform } from "./platform"

export const PLUGIN_API_VERSION = 1

export const PLATFORM_MODULES = [
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "sonner",
  "@orahako/sdk",
  "@orahako/ui-primitives",
] as const

export type PlatformModuleSpecifier = (typeof PLATFORM_MODULES)[number]

export type PluginKind = "runtime" | "provider" | "feature" | "theme" | "shell"
export type PluginFormFactor = "desktop" | "mobile"

/**
 * Manifest fields mirrored onto marketplace release entries (`MarketplaceRelease`).
 * Keeping both interfaces anchored here ensures new disclosure/compatibility fields
 * (such as `hosts` or `customHosts`) are carried forward together.
 */
export const MANIFEST_RELEASE_METADATA_FIELDS = [
  "version",
  "apiVersion",
  "minAppVersion",
  "formFactors",
  "nativeCapabilities",
  "hosts",
  "customHosts",
  "inject",
  "provides",
  "requires",
] as const

export type ManifestReleaseMetadataField = (typeof MANIFEST_RELEASE_METADATA_FIELDS)[number]

export interface PluginReleaseMetadata {
  version: string
  apiVersion: number
  minAppVersion?: string
  /** Optional target form factors (defaults to both desktop and mobile when omitted). */
  formFactors?: PluginFormFactor[]
  /** Harmony external packages must explicitly opt in. */
  platforms?: PluginPlatform[]
  /** Versioned Android capabilities required by this package, when applicable. */
  nativeCapabilities?: string[]
  /**
   * External network hostnames (e.g. `["seat.ysu.edu.cn"]`) this plugin
   * declares it communicates with. Informational metadata surfaced to users
   * during installation and used for registry/proxy review; not a sandbox.
   */
  hosts?: string[]
  /**
   * Declares that this plugin connects to user-configured external servers
   * (e.g. self-hosted services) whose hostnames cannot be enumerated in `hosts`.
   * Informational metadata surfaced during installation; not a network sandbox.
   */
  customHosts?: boolean
  /** Root services required by this plugin. */
  inject?: string[]
  /** Root services supplied by this plugin. */
  provides?: string[]
  /** Exact plugin package dependencies and their required SemVer ranges. */
  requires?: Record<string, string>
}

export interface PluginManifest extends PluginReleaseMetadata {
  id: string
  name: string
  kind: PluginKind
  entry: string
  /** Optional standalone headless JS entry executed by `background.tasks@1` (QuickJS). */
  background?: string
  description?: string
  author?: string
  homepage?: string
  icon?: string
  styles?: string[]
  /** Optional UI categories such as academic, campus, provider, or toybox. */
  categories?: string[]
  /** JSON Schema draft-07 object schema validated by the kernel at startup. */
  configSchema?: Record<string, unknown>
  /** Marks provider-like functionality as always supported; manager protection comes from composition. */
  required?: boolean
  /**
   * Feature plugins that are global UI/tools rather than provider features.
   * They stay active regardless of the provider's `supportedPlugins` list.
   */
  providerIndependent?: boolean
}

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*$/
const NATIVE_CAPABILITY_PATTERN = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)+@\d+$/
const PACKAGE_FILE_PATTERN = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/
const DECLARED_HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

export function isValidDeclaredHost(value: string): boolean {
  if (!value || value.length > 253 || !DECLARED_HOST_PATTERN.test(value)) {
    return false
  }
  try {
    const parsed = new URL(`https://${value}`)
    return parsed.hostname === value && parsed.port === "" && parsed.pathname === "/"
  } catch {
    return false
  }
}

export function isDeclaredHostArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry): entry is string => typeof entry === "string" && isValidDeclaredHost(entry)
    ) &&
    new Set(value).size === value.length
  )
}

export class PluginManifestError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid plugin manifest: ${issues.join("; ")}`)
    this.name = "PluginManifestError"
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isPluginKind(value: unknown): value is PluginKind {
  return (
    value === "runtime" ||
    value === "provider" ||
    value === "feature" ||
    value === "theme" ||
    value === "shell"
  )
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

function isFormFactorArray(value: unknown): value is PluginFormFactor[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item): item is PluginFormFactor => item === "desktop" || item === "mobile") &&
    new Set(value).size === value.length
  )
}

function isPlatformArray(value: unknown): value is PluginPlatform[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => item === "web" || item === "android" || item === "harmony") &&
    new Set(value).size === value.length
  )
}

export function assertPluginPlatform(manifest: PluginManifest, platform: PluginPlatform): void {
  if (
    (platform === "harmony" && !manifest.platforms?.includes("harmony")) ||
    (manifest.platforms !== undefined && !manifest.platforms.includes(platform))
  ) {
    throw new Error(`Plugin ${manifest.id} does not declare support for ${platform}`)
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isPlainRecord(value)) return false
  return Object.values(value).every((entry) => typeof entry === "string")
}

function optionalString(value: unknown, field: string, issues: string[]): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length === 0) {
    issues.push(`${field} must be a non-empty string`)
    return undefined
  }
  return value
}

export function validatePluginManifest(input: unknown): PluginManifest {
  if (!isPlainRecord(input)) {
    throw new PluginManifestError(["manifest must be an object"])
  }

  const issues: string[] = []
  for (const field of ["id", "name", "version", "entry"] as const) {
    if (typeof input[field] !== "string" || input[field].length === 0) {
      issues.push(`${field} must be a non-empty string`)
    }
  }
  if (typeof input.id === "string" && !PLUGIN_ID_PATTERN.test(input.id)) {
    issues.push("id must contain lowercase DNS-like labels separated by dots")
  }
  if (typeof input.version === "string" && !semver.valid(input.version)) {
    issues.push("version must be a valid SemVer")
  }
  if (typeof input.minAppVersion === "string" && !semver.valid(input.minAppVersion)) {
    issues.push("minAppVersion must be a valid SemVer")
  }
  if (input.required !== undefined && typeof input.required !== "boolean") {
    issues.push("required must be a boolean")
  }
  if (input.providerIndependent !== undefined && typeof input.providerIndependent !== "boolean") {
    issues.push("providerIndependent must be a boolean")
  }
  if (input.apiVersion !== PLUGIN_API_VERSION) {
    issues.push(`apiVersion must be ${PLUGIN_API_VERSION}`)
  }
  if (!isPluginKind(input.kind)) {
    issues.push("kind must be runtime, provider, feature, theme, or shell")
  }
  if (typeof input.entry === "string" && !PACKAGE_FILE_PATTERN.test(input.entry)) {
    issues.push("entry must be a safe relative JavaScript file path")
  }

  const background = optionalString(input.background, "background", issues)
  const minAppVersion = optionalString(input.minAppVersion, "minAppVersion", issues)
  const description = optionalString(input.description, "description", issues)
  const author = optionalString(input.author, "author", issues)
  const homepage = optionalString(input.homepage, "homepage", issues)
  const icon = optionalString(input.icon, "icon", issues)

  if (background !== undefined && !PACKAGE_FILE_PATTERN.test(background)) {
    issues.push("background must be a safe relative JavaScript file path")
  }

  if (icon !== undefined && !PACKAGE_FILE_PATTERN.test(icon)) {
    issues.push("icon must be a safe relative file path")
  }
  if (
    input.styles !== undefined &&
    (!isStringArray(input.styles) || input.styles.some((path) => !PACKAGE_FILE_PATTERN.test(path)))
  ) {
    issues.push("styles must contain safe relative CSS file paths")
  }
  if (
    input.categories !== undefined &&
    (!isStringArray(input.categories) || input.categories.some((category) => !category.trim()))
  ) {
    issues.push("categories must contain non-empty strings")
  }
  if (input.formFactors !== undefined && !isFormFactorArray(input.formFactors)) {
    issues.push("formFactors must be a non-empty list of unique values from desktop, mobile")
  }
  if (input.platforms !== undefined && !isPlatformArray(input.platforms)) {
    issues.push("platforms must be a non-empty list of unique values from web, android, harmony")
  }
  if (
    input.requires !== undefined &&
    (!isStringRecord(input.requires) ||
      Object.entries(input.requires).some(
        ([id, range]) => !PLUGIN_ID_PATTERN.test(id) || !semver.validRange(range)
      ))
  ) {
    issues.push("requires must contain valid plugin IDs and SemVer ranges")
  }
  for (const field of ["inject", "provides", "nativeCapabilities"] as const) {
    if (
      input[field] !== undefined &&
      (!isStringArray(input[field]) || input[field].some((name) => !name.trim()))
    ) {
      issues.push(`${field} must contain non-empty service names`)
    }
  }
  if (
    isStringArray(input.nativeCapabilities) &&
    (input.nativeCapabilities.some((capability) => !NATIVE_CAPABILITY_PATTERN.test(capability)) ||
      new Set(input.nativeCapabilities).size !== input.nativeCapabilities.length)
  ) {
    issues.push(
      "nativeCapabilities must contain unique namespaced <namespace>.<name>@<version> references (e.g. native.geolocation@1)"
    )
  }
  if (input.hosts !== undefined && !isDeclaredHostArray(input.hosts)) {
    issues.push("hosts must be a list of unique lowercase hostnames without scheme, port, or path")
  }
  if (input.customHosts !== undefined && typeof input.customHosts !== "boolean") {
    issues.push("customHosts must be a boolean")
  }
  if (input.configSchema !== undefined && !isPlainRecord(input.configSchema)) {
    issues.push("configSchema must be a JSON Schema object")
  }
  if (
    typeof input.id === "string" &&
    isPlainRecord(input.requires) &&
    Object.prototype.hasOwnProperty.call(input.requires, input.id)
  ) {
    issues.push("plugin must not depend on itself")
  }

  if (
    issues.length > 0 ||
    typeof input.id !== "string" ||
    typeof input.name !== "string" ||
    typeof input.version !== "string" ||
    typeof input.entry !== "string" ||
    typeof input.apiVersion !== "number" ||
    !isPluginKind(input.kind)
  ) {
    throw new PluginManifestError(issues)
  }

  const manifest: PluginManifest = {
    id: input.id,
    name: input.name,
    version: input.version,
    apiVersion: input.apiVersion,
    kind: input.kind,
    entry: input.entry,
    ...(background !== undefined ? { background } : {}),
    ...(minAppVersion !== undefined ? { minAppVersion } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(author !== undefined ? { author } : {}),
    ...(homepage !== undefined ? { homepage } : {}),
    ...(icon !== undefined ? { icon } : {}),
    ...(isStringArray(input.styles) ? { styles: [...input.styles] } : {}),
    ...(isStringArray(input.categories) ? { categories: [...input.categories] } : {}),
    ...(isFormFactorArray(input.formFactors) ? { formFactors: [...input.formFactors] } : {}),
    ...(isPlatformArray(input.platforms) ? { platforms: [...input.platforms] } : {}),
    ...(isStringRecord(input.requires) ? { requires: { ...input.requires } } : {}),
    ...(isStringArray(input.inject) ? { inject: [...input.inject] } : {}),
    ...(isStringArray(input.provides) ? { provides: [...input.provides] } : {}),
    ...(isPlainRecord(input.configSchema) ? { configSchema: input.configSchema } : {}),
    ...(isStringArray(input.nativeCapabilities)
      ? { nativeCapabilities: [...input.nativeCapabilities] }
      : {}),
    ...(isDeclaredHostArray(input.hosts) ? { hosts: [...input.hosts] } : {}),
    ...(typeof input.customHosts === "boolean" ? { customHosts: input.customHosts } : {}),
    ...(typeof input.required === "boolean" ? { required: input.required } : {}),
    ...(typeof input.providerIndependent === "boolean"
      ? { providerIndependent: input.providerIndependent }
      : {}),
  }

  return manifest
}

/**
 * Copy all release-relevant metadata fields (`MANIFEST_RELEASE_METADATA_FIELDS`)
 * from a validated manifest or release into a normalized standalone object so
 * marketplace index builders never silently drop fields such as `customHosts`.
 */
export function pickPluginReleaseMetadata(
  source: Pick<PluginReleaseMetadata, (typeof MANIFEST_RELEASE_METADATA_FIELDS)[number]>
): PluginReleaseMetadata {
  return {
    version: source.version,
    apiVersion: source.apiVersion,
    ...(typeof source.minAppVersion === "string" ? { minAppVersion: source.minAppVersion } : {}),
    ...(source.formFactors ? { formFactors: [...source.formFactors] } : {}),
    ...(source.nativeCapabilities ? { nativeCapabilities: [...source.nativeCapabilities] } : {}),
    ...(source.hosts ? { hosts: [...source.hosts] } : {}),
    ...(typeof source.customHosts === "boolean" ? { customHosts: source.customHosts } : {}),
    ...(source.inject ? { inject: [...source.inject] } : {}),
    ...(source.provides ? { provides: [...source.provides] } : {}),
    ...(source.requires ? { requires: { ...source.requires } } : {}),
  }
}
