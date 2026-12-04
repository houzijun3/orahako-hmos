import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { performance } from "node:perf_hooks"
import { fileURLToPath } from "node:url"
import { validatePluginConfig } from "../packages/core/kernel/src/config.ts"
import {
  beginPluginBoot,
  finishPluginBoot,
  markPluginStarted,
  resetPluginRecovery,
} from "../packages/core/kernel/src/recovery.ts"
import { Context, defineStore, PLUGIN_SERVICE_SCOPE } from "@orahako/sdk"
import type { PluginManifest } from "@orahako/sdk"
import type { Course } from "@orahako/academic-sdk"
import {
  resolveSchedulePatches,
  type SchedulePatch,
} from "../packages/edu/kit/src/schedule-patches.ts"
import { parseTables } from "../packages/plugins/ysu-provider/src/protocol/table.ts"
import { HttpActivityRecorder } from "../packages/runtime/http/src/activity.ts"
import { NavigationRuntimeService } from "../packages/runtime/router/src/navigation.ts"
import { PluginSlotRegistry } from "../packages/runtime/slots/src/registry.ts"
import { AppearanceRegistry } from "../packages/runtime/ui/src/appearance.ts"
import { PluginUIRegistry } from "../packages/runtime/ui/src/index.ts"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

interface MetricResult {
  id: string
  name: string
  unit: string
  value: number
  score: number
  weight: number
}

interface DimensionResult {
  id: string
  name: string
  weight: number
  score: number
  metrics: MetricResult[]
}

interface PerfReport {
  timestamp: string
  totalScore: number
  grade: string
  dimensions: DimensionResult[]
}

/** Piece-wise linear score for "lower is better" metrics. */
function scoreLowerBetter(value: number, t100: number, t60: number, t0: number): number {
  if (value <= t100) return 100
  if (value >= t0) return 0
  if (value <= t60) {
    return 60 + 40 * ((t60 - value) / (t60 - t100))
  }
  return 60 * ((t0 - value) / (t0 - t60))
}

function round(n: number, digits = 1): number {
  const f = 10 ** digits
  return Math.round(n * f) / f
}

function gradeOf(score: number): string {
  if (score >= 90) return "S"
  if (score >= 80) return "A"
  if (score >= 65) return "B"
  if (score >= 50) return "C"
  return "D"
}

function measureDimensionA(): DimensionResult {
  const chunksDir = join(ROOT, "dist/_next/static/chunks")
  const indexHtmlPath = join(ROOT, "dist/index.html")
  let initRawKB = 0
  let maxRawKB = 0

  if (existsSync(chunksDir) && existsSync(indexHtmlPath)) {
    const html = readFileSync(indexHtmlPath, "utf8")
    for (const file of readdirSync(chunksDir)) {
      if (!file.endsWith(".js")) continue
      const sizeKB = statSync(join(chunksDir, file)).size / 1024
      if (sizeKB > maxRawKB) maxRawKB = sizeKB
      if (html.includes(file)) initRawKB += sizeKB
    }
  }

  const pwaPackPath = join(ROOT, "dist/pwa-shell.pack")
  const pwaPackKB = existsSync(pwaPackPath) ? statSync(pwaPackPath).size / 1024 : 0

  const buildGradlePath = join(ROOT, "android/app/build.gradle")
  const gradleText = existsSync(buildGradlePath) ? readFileSync(buildGradlePath, "utf8") : ""
  const apkExcludesPack =
    gradleText.includes("pwa-shell.pack") && gradleText.includes("ignoreAssetsPattern")
  const androidPackPath = join(ROOT, "android/app/src/main/assets/public/pwa-shell.pack")
  const androidRedundantKB = apkExcludesPack
    ? 0
    : existsSync(androidPackPath)
      ? statSync(androidPackPath).size / 1024
      : pwaPackKB

  const metrics: MetricResult[] = [
    {
      id: "A1",
      name: "首屏直载 JS (Raw)",
      unit: "KiB",
      value: round(initRawKB),
      score: round(scoreLowerBetter(initRawKB, 480, 750, 1200)),
      weight: 0.35,
    },
    {
      id: "A2",
      name: "最大单 JS Chunk (Raw)",
      unit: "KiB",
      value: round(maxRawKB),
      score: round(scoreLowerBetter(maxRawKB, 450, 900, 1650)),
      weight: 0.3,
    },
    {
      id: "A3",
      name: "pwa-shell.pack 体积",
      unit: "KiB",
      value: round(pwaPackKB),
      score: round(scoreLowerBetter(pwaPackKB, 900, 1200, 1600)),
      weight: 0.15,
    },
    {
      id: "A4",
      name: "Android APK 冗余 PWA 体积",
      unit: "KiB",
      value: round(androidRedundantKB),
      score: round(scoreLowerBetter(androidRedundantKB, 0, 100, 1000)),
      weight: 0.2,
    },
  ]

  const score = round(metrics.reduce((sum, m) => sum + m.score * m.weight, 0))
  return { id: "A", name: "启动执行包体与分发冗余", weight: 0.2, score, metrics }
}

