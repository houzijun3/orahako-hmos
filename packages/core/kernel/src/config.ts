import Ajv, { type ValidateFunction } from "ajv"
import { Validator } from "@cfworker/json-schema"
import {
  getPlatform,
  type CompositionSource,
  type PluginConfig,
  type PluginManifest,
} from "@orahako/sdk"
import { applySchemaDefaults } from "./schema-defaults"

let ajv: Ajv | undefined
const validatorCache = new WeakMap<Record<string, unknown>, ValidateFunction>()
const interpretedValidators = new WeakMap<Record<string, unknown>, Validator>()

function getCompiledValidator(schema: Record<string, unknown>): ValidateFunction {
  let validate = validatorCache.get(schema)
  if (!validate) {
    ajv ??= new Ajv({ allErrors: true, useDefaults: true, strict: false })
    validate = ajv.compile(schema)
    validatorCache.set(schema, validate)
  }
  return validate
}

export function validatePluginConfig(
  manifest: Pick<PluginManifest, "id" | "configSchema">,
  config: PluginConfig = {}
): PluginConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error(`Plugin config must be an object: ${manifest.id}`)
  }
  const resolved = structuredClone(config)
  if (!manifest.configSchema) return resolved
  if (getPlatform() === "harmony") {
    // ArkWeb's CSP disallows Ajv's runtime Function constructor. Interpret
    // draft-07 schemas, including external ZIP schemas, without code generation.
    applySchemaDefaults(manifest.configSchema, resolved)
    let validator = interpretedValidators.get(manifest.configSchema)
    if (!validator) {
      validator = new Validator(structuredClone(manifest.configSchema), "7", false)
      interpretedValidators.set(manifest.configSchema, validator)
    }
    const result = validator.validate(resolved)
    if (!result.valid) {
      throw new Error(
        `Invalid config for ${manifest.id}: ${result.errors.map((error) => `${error.instanceLocation || "/"} ${error.error}`).join("; ")}`
      )
    }
    return resolved
  }
  const validate = getCompiledValidator(manifest.configSchema)
  if (!validate(resolved)) {
    const details = validate.errors
      ?.map((error) => `${error.instancePath || "/"} ${error.message}`)
      .join("; ")
    throw new Error(`Invalid config for ${manifest.id}: ${details}`)
  }
  return resolved
}

export function validateCompositionSource(source: CompositionSource): void {
  const modules = new Map<string, CompositionSource["plugins"][number]>()
  for (const plugin of source.plugins) {
    if (modules.has(plugin.manifest.id)) {
      throw new Error(`Duplicate composition module: ${plugin.manifest.id}`)
    }
    modules.set(plugin.manifest.id, plugin)
  }
  const entries = new Set<string>()
  for (const entry of source.composition.plugins) {
    if (entries.has(entry.id)) throw new Error(`Duplicate composition entry: ${entry.id}`)
    entries.add(entry.id)
    const plugin = modules.get(entry.id)
    if (!plugin) throw new Error(`Composition module is not available: ${entry.id}`)
    const schema =
      "configSchema" in plugin && plugin.configSchema !== undefined
        ? plugin.configSchema
        : plugin.manifest.configSchema
    validatePluginConfig({ id: plugin.manifest.id, configSchema: schema }, entry.config)
  }
}
