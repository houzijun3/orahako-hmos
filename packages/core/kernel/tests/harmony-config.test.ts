import { afterEach, expect, it, vi } from "vitest"
import { validatePluginConfig } from "../src/config"

afterEach(() => vi.unstubAllGlobals())

it("preserves draft-07 config defaults without permitting code generation", () => {
  const schema = {
    type: "object",
    definitions: {
      nested: { type: "object", properties: { enabled: { type: "boolean", default: true } } },
    },
    properties: {
      name: { type: "string", default: "Harmony" },
      nested: { $ref: "#/definitions/nested", default: {} },
      tuple: { type: "array", items: [{ type: "number", default: 7 }], default: [] },
      mode: { type: "string", default: "native" },
    },
    if: { properties: { mode: { const: "native" } } },
    then: { properties: { retries: { type: "number", default: 2 } } },
    allOf: [{ properties: { timeout: { type: "number", default: 30 } } }],
    required: ["name", "nested"],
  }
  const expected = validatePluginConfig({ id: "test.config", configSchema: schema })
  vi.stubGlobal("__orahakoHarmony", { protocolVersion: 1 })
  vi.stubGlobal("Function", function () {
    throw new Error("CSP blocks eval")
  })
  const result = validatePluginConfig({ id: "test.config", configSchema: schema })
  expect(result).toEqual(expected)
  expect(result).toEqual({
    name: "Harmony",
    nested: { enabled: true },
    tuple: [7],
    mode: "native",
    retries: 2,
    timeout: 30,
  })
  expect(schema).not.toHaveProperty("__absolute_uri__")
})

it("rejects invalid external configuration and leaves caller data untouched", () => {
  vi.stubGlobal("__orahakoHarmony", { protocolVersion: 1 })
  const schema = {
    type: "object",
    properties: { count: { type: "integer", minimum: 1, default: 2 } },
    additionalProperties: false,
  }
  expect(() =>
    validatePluginConfig({ id: "test.config", configSchema: schema }, { count: 0 })
  ).toThrow(/Invalid config/)
  expect(() =>
    validatePluginConfig({ id: "test.config", configSchema: schema }, { count: "2" })
  ).toThrow(/Invalid config/)
  const original = {}
  expect(validatePluginConfig({ id: "test.config", configSchema: schema }, original)).toEqual({
    count: 2,
  })
  expect(original).toEqual({})
})
