import { Validator } from "@cfworker/json-schema"

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Mirrors useDefaults for draft-07 property and tuple defaults, without eval.
 * Defaults inside anyOf, oneOf, not and if are annotations, as in Ajv.
 */
export function applySchemaDefaults(root: Record<string, unknown>, value: unknown): void {
  const active = new WeakMap<object, Set<object>>()
  function visit(schema: unknown, data: unknown, depth: number): void {
    if (!record(schema) || typeof data !== "object" || data === null) return
    if (depth > 128) throw new Error("Config schema defaults exceed the nesting limit")
    let ancestors = active.get(schema)
    if (!ancestors) active.set(schema, (ancestors = new Set()))
    if (ancestors.has(data)) return
    ancestors.add(data)
    try {
      if (typeof schema.$ref === "string" && schema.$ref.startsWith("#")) {
        let target: unknown = root
        const pointer = decodeURIComponent(schema.$ref.slice(1))
        if (pointer && !pointer.startsWith("/"))
          throw new Error("Unsupported default schema anchor")
        for (const key of pointer.split("/").slice(1)) {
          target = record(target)
            ? target[key.replaceAll("~1", "/").replaceAll("~0", "~")]
            : undefined
        }
        if (target === undefined) throw new Error("Unresolved default schema reference")
        visit(target, data, depth + 1)
        return
      }
      if (record(data) && record(schema.properties)) {
        for (const [key, child] of Object.entries(schema.properties)) {
          if (!Object.hasOwn(data, key) && record(child) && child.default !== undefined) {
            Object.defineProperty(data, key, {
              value: structuredClone(child.default),
              writable: true,
              enumerable: true,
              configurable: true,
            })
          }
          if (Object.hasOwn(data, key)) visit(child, data[key], depth + 1)
        }
      }
      if (Array.isArray(data)) {
        if (Array.isArray(schema.items)) {
          for (const [index, child] of schema.items.entries()) {
            if (data[index] === undefined && record(child) && child.default !== undefined)
              data[index] = structuredClone(child.default)
            visit(child, data[index], depth + 1)
          }
        } else for (const item of data) visit(schema.items, item, depth + 1)
      }
      if (Array.isArray(schema.allOf))
        for (const child of schema.allOf) visit(child, data, depth + 1)
      if (record(schema.if) || typeof schema.if === "boolean") {
        const condition = new Validator(
          typeof schema.if === "boolean"
            ? schema.if
            : { definitions: root.definitions, $defs: root.$defs, ...schema.if },
          "7"
        )
        visit(condition.validate(data).valid ? schema.then : schema.else, data, depth + 1)
      }
    } finally {
      ancestors.delete(data)
    }
  }
  visit(root, value, 0)
}
