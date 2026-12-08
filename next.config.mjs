import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

import { generateNotices } from "./scripts/generate-oss-notices.mjs"

generateNotices()

const __dirname = dirname(fileURLToPath(import.meta.url))

const pkg = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8"))

let harmonyVersion = ""
let gitHash = "unknown"
try {
  gitHash = execSync("git rev-parse --short HEAD", { cwd: __dirname }).toString().trim()
} catch {
  // git unavailable — keep fallback
}
if (process.env.APP_DEPLOYMENT === "harmony") {
  const provenance = JSON.parse(readFileSync(join(__dirname, "harmony/provenance.json"), "utf8"))
  const { app } = JSON.parse(readFileSync(join(__dirname, "harmony/app/AppScope/app.json5"), "utf8"))
  if (app.versionName !== provenance.harmonyVersion) throw new Error("Harmony versions disagree")
  harmonyVersion = app.versionName
  gitHash = `${provenance.upstreamCommit.slice(0, 7)}-harmony.${harmonyVersion}`
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  distDir: "dist",
  trailingSlash: true,
  // Web 部署到站点 /app 子路径时用 APP_BASE_PATH=/app 构建；
  // Capacitor 打包保持默认空值。
  basePath: process.env.APP_BASE_PATH || "",
  images: {
    unoptimized: true,
  },
  experimental: {
    optimizePackageImports: ["lucide-react", "radix-ui", "@orahako/ui-primitives"],
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
    NEXT_PUBLIC_HARMONY_VERSION: harmonyVersion,
    NEXT_PUBLIC_APP_BASE_PATH: process.env.APP_BASE_PATH || "",
    NEXT_PUBLIC_APP_BUILD: gitHash,
    // 仅 EdgeOne PWA 部署脚本设置；Android/Capacitor 构建保持空值。
    NEXT_PUBLIC_APP_DEPLOYMENT: process.env.APP_DEPLOYMENT || "",
  },
}

export default nextConfig