function fakeManifest(id: string): PluginManifest {
  return {
    apiVersion: 1,
    id,
    name: id,
    version: "1.0.0",
    entry: "index.js",
  } as unknown as PluginManifest
}

function measureDimensionB(): DimensionResult {
  // B1: 45 plugins x 3 validation passes (simulating constructor + register + start)
  const schemas = Array.from({ length: 45 }, (_, i) => ({
    id: `plugin-${i}`,
    configSchema: {
      type: "object",
      properties: {
        enabled: { type: "boolean", default: true },
        timeout: { type: "number", default: 3000 + i },
        endpoint: { type: "string", default: `https://example.com/${i}` },
      },
    },
  }))
  const t0 = performance.now()
  for (let pass = 0; pass < 3; pass++) {
    for (const s of schemas) {
      validatePluginConfig(s, {})
    }
  }
  const validateMs = performance.now() - t0

  // B2: 45 plugins boot recovery localStorage I/O count
  let storageReads = 0
  let storageWrites = 0
  const mem = new Map<string, string>()
  const prevLS = globalThis.localStorage
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem(k: string) {
        storageReads++
        return mem.get(k) ?? null
      },
      setItem(k: string, v: string) {
        storageWrites++
        mem.set(k, v)
      },
      removeItem(k: string) {
        mem.delete(k)
      },
    },
  })
  resetPluginRecovery()
  storageReads = 0
  storageWrites = 0
  beginPluginBoot("perf-test-build")
  for (let i = 0; i < 45; i++) {
    markPluginStarted(`plugin-${i}`)
  }
  finishPluginBoot()
  const totalRecoveryIo = storageReads + storageWrites
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prevLS })

  // B3: PluginUIRegistry publish count during 45 page + nav registrations
  const ctx = new Context()
  const ui = new PluginUIRegistry()
  let uiPublishes = 0
  ui.state.subscribe(() => {
    uiPublishes++
  })
  const doRegistrations = () => {
    for (let i = 0; i < 45; i++) {
      const scoped = ui[PLUGIN_SERVICE_SCOPE](ctx, fakeManifest(`plugin-${i}`))
      scoped.registerPage({
        id: "main",
        route: `/p-${i}`,
        title: `Page ${i}`,
        component: () => null,
      })
      scoped.registerNavigation({
        id: "nav",
        page: "main",
        title: `Nav ${i}`,
        scope: "app",
        order: i,
      } as never)
    }
  }
  doRegistrations()

  const metrics: MetricResult[] = [
    {
      id: "B1",
      name: "45 插件 3 轮配置校验耗时",
      unit: "ms",
      value: round(validateMs, 2),
      score: round(scoreLowerBetter(validateMs, 3, 15, 60)),
      weight: 0.35,
    },
    {
      id: "B2",
      name: "引导期同步 localStorage 读写次数",
      unit: "次",
      value: totalRecoveryIo,
      score: round(scoreLowerBetter(totalRecoveryIo, 4, 15, 90)),
      weight: 0.35,
    },
    {
      id: "B3",
      name: "45 插件注册触发 UI publish 次数",
      unit: "次",
      value: uiPublishes,
      score: round(scoreLowerBetter(uiPublishes, 2, 20, 90)),
      weight: 0.3,
    },
  ]

  const score = round(metrics.reduce((sum, m) => sum + m.score * m.weight, 0))
  return { id: "B", name: "冷启动与内核引导效率", weight: 0.3, score, metrics }
}

