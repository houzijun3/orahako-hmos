import { Validator } from "@cfworker/json-schema"
import type { CompositionSource, PluginConfig, PluginManifest } from "@orahako/sdk"
import { applySchemaDefaults } from "./schema-defaults"

const validatorCache = new WeakMap<Record<string, unknown>, Validator>()

export function validatePluginConfig(
  manifest: Pick<PluginManifest, "id" | "configSchema">,
  config: PluginConfig = {}
): PluginConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error(`Plugin config must be an object: ${manifest.id}`)
  }
  const resolved = structuredClone(config)
  if (!manifest.configSchema) return resolved
  applySchemaDefaults(manifest.configSchema, resolved)
  let validator = validatorCache.get(manifest.configSchema)
  if (!validator) {
    // The interpreter annotates its schema; never mutate a plugin's declaration.
    validator = new Validator(structuredClone(manifest.configSchema), "7", false)
    validatorCache.set(manifest.configSchema, validator)
  }
  const result = validator.validate(resolved)
  if (!result.valid) {
    const details = result.errors
      .map((error) => `${error.instanceLocation || "/"} ${error.error}`)
      .join("; ")
    throw new Error(`Invalid config for ${manifest.id}: ${details}`)
  }
  return resolved
}

export function validateCompositionSource(
  source: CompositionSource
): ReadonlyMap<string, PluginConfig> {
  const modules = new Map<string, CompositionSource["plugins"][number]>()
  for (const plugin of source.plugins) {
    if (modules.has(plugin.manifest.id)) {
      throw new Error(`Duplicate composition module: ${plugin.manifest.id}`)
    }
    modules.set(plugin.manifest.id, plugin)
  }
  const resolvedConfigs = new Map<string, PluginConfig>()
  for (const entry of source.composition.plugins) {
    if (resolvedConfigs.has(entry.id)) throw new Error(`Duplicate composition entry: ${entry.id}`)
    const plugin = modules.get(entry.id)
    if (!plugin) throw new Error(`Composition module is not available: ${entry.id}`)
    const schema =
      "configSchema" in plugin && plugin.configSchema !== undefined
        ? plugin.configSchema
        : plugin.manifest.configSchema
    resolvedConfigs.set(
      entry.id,
      validatePluginConfig({ id: plugin.manifest.id, configSchema: schema }, entry.config)
    )
  }
  return resolvedConfigs
}
