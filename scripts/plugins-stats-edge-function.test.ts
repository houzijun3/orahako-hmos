import { describe, expect, it } from "vitest"
import {
  onRequestGet as getStats,
  onRequestOptions as optionsStats,
  onRequestPut as putStats,
} from "../website/edge-functions/api/plugins/stats.js"

const statsKey = "plugin-registry:stats:v1"
const registryToken = "registry-sync-secret"

function createMemoryKv() {
  const map = new Map<string, string>()
  return {
    async get(key: string) {
      return map.get(key) ?? null
    },
    async put(key: string, value: string) {
      map.set(key, value)
    },
  }
}

function putRequest(body: string, token = registryToken) {
  return new Request("https://orahako.welain.com/api/plugins/stats", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body,
  })
}

const sampleStats = {
  schemaVersion: 1,
  updatedAt: "2026-12-10T00:15:00.000Z",
  lastCompletedDay: "2026-12-09",
  plugins: {
    "ysu.library-seat": {
      downloadsTotal: 1240,
      downloads7d: 186,
      downloads30d: 620,
    },
  },
}

describe("EdgeOne /api/plugins/stats Edge Function", () => {
  it("authenticates writes, stores compact JSON, and serves cached public stats", async () => {
    const kv = createMemoryKv()
    const env = { STATS_KV: kv, REGISTRY_TOKEN: registryToken }

    expect((await getStats({ env })).status).toBe(404)
    expect((await getStats({ env: {} })).status).toBe(503)

    expect(
      (await putStats({ request: putRequest(JSON.stringify(sampleStats), "bad"), env })).status
    ).toBe(401)
    expect(
      (await putStats({ request: putRequest(JSON.stringify(sampleStats)), env: { STATS_KV: kv } }))
        .status
    ).toBe(403)

    const putRes = await putStats({
      request: putRequest(JSON.stringify(sampleStats, null, 2)),
      env,
    })
    expect(putRes.status).toBe(200)
    expect(await putRes.json()).toEqual({
      ok: true,
      updatedAt: sampleStats.updatedAt,
      plugins: 1,
      bytes: new TextEncoder().encode(JSON.stringify(sampleStats)).byteLength,
    })
    expect(await kv.get(statsKey)).toBe(JSON.stringify(sampleStats))

    const getRes = await getStats({ env })
    expect(getRes.status).toBe(200)
    expect(getRes.headers.get("cache-control")).toBe("public, max-age=300")
    expect(getRes.headers.get("access-control-allow-origin")).toBe("*")
    expect(await getRes.text()).toBe(JSON.stringify(sampleStats))

    const optRes = await optionsStats()
    expect(optRes.headers.get("access-control-allow-methods")).toBe("GET, PUT, OPTIONS")
  })

  it("rejects malformed or invalid stats payloads", async () => {
    const kv = createMemoryKv()
    const env = { STATS_KV: kv, REGISTRY_TOKEN: registryToken }

    expect((await putStats({ request: putRequest("{"), env })).status).toBe(400)
    expect(
      (
        await putStats({
          request: putRequest(JSON.stringify({ ...sampleStats, schemaVersion: 2 })),
          env,
        })
      ).status
    ).toBe(400)
    expect(
      (
        await putStats({
          request: putRequest(JSON.stringify({ ...sampleStats, lastCompletedDay: "bad-day" })),
          env,
        })
      ).status
    ).toBe(400)
    expect(
      (
        await putStats({
          request: putRequest(
            JSON.stringify({
              ...sampleStats,
              plugins: { "a.b": { downloadsTotal: -1, downloads7d: 0, downloads30d: 0 } },
            })
          ),
          env,
        })
      ).status
    ).toBe(400)
    expect(await kv.get(statsKey)).toBeNull()
  })
})