function measureDimensionC(): DimensionResult {
  // C1: PluginSlotRegistry.select throughput (60 contributions, 10,000 queries)
  const ctx = new Context()
  const slots = new PluginSlotRegistry()
  const coreSlots = slots[PLUGIN_SERVICE_SCOPE](ctx, fakeManifest("core"))
  for (let s = 0; s < 6; s++) {
    const slotName = `slot.${s}` as never
    coreSlots.declare({ name: slotName, kind: "list" })
    for (let c = 0; c < 10; c++) {
      const pluginSlots = slots[PLUGIN_SERVICE_SCOPE](ctx, fakeManifest(`plugin-${c}`))
      pluginSlots.register({
        slot: slotName,
        id: `item-${s}-${c}`,
        order: 10 - c,
        component: () => null,
      } as never)
    }
  }
  const tSlot0 = performance.now()
  for (let i = 0; i < 10_000; i++) {
    slots.select(`slot.${i % 6}` as never)
  }
  const slotSelectMs = performance.now() - tSlot0

  // C2: NavigationRuntimeService forScope + resolve throughput (1,000 queries)
  const ui = new PluginUIRegistry()
  for (let i = 0; i < 30; i++) {
    const scoped = ui[PLUGIN_SERVICE_SCOPE](ctx, fakeManifest(`plugin-${i}`))
    scoped.registerPage({
      id: "main",
      route: `/route-${i}`,
      title: `Page ${i}`,
      component: () => null,
    })
    if (i < 20) {
      scoped.registerNavigation({
        id: "nav",
        page: "main",
        title: `Nav ${i}`,
        scope: i % 2 === 0 ? "app" : "plugin",
        order: 20 - i,
      } as never)
    }
  }
  const nav = new NavigationRuntimeService(ui)
  const tNav0 = performance.now()
  for (let i = 0; i < 1000; i++) {
    nav.forScope("app")
    nav.resolve(`/route-${i % 30}`)
  }
  const navMs = performance.now() - tNav0

  // C3: AppearanceRegistry redundant publish in fixed light mode when system theme flips 5 times
  let mediaListener: ((e: { matches: boolean }) => void) | undefined
  const prevWindow = (globalThis as Record<string, unknown>).window
  ;(globalThis as Record<string, unknown>).window = {
    matchMedia: () => ({
      matches: false,
      addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => {
        mediaListener = fn
      },
      removeEventListener: () => {},
    }),
  }
  const appearance = new AppearanceRegistry()
  appearance.setColorMode("light")
  let redundantPublishes = 0
  appearance.state.subscribe(() => {
    redundantPublishes++
  })
  for (let i = 0; i < 5; i++) {
    mediaListener?.({ matches: i % 2 === 0 })
  }
  appearance.dispose()
  if (prevWindow === undefined) {
    delete (globalThis as Record<string, unknown>).window
  } else {
    ;(globalThis as Record<string, unknown>).window = prevWindow
  }

  const metrics: MetricResult[] = [
    {
      id: "C1",
      name: "SlotRegistry.select 10k 次查询耗时",
      unit: "ms",
      value: round(slotSelectMs, 2),
      score: round(scoreLowerBetter(slotSelectMs, 1.5, 6, 25)),
      weight: 0.35,
    },
    {
      id: "C2",
      name: "Navigation 1k 次 forScope+resolve 耗时",
      unit: "ms",
      value: round(navMs, 2),
      score: round(scoreLowerBetter(navMs, 2, 12, 50)),
      weight: 0.35,
    },
    {
      id: "C3",
      name: "固定主题下系统配色变化冗余广播次数",
      unit: "次",
      value: redundantPublishes,
      score: round(scoreLowerBetter(redundantPublishes, 0, 1, 5)),
      weight: 0.3,
    },
  ]

  const score = round(metrics.reduce((sum, m) => sum + m.score * m.weight, 0))
  return { id: "C", name: "渲染与交互响应效率", weight: 0.25, score, metrics }
}

