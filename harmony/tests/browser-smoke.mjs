import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { fileURLToPath } from "node:url"
import { chromium } from "../.tools/web/node_modules/playwright/index.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const nativeSource = fs.readFileSync(
  path.join(root, "harmony/app/entry/src/main/ets/pages/Index.ets"),
  "utf8"
)
const csp = nativeSource.match(/headerKey: 'Content-Security-Policy', headerValue: "([^"]+)"/)[1]
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ??
  path.join(os.homedir(), "AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe")
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ viewport: { width: 412, height: 915 } })
const errors = []
const requests = []
const secure = new Map()
const capabilities = [
  { id: "native.files", version: 1, methods: ["saveImageToGallery", "exportTextFile"] },
  { id: "native.webview", version: 1, methods: ["initSafeArea", "check"] },
  { id: "native.haptics", version: 1, methods: ["getCapabilities", "perform"] },
]
await context.exposeBinding("nativeMock", async (_, message) => {
  const { service, method, payload } = JSON.parse(message)
  requests.push(`${service}/${method}`)
  if (service === "app") return method === "hello" ? { bridgeVersion: 1 } : { url: "" }
  if (service === "native") {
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
  if (service === "http")
    return {
      status: 200,
      url: payload.url,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from("{}").toString("base64"),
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
  const waitForBoot = () => page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("orahako-plugin-recovery") ?? "{}").phase === "ready"
  )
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
  assert(requests.includes("native/describe"))
  assert(requests.includes("secure/getItem"))
  assert.deepEqual(errors, [])
  fs.mkdirSync(path.join(root, "harmony/test-results"), { recursive: true })
  await page.screenshot({
    path: path.join(root, "harmony/test-results/login-mobile.png"),
    fullPage: true,
  })
  await page.goto("https://orahako.local/?route=plugins")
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
  await page.setViewportSize({ width: 1366, height: 900 })
  await page.screenshot({
    path: path.join(root, "harmony/test-results/plugin-desktop.png"),
    fullPage: true,
  })
  assert.deepEqual(errors, [])
  const report = {
    runtime: "Chromium with mocked native bridge; not a device test",
    offlineStartup: "pass",
    onboarding: "pass",
    loginScreenAfterReload: "pass",
    localZipExecutionAndReload: "pass",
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
