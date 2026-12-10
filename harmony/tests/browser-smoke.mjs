import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "../.tools/web/node_modules/playwright/index.mjs"
import { zipSync, strToU8 } from "fflate"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const webVersion = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version
const { app: nativeApp } = JSON.parse(fs.readFileSync(path.join(root, "harmony/app/AppScope/app.json5"), "utf8"))
const updateVersion = nativeApp.versionName.split(".").map((part, index) => index === 2 ? Number(part) + 1 : part).join(".")
const updateTag = "hmos-v" + updateVersion
const updateArtifactName = "orahako-" + updateVersion + "-unsigned.hap"
const nativeSource = fs.readFileSync(
  path.join(root, "harmony/app/entry/src/main/ets/pages/Index.ets"),
  "utf8"
)
const csp = nativeSource.match(/headerKey: 'Content-Security-Policy', headerValue: "([^"]+)"/)[1]
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ?? chromium.executablePath()
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 412, height: 915 } })
const errors = []
const requests = []
const httpUrls = []
const analyticsPayloads = []
const marketIndex = JSON.parse(fs.readFileSync(path.join(root, "harmony/artifacts/market.json"), "utf8"))
marketIndex.categories = [{ id: "tool", labels: { zh: "测试工具", en: "Test tools" }, icon: "Wrench" }]
marketIndex.plugins[0].repository = "example/harmony-smoke"
marketIndex.plugins.push({ ...marketIndex.plugins[0], id: "org.example.android-only", name: "Android-only fixture", versions: marketIndex.plugins[0].versions.map(release => ({ ...release, platforms: ["android"] })) })
const nativeCapabilitiesInvoked = []
const secure = new Map()
let delayNextHello = false
const capabilities = [
  { id: "native.files", version: 1, methods: ["saveImageToGallery", "exportTextFile"] },
  { id: "native.webview", version: 1, methods: ["initSafeArea", "check"] },
  { id: "native.haptics", version: 1, methods: ["getCapabilities", "perform"] },
]
await context.exposeBinding("nativeMock", async ({ page }, message) => {
  const { service, method, payload } = JSON.parse(message)
  requests.push(`${service}/${method}`)
  if (service === "app") {
    if (method === "hello" && delayNextHello) { delayNextHello = false; await new Promise(resolve => setTimeout(resolve, 10000)) }
    if (method === "getInfo") return { bundleName: "me.uwen.orahako", versionName: nativeApp.versionName, versionCode: nativeApp.versionCode }
    if (method === "getEnvironmentInfo") return {
      collectedAt: "2026-12-04T12:00:00.000Z",
      sections: [
        { id: "system", fields: [
          { key: "osFullName", source: "deviceInfo.osFullName", status: "ok", value: "OpenHarmony-7.0.0.111" },
          { key: "sdkMinorApiVersion", source: "deviceInfo.sdkMinorApiVersion", status: "ok", value: 0 },
          { key: "kernelVersion", source: "deviceInfo.kernelVersion", status: "unsupported", value: null },
        ] },
        { id: "build", fields: [{ key: "buildRootHash", source: "deviceInfo.buildRootHash", status: "ok", value: "a".repeat(160) }] },
        { id: "device", fields: [{ key: "productModel", source: "deviceInfo.productModel", status: "not-provided", value: null }] },
        { id: "app", fields: [{ key: "appDebug", source: "applicationInfo.debug", status: "ok", value: false }] },
        { id: "arkweb", fields: [{ key: "activeWebEngine", source: "WebviewController.getActiveWebEngineVersion", status: "ok", value: "M144 (3)" }] },
      ],
    }
    return method === "hello" ? { bridgeVersion: 1 } : { url: "" }
  }
  if (service === "files") {
    if (method === "downloadHap") {
      await page.evaluate((token) => globalThis.__orahakoReceive({ event: "files:hapProgress", data: { token, phase: "verifying", percent: 100 } }), payload.token)
      return { verified: true }
    }
    if (method === "exportHap") return { saved: true }
    if (method === "cancelHap") return { cancelled: true }
  }
  if (service === "native") {
    if (method === "invoke") nativeCapabilitiesInvoked.push(payload.id)
    if (method === "describe") return { capabilities }
    if (method === "acquire")
      return { id: payload.id, version: 1, token: crypto.randomUUID(), dependencies: [] }
    if (method === "release") return { released: true }
    return payload.method === "getCapabilities"
      ? { hasVibrator: true }
      : { supported: true, performed: true }
  }
  if (service === "secure") {
    if (method === "getItem") return secure.get(payload.key) ?? null
    if (method === "setItem") secure.set(payload.key, payload.value)
    if (method === "removeItem") secure.delete(payload.key)
    return null
  }
  if (service === "http") {
    httpUrls.push(payload.url)
    if (payload.url.includes("/ciallo/app")) analyticsPayloads.push(JSON.parse(Buffer.from(payload.bodyBase64, "base64").toString("utf8")))
    if (payload.url.endsWith("/stats.json") || payload.url.endsWith("/plugins/stats")) return { status: 200, url: payload.url, headers: { "content-type": "application/json" }, bodyBase64: Buffer.from(JSON.stringify({ schemaVersion: 1, updatedAt: "2026-12-10T10:00:00Z", plugins: { "org.example.harmony-hello": { downloadsTotal: 123, downloads7d: 12, downloads30d: 45 } } })).toString("base64") }
    if (payload.url.includes("example/harmony-smoke") && payload.url.endsWith("README.md")) return { status: 200, url: payload.url, headers: { "content-type": "text/plain" }, bodyBase64: Buffer.from("# Harmony README fixture\n\nLoaded through the native bridge.\n\n" + "Long README content for collapse verification.\n\n".repeat(30)).toString("base64") }
    if (payload.url === "https://market.example.test/plugins.json" || payload.url === "https://orahako.welain.com/api/plugins") return { status: 200, url: payload.url, headers: { "content-type": "application/json" }, bodyBase64: Buffer.from(JSON.stringify(marketIndex)).toString("base64") }
    if (payload.url.startsWith("https://raw.githubusercontent.com/houzijun3/orahako-hmos/harmony-updates/latest.json")) return { status: 200, url: payload.url, headers: { "content-type": "application/json" }, bodyBase64: Buffer.from(JSON.stringify({ schemaVersion: 1, bundleName: "me.uwen.orahako", versionName: updateVersion, versionCode: nativeApp.versionCode + 1, sourceCommit: "a".repeat(40), artifact: { name: updateArtifactName, size: 100, sha256: "b".repeat(64), unsigned: true }, tag: updateTag, body: "Harmony update test", downloadUrl: "https://github.com/houzijun3/orahako-hmos/releases/download/" + updateTag + "/" + updateArtifactName })).toString("base64") }
    return {
      status: 200,
      url: payload.url,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from("{}").toString("base64"),
    }
  }
  throw new Error(`Unexpected bridge call ${service}/${method}`)
})
await context.addInitScript({
  content: `
  globalThis.orahakoNative = { postMessage(message) {
    const request = JSON.parse(message)
    globalThis.nativeMock(message).then(value => globalThis.__orahakoReceive({ id: request.id, ok: true, value }),
      error => globalThis.__orahakoReceive({ id: request.id, ok: false, error: { message: error.message } }))
  } };
  ${fs.readFileSync(path.join(root, "harmony/bootstrap.js"), "utf8").replace("__BRIDGE_TOKEN__", "browser-test")}
`,
})
const mime = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
}
await context.route("**/*", async (route) => {
  const url = new URL(route.request().url())
  if (url.origin !== "https://orahako.local") return route.abort()
  let relative = decodeURIComponent(url.pathname).replace(/^\//, "")
  if (!relative || relative.endsWith("/")) relative += "index.html"
  const file = path.resolve(root, "dist", relative)
  if (!file.startsWith(path.join(root, "dist") + path.sep) || !fs.existsSync(file))
    return route.fulfill({ status: 404, body: "Not Found" })
  return route.fulfill({
    status: 200,
    body: fs.readFileSync(file),
    contentType: mime[path.extname(file)] ?? "application/octet-stream",
    headers: { "Content-Security-Policy": csp },
  })
})
try {
  const page = await context.newPage()
  const waitForBoot = async () => {
    await page.waitForFunction(() =>
      JSON.parse(localStorage.getItem("orahako-plugin-recovery") ?? "{}").phase === "ready"
    )
    await page.locator('main[class*="splash"]').waitFor({ state: "hidden" })
  }
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto("https://orahako.local/")
  await page.getByRole("button", { name: "开始设置" }).click()
  await page.getByRole("button", { name: "同意并继续" }).click()
  await page.getByRole("button", { name: "暂不开启" }).click()
  await page.getByRole("button", { name: "确认并继续" }).click()
  await page.getByRole("button", { name: "进入登录" }).click()
  await page.locator("[data-onboarding-wizard]").waitFor({ state: "hidden" })
  await page.locator('input[type="password"]').waitFor()
  await waitForBoot()
  await page.reload()
  await page.locator('input[type="password"]').waitFor()
  await page.locator("[data-onboarding-wizard]").waitFor({ state: "hidden" })
  await waitForBoot()
  assert(analyticsPayloads.some(payload => payload.platform === "harmony" && payload.version === webVersion && payload.harmonyVersion === nativeApp.versionName), "Packaged telemetry includes the exact Harmony and Web versions")
  assert(requests.includes("native/describe"))
  assert(requests.includes("secure/getItem"))
  assert.deepEqual(errors, [])
  fs.mkdirSync(path.join(root, "harmony/test-results"), { recursive: true })
  await page.screenshot({
    path: path.join(root, "harmony/test-results/login-mobile.png"),
    fullPage: true,
  })
  await page.goto("https://orahako.local/?route=about")
  await page.getByRole("button", { name: "开源鸣谢", exact: true }).waitFor()
  assert.equal(await page.locator('a[href="https://github.com/houzijun3/orahako-hmos"]').count(), 1)
  assert.equal(requests.includes("app/getInfo"), false, "No update check before a manual click")
  assert(!requests.includes("native/getSupportedAbis"), "No Android ABI query on Harmony")
  assert(!httpUrls.some(url => url.includes("harmony-updates/latest.json") || url.includes("/api/version")), "No startup update request before a manual click")
  await page.getByRole("button", { name: "检查更新", exact: true }).click()
  await page.getByRole("button", { name: "保存 HAP", exact: true }).waitFor()
  await page.getByRole("button", { name: "保存 HAP", exact: true }).click()
  await page.getByText("HAP 已保存", { exact: false }).waitFor()
  assert(requests.includes("files/downloadHap"))
  assert(requests.includes("files/exportHap"))
  assert(!requests.some((entry) => /install/i.test(entry)))
  for (const width of [412, 1366]) for (const dark of [false, true]) {
    await page.setViewportSize({ width, height: 915 })
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark)
    await page.waitForTimeout(350)
    await page.screenshot({ path: path.join(root, "harmony/test-results/about-" + width + "-" + dark + ".png"), fullPage: true })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.getByRole("button", { name: "开源鸣谢", exact: true }).click()
  await page.getByRole("textbox", { name: "搜索项目或许可证" }).waitFor()
  await page.getByText("react", { exact: true }).waitFor()
  for (const width of [412, 1366]) for (const dark of [false, true]) {
    await page.setViewportSize({ width, height: 915 })
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark)
    await page.waitForTimeout(350)
    await page.screenshot({ path: path.join(root, "harmony/test-results/oss-" + width + "-" + dark + ".png"), fullPage: false })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.getByRole("textbox", { name: "搜索项目或许可证" }).fill("react")
  await page.setViewportSize({ width: 412, height: 915 })
  await page.getByText("react", { exact: true }).click()
  await page.getByRole("dialog").waitFor()
  assert((await page.getByRole("dialog").innerText()).includes("Permission is hereby granted"))
  await page.getByRole("dialog").getByText("Permission is hereby granted", { exact: false }).waitFor()
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(root, "harmony/test-results/oss-license-mobile.png"), fullPage: false })
  assert(!requests.includes("app/getEnvironmentInfo"), "Diagnostics must not collect before visiting Debug")
  await page.goto("https://orahako.local/?route=debug")
  await page.locator('[data-environment-field="osFullName"]').waitFor()
  assert((await page.locator('[data-page="debug"]').innerText()).includes("HarmonyOS"))
  const search = page.getByRole("textbox", { name: "搜索名称、字段或值" })
  await search.fill("sdkMinorApiVersion")
  assert.equal(await page.locator('[data-environment-field="sdkMinorApiVersion"] [data-field-status]').innerText(), "0")
  await search.fill("appDebug")
  assert.equal(await page.locator('[data-environment-field="appDebug"] [data-field-status]').innerText(), "否")
  await search.fill("kernelVersion")
  assert.equal(await page.locator('[data-environment-field="kernelVersion"] [data-field-status]').innerText(), "当前系统不支持")
  await search.fill("no-such-environment-field")
  await page.getByText("没有匹配的环境信息", { exact: true }).waitFor()
  await search.fill("")
  for (const section of ["build", "device", "app", "arkweb", "web"]) {
    await page.locator(`[data-environment-section="${section}"] button`).click()
  }
  for (const width of [412, 1366]) for (const dark of [false, true]) {
    await page.setViewportSize({ width, height: 915 })
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark)
    await page.waitForTimeout(350)
    await page.screenshot({ path: path.join(root, "harmony/test-results/debug-" + width + "-" + dark + ".png"), fullPage: true })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const beforeRefresh = requests.filter((request) => request === "app/getEnvironmentInfo").length
  await page.getByRole("button", { name: "刷新", exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('[data-page="debug"] [role="status"]'))
  assert(requests.filter((request) => request === "app/getEnvironmentInfo").length > beforeRefresh)
  await waitForBoot()
  await page.goto("https://orahako.local/?route=settings")
  await page.getByText("自动", { exact: true }).waitFor()
  await waitForBoot()
  assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN")
  await page.locator("button").filter({ hasText: /^EN$/ }).click()
  await page.waitForFunction(() => document.documentElement.lang === "en")
  for (const width of [360, 412, 1366]) for (const dark of [false, true]) {
    await page.setViewportSize({ width, height: 915 })
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark)
    await page.waitForTimeout(350)
    const row = page.locator("[data-settings-color-mode]")
    await row.waitFor()
    assert(await row.evaluate((node) => [...node.querySelectorAll("button")].every(button => {
      const item = button.getBoundingClientRect()
      const bounds = node.getBoundingClientRect()
      return item.left >= bounds.left - 1 && item.right <= bounds.right + 1
    })))
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: path.join(root, "harmony/test-results/settings-en-" + width + "-" + dark + ".png") })
  }
  await waitForBoot()
  await page.reload()
  await page.getByText("Auto", { exact: true }).waitFor()
  await waitForBoot()
  assert.equal(await page.locator("html").getAttribute("lang"), "en", "Manual language survives reload on a Chinese system")
  await page.getByText("Auto", { exact: true }).click()
  await page.waitForFunction(() => document.documentElement.lang === "zh-CN")
  const setSystemLanguage = async (language) => page.evaluate((language) => {
    Object.defineProperty(navigator, "languages", { configurable: true, get: () => [language] })
    Object.defineProperty(navigator, "language", { configurable: true, get: () => language })
    window.dispatchEvent(new Event("languagechange"))
  }, language)
  await setSystemLanguage("en-US")
  await page.waitForFunction(() => document.documentElement.lang === "en")
  await page.locator("button").filter({ hasText: /^中文$/ }).click()
  await setSystemLanguage("en-US")
  assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN")
  await setSystemLanguage("zh-CN")
  await page.getByText("自动", { exact: true }).click()
  await waitForBoot()
  // A scoped task keeps the real activity panel visible without contacting a school.
  // This ZIP exists only in the browser fixture and is never bundled with the app.
  const probeManifest = { id: "org.example.network-panel-probe", name: "Network panel probe", version: "1.0.0", apiVersion: 1, kind: "feature", entry: "index.js", platforms: ["harmony"], inject: ["http", "ui", "slots"], providerIndependent: true }
  const probeCode = `import { definePlugin } from "@orahako/sdk";
    import { createElement } from "react";
    export default definePlugin({ manifest: ${JSON.stringify(probeManifest)}, inject: ["http", "ui", "slots"],
      apply(ctx) {
        ctx.slots.inject("shell.dock", () => ctx.slots.register({ id: "probe-dock", slot: "shell.dock" }, () => createElement("div", { "data-probe-dock": "", style: { height: 40 } }, "Dock fixture")));
        let task;
        ctx.effect(() => () => task?.cancel());
        ctx.ui.registerPage({ id: "index", route: "network-panel-probe", requiresProvider: false,
          inject: () => ({ start: () => { task?.cancel(); task = ctx.http.activity.beginTask({ label: "Network panel probe", total: 1 }) } })
        }, ({ start }) => createElement("button", { onClick: start }, "Start network probe"));
      } });`
  await page.goto("https://orahako.local/?route=plugins&tab=installed")
  await page.locator("[data-plugin-sideload-trigger]").click()
  await page.locator("[data-plugin-sideload-dialog]").waitFor()
  await page.locator("[data-plugin-sideload-dialog]").getByRole("button", { name: "取消", exact: true }).click()
  await page.locator("[data-plugin-sideload-dialog]").waitFor({ state: "hidden" })
  await page.locator("[data-plugin-sideload-trigger]").click()
  const picker = page.waitForEvent("filechooser")
  await page.locator("[data-plugin-sideload-confirm]").click()
  await (await picker).setFiles({ name: "network-panel-probe.zip", mimeType: "application/zip", buffer: Buffer.from(zipSync({ "manifest.json": strToU8(JSON.stringify(probeManifest)), "index.js": strToU8(probeCode) })) })
  await page.getByText("Network panel probe", { exact: true }).first().waitFor()
  await waitForBoot()
  for (const width of [360, 412, 1366]) {
    await page.setViewportSize({ width, height: 915 })
    await page.locator("[data-probe-dock]").waitFor()
    await page.waitForFunction(() => {
      const nav = document.querySelector("[data-shell-bottom-nav]")?.getBoundingClientRect().height ?? 0
      const dock = document.querySelector("[data-shell-dock]")?.getBoundingClientRect()
      const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--shell-bottom-inset"))
      return dock && Math.abs(inset - nav - dock.height) < 1 && Math.abs(dock.bottom - (innerHeight - nav)) < 1
    })
    await page.screenshot({ path: path.join(root, "harmony/test-results/dock-" + width + ".png") })
  }
  for (const [label, selector] of [["调试", "[data-network-debug-panel]"], ["详细", "[data-network-detailed-bar]"]]) {
    for (const width of [360, 412, 1366]) for (const dark of [false, true]) {
      await page.setViewportSize({ width, height: 915 })
      await page.goto("https://orahako.local/?route=settings-category&category=network-activity")
      await page.locator('[data-slot="toggle-group-item"]').filter({ hasText: new RegExp(`^${label}$`) }).click()
      await page.goto("https://orahako.local/?route=network-panel-probe")
      await waitForBoot()
      await page.getByRole("button", { name: "Start network probe", exact: true }).click()
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark)
      const panel = page.locator(selector)
      await panel.waitFor({ state: "attached" })
      await panel.locator(":scope > div").first().waitFor()
      assert(await panel.evaluate(node => {
        const header = node.closest("[data-shell-header]")
        const bounds = node.getBoundingClientRect()
        const headerBounds = header?.getBoundingClientRect()
        return Boolean(headerBounds) && bounds.left >= -1 && bounds.right <= innerWidth + 1 && Math.abs(bounds.left - headerBounds.left) <= 2 && Math.abs(bounds.right - headerBounds.right) <= 2 && bounds.top >= headerBounds.bottom - 2
      }), "Network panel spans the content width below the header")
      await page.screenshot({ path: path.join(root, `harmony/test-results/network-${label}-${width}-${dark}.png`) })
    }
  }
  await page.goto("https://orahako.local/?route=settings-category&category=network-activity")
  await page.locator('[data-slot="toggle-group-item"]').filter({ hasText: /^简洁$/ }).click()
  await page.goto("https://orahako.local/?route=plugins&tab=installed")
  await page.locator('input[type="file"]').waitFor({ state: "attached" })
  await waitForBoot()
  await page.reload()
  await page.locator('input[type="file"]').waitFor({ state: "attached" })
  await waitForBoot()
  await page.locator('input[type="file"]').setInputFiles(
    path.join(root, "harmony/artifacts/harmony-hello-1.0.0.zip")
  )
  await page.getByText("Harmony 插件验证", { exact: true }).first().waitFor()
  await waitForBoot()
  await page.goto("https://orahako.local/?route=harmony-hello")
  await page.getByText("Harmony 插件已加载", { exact: true }).waitFor()
  await waitForBoot()
  await page.reload()
  await page.getByText("Harmony 插件已加载", { exact: true }).waitFor()
  await waitForBoot()
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.screenshot({
    path: path.join(root, "harmony/test-results/plugin-desktop.png"),
    fullPage: true,
  })
  await page.goto("https://orahako.local/?route=plugins&tab=installed")
  await waitForBoot()
  await page.locator("[data-plugin-settings-trigger]").click()
  await page.locator("#plugin-enable-market").click()
  await page.locator("#plugin-custom-market-url").fill("https://market.example.test/plugins.json")
  await page.getByRole("button", { name: "保存", exact: true }).click()
  await page.goto("https://orahako.local/?route=plugins")
  await waitForBoot()
  assert.equal(await page.locator("[data-plugin-tab-panel]").getAttribute("data-plugin-tab-panel"), "discover")
  for (const width of [360, 1366]) for (const dark of [false, true]) {
    await page.setViewportSize({ width, height: 915 })
    for (const tab of ["discover", "categories"]) {
      await page.goto("https://orahako.local/?route=plugins&tab=" + tab)
      await waitForBoot()
      await page.getByText("Harmony 插件验证", { exact: true }).first().waitFor()
      await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark)
      await page.waitForTimeout(350)
      assert.equal(await page.getByRole("link", { name: "发现", exact: true }).count(), 1)
      assert.equal(await page.getByRole("link", { name: "分类", exact: true }).count(), 1)
      await page.screenshot({ path: path.join(root, "harmony/test-results/market-" + tab + "-" + width + "-" + dark + ".png") })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
  }
  await page.locator("[data-plugin-search-trigger]").click()
  const marketSearch = page.getByPlaceholder("搜索插件名称、简介、作者或分类")
  await marketSearch.fill("no-such-plugin")
  await page.getByText("没有匹配的插件", { exact: true }).waitFor()
  await marketSearch.fill("Harmony")
  await page.getByText("Harmony 插件验证", { exact: true }).first().waitFor()
  await page.getByRole("combobox", { name: "排序方式" }).click()
  await page.getByRole("option", { name: "名称", exact: true }).click()
  await page.getByText("Harmony 插件验证", { exact: true }).first().click()
  await page.locator("[data-detail-readme]").getByRole("heading", { name: "Harmony README fixture" }).waitFor()
  const readme = page.locator("[data-detail-readme]")
  await page.locator("[data-detail-readme-toggle]").waitFor()
  assert.equal(await readme.getAttribute("data-detail-readme-expanded"), "false")
  await page.locator("[data-detail-readme-toggle]").click()
  assert.equal(await readme.getAttribute("data-detail-readme-expanded"), "true")
  await page.locator("[data-detail-readme-toggle]").click()
  assert.equal(await readme.getAttribute("data-detail-readme-expanded"), "false")
  await page.locator('[data-detail-downloads="org.example.harmony-hello"]').waitFor()
  assert(httpUrls.some(url => url.endsWith("/stats.json")), "Market stats use the Harmony native transport")
  assert(httpUrls.some(url => url.includes("example/harmony-smoke") && url.endsWith("README.md")), "README uses the Harmony native transport")
  assert.equal(await page.getByText("Android-only fixture", { exact: true }).count(), 0)
  assert(!nativeCapabilitiesInvoked.includes("native.media-playback"), "Harmony must not invoke unsupported native media playback")
  await page.screenshot({ path: path.join(root, "harmony/test-results/plugin-readme.png") })
  await page.goto("https://orahako.local/?route=about")
  await waitForBoot()
  delayNextHello = true
  await page.reload()
  await page.locator("[data-boot-slow]").waitFor()
  await page.screenshot({ path: path.join(root, "harmony/test-results/slow-boot.png") })
  await page.getByRole("button", { name: "以安全模式启动", exact: true }).click()
  await page.getByRole("button", { name: "开源鸣谢", exact: true }).waitFor()
  await waitForBoot()
  assert.equal(await page.locator("[data-probe-dock]").count(), 0, "Safe mode skips installed external plugins")
  await page.reload()
  await page.getByRole("button", { name: "开源鸣谢", exact: true }).waitFor()
  await waitForBoot()
  await page.locator("[data-probe-dock]").waitFor()
  assert(!httpUrls.some(url => url.includes("/api/proxy") || url.includes("/api/activate")), "Harmony never uses the PWA edge proxy")
  assert.deepEqual(errors, [])
  assert(!nativeCapabilitiesInvoked.includes("native.ota"), "Harmony must never invoke Android OTA")
  const report = {
    runtime: "Chromium with mocked native bridge; not a device test",
    harmonyVersionTelemetry: "pass (mock transport; packaged versions)",
    longReadmeCollapseAndExpand: "pass",
    slowBootSafeModeAndNormalReload: "pass (delayed mock handshake; external plugins skipped and restored)",
    dockBottomInsets: "pass (360/412/1366 px)",
    noPwaEdgeProxyRequests: "pass",
    pluginReadmeAndStatsViaNativeHttp: "pass",
    sideloadWarningBeforePickerAndCancellation: "pass",
    androidOnlyMarketPluginExcluded: "pass",
    unsupportedMediaPlaybackNotInvoked: "pass",
    marketplaceTabsSearchSort: "pass (360/1366 px; light/dark)",
    manualHapDownloadAndExport: "pass (mocked native transport)",
    offlineLicenseCatalogSearchAndModal: "pass",
    environmentDiagnosticsSearchStatusesAndRefresh: "pass (mocked native collector)",
    mobileDesktopLightDark: "pass",
    systemLanguageAndManualPreferencePersistence: "pass",
    narrowEnglishAppearanceLayout: "pass (360/412/1366 px; light/dark)",
    androidOtaNotInvoked: "pass",
    networkPanelsBelowHeader: "pass (360/412/1366 px; detailed/debug; light/dark)",
    offlineStartup: "pass",
    onboarding: "pass",
    loginScreenAfterReload: "pass",
    localZipExecutionAndReload: "pass",
    lazyPluginManagerDirectLoadAndReload: "pass",
    errors,
    bridgeCalls: requests,
  }
  fs.writeFileSync(
    path.join(root, "harmony/test-results/browser-smoke.json"),
    JSON.stringify(report, null, 2)
  )
  console.log(report)
} catch (error) {
  const pages = context.pages()
  if (pages[0]) {
    console.error((await pages[0].locator("body").innerText()).slice(0, 5000))
    await pages[0].screenshot({
      path: path.join(root, "harmony/test-results/browser-failure.png"),
      fullPage: true,
    })
  }
  throw error
} finally {
  await browser.close()
}