async function measureDimensionD(): Promise<DimensionResult> {
  // D1: defineStore 20 rapid updates -> actual storage.setItem count
  let setItemCount = 0
  const backend = {
    async getItem() {
      return null
    },
    async setItem() {
      setItemCount++
    },
    async removeItem() {},
  }
  const storageService = {
    local: backend,
    secure: backend,
    namespace: () => backend,
  }
  const storeDef = defineStore({
    init: () => ({ count: 0 }),
    persist: { key: "perf-test", mode: "local" },
    actions: {
      inc(ctx) {
        ctx.set((s) => ({ count: s.count + 1 }))
      },
    },
  })
  const store = storeDef.create(storageService as never)
  for (let i = 0; i < 20; i++) {
    store.actions.inc()
  }
  await new Promise((r) => setTimeout(r, 250))
  store.dispose()

  // D2: HttpActivityRecorder 200 chunk reports -> subscriber notifications
  const recorder = new HttpActivityRecorder()
  let activityNotifies = 0
  recorder.state.subscribe(() => {
    activityNotifies++
  })
  const task = recorder.beginTask({ label: "plugin.zip", total: 1 })
  for (let i = 1; i <= 200; i++) {
    task.reportBytes(i * 10_000, 2_000_000)
  }
  task.report("ok")

  // D3: edu/kit full-term schedule expansion (40 courses x 20 weeks + 10 patches)
  const courses: Course[] = Array.from({ length: 40 }, (_, i) => ({
    id: `c-${i}`,
    name: `Course ${i}`,
    teacher: `Teacher ${i % 10}`,
    location: `Room ${100 + i}`,
    weekDay: (i % 5) + 1,
    startSection: (i % 5) * 2 + 1,
    endSection: (i % 5) * 2 + 2,
    weeks: "1-20周",
    weekList: Array.from({ length: 20 }, (_, w) => w + 1),
  }))
  const patches: SchedulePatch[] = Array.from({ length: 10 }, (_, i) => ({
    id: `patch-${i}`,
    kind: "day",
    enabled: true,
    dependsOn: [],
    createdAt: `2026-09-01T00:00:${String(i).padStart(2, "0")}Z`,
    label: `Holiday ${i}`,
    date: `2026-09-${String(10 + i).padStart(2, "0")}`,
    mode: "clear",
  })) as unknown as SchedulePatch[]
  // Warm up once
  resolveSchedulePatches(courses, "2026-09-01", 20, patches)
  const tSched0 = performance.now()
  for (let i = 0; i < 5; i++) {
    resolveSchedulePatches(courses, "2026-09-01", 20, patches)
  }
  const schedMs = (performance.now() - tSched0) / 5

  // D4: ysu-provider parseTables on 150KB HTML with heavy script/style boilerplate
  const scriptNoise = `<script>${"var x = 'abcdef0123456789';\n".repeat(3500)}</script>`
  const styleNoise = `<style>${".cls { color: #333; margin: 4px; }\n".repeat(1200)}</style>`
  const rows = Array.from(
    { length: 80 },
    (_, i) =>
      `<tr><td>${i + 1}</td><td>Course ${i}</td><td><span class="tag">必修</span></td><td>90</td></tr>`
  ).join("")
  const html = `<html><head>${styleNoise}${scriptNoise}</head><body><div class="nav">${"<a href='#'>link</a>".repeat(200)}</div><table><tr><th>#</th><th>Name</th><th>Type</th><th>Score</th></tr>${rows}</table></body></html>`
  parseTables(html) // warm up
  const tHtml0 = performance.now()
  for (let i = 0; i < 5; i++) {
    parseTables(html)
  }
  const htmlMs = (performance.now() - tHtml0) / 5

  const metrics: MetricResult[] = [
    {
      id: "D1",
      name: "Store 20 次连写触发落盘次数",
      unit: "次",
      value: setItemCount,
      score: round(scoreLowerBetter(setItemCount, 1, 4, 20)),
      weight: 0.25,
    },
    {
      id: "D2",
      name: "200 次下载 chunk 触发 UI 广播次数",
      unit: "次",
      value: activityNotifies,
      score: round(scoreLowerBetter(activityNotifies, 12, 40, 180)),
      weight: 0.25,
    },
    {
      id: "D3",
      name: "全学期课表展开+10 Patch 耗时",
      unit: "ms",
      value: round(schedMs, 2),
      score: round(scoreLowerBetter(schedMs, 4, 15, 60)),
      weight: 0.25,
    },
    {
      id: "D4",
      name: "150KB 教务 HTML 表格解析耗时",
      unit: "ms",
      value: round(htmlMs, 2),
      score: round(scoreLowerBetter(htmlMs, 3, 12, 50)),
      weight: 0.25,
    },
  ]

  const score = round(metrics.reduce((sum, m) => sum + m.score * m.weight, 0))
  return { id: "D", name: "存储、查询与核心算法吞吐", weight: 0.25, score, metrics }
}

function printReport(report: PerfReport, baseline?: PerfReport): void {
  const bDimMap = new Map(baseline?.dimensions.map((d) => [d.id, d]))
  const bMetMap = new Map(baseline?.dimensions.flatMap((d) => d.metrics.map((m) => [m.id, m])))

  console.log(`\n=== Orahako Performance Index (OPI) ===`)
  if (baseline) {
    const delta = round(report.totalScore - baseline.totalScore)
    const sign = delta >= 0 ? "+" : ""
    console.log(
      `总分: ${baseline.totalScore} (${baseline.grade}) -> ${report.totalScore} (${report.grade}) [${sign}${delta}]\n`
    )
  } else {
    console.log(`总分: ${report.totalScore} / 100 (${report.grade})\n`)
  }

  for (const dim of report.dimensions) {
    const bDim = bDimMap.get(dim.id)
    const dimDelta = bDim
      ? ` (基线 ${bDim.score} -> ${dim.score}, ${dim.score - bDim.score >= 0 ? "+" : ""}${round(dim.score - bDim.score)})`
      : ""
    console.log(
      `[${dim.id}] ${dim.name} (权重 ${Math.round(dim.weight * 100)}%): ${dim.score}${dimDelta}`
    )
    for (const m of dim.metrics) {
      const bm = bMetMap.get(m.id)
      const cmp = bm
        ? ` | 基线: ${bm.value}${m.unit} (${bm.score}分) -> ${m.value}${m.unit} (${m.score}分)`
        : ` | 实测: ${m.value}${m.unit} (${m.score}分)`
      console.log(`  - ${m.id} ${m.name}${cmp}`)
    }
  }
  console.log("")
}

async function main() {
  const args = process.argv.slice(2)
  const saveIdx = args.indexOf("--save")
  const compareIdx = args.indexOf("--compare")
  const savePath = saveIdx >= 0 ? args[saveIdx + 1] : undefined
  const comparePath = compareIdx >= 0 ? args[compareIdx + 1] : undefined

  const dimensions: DimensionResult[] = [
    measureDimensionA(),
    measureDimensionB(),
    measureDimensionC(),
    await measureDimensionD(),
  ]
  const totalScore = round(dimensions.reduce((sum, d) => sum + d.score * d.weight, 0))
  const report: PerfReport = {
    timestamp: new Date().toISOString(),
    totalScore,
    grade: gradeOf(totalScore),
    dimensions,
  }

  let baseline: PerfReport | undefined
  if (comparePath && existsSync(comparePath)) {
    baseline = JSON.parse(readFileSync(comparePath, "utf8")) as PerfReport
  }

  printReport(report, baseline)

  if (savePath) {
    mkdirSync(dirname(savePath), { recursive: true })
    writeFileSync(savePath, `${JSON.stringify(report, null, 2)}\n`, "utf8")
    console.log(`已保存基线至: ${savePath}`)
  }
}

await main()
