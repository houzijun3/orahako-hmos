#!/usr/bin/env tsx
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { fileURLToPath } from "node:url"
import { parseEnv } from "node:util"

const DEFAULT_ENDPOINT = "https://orahako.welain.com/api/announcement"
const LEVELS = ["info", "warning", "critical"] as const
type AnnouncementLevel = (typeof LEVELS)[number]

interface Announcement {
  id: string
  title: string
  content: string
  level: AnnouncementLevel
  publishedAt: string
  submittedAt?: string
  expireAt?: string
}

function printUsage(): void {
  console.log(`用法:
  pnpm run announce [status]                    查看当前公告与最近历史
  pnpm run announce publish [options]           发布新公告（缺失项交互输入）

选项 (publish):
  --id <id>                    公告 ID（默认 ann-YYYYMMDD-HHmm）
  --title <title>              公告标题
  --level <info|warning|critical>  级别（默认 info）
  --content <text>             公告正文（不传则打开 $EDITOR 编辑）
  --published-at <iso>         生效时间（默认当前时间，支持 ISO 或本地日期时间）
  --expire-at <iso>            过期时间（可选）
  --yes                        跳过发布前二次确认

环境变量与本地凭证（按优先级读取）:
  ORAHAKO_ADMIN_PASSWORD       管理员密码（未配置时交互输入）
  ORAHAKO_ANNOUNCEMENT_URL     公告接口地址（默认 ${DEFAULT_ENDPOINT}）

本地凭证查找顺序（仅填补未设置的项，不覆盖显式环境变量）:
  1. ./.env.local
  2. ./.env
  3. \${XDG_CONFIG_HOME:-~/.config}/orahako/credentials.env`)
}

export interface AnnounceEnvOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  homeDir?: string
}

export function getCredentialFilePaths(options: AnnounceEnvOptions = {}): string[] {
  const cwd = options.cwd ?? process.cwd()
  const env = options.env ?? process.env
  const homeDir = options.homeDir ?? homedir()
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim() || join(homeDir, ".config")
  return [
    join(cwd, ".env.local"),
    join(cwd, ".env"),
    join(xdgConfigHome, "orahako", "credentials.env"),
  ]
}

export function resolveAnnounceConfig(options: AnnounceEnvOptions = {}): {
  password?: string
  endpoint: string
} {
  const env = options.env ?? process.env
  let password = env.ORAHAKO_ADMIN_PASSWORD?.trim() || undefined
  let endpoint = env.ORAHAKO_ANNOUNCEMENT_URL?.trim() || undefined

  if (!password || !endpoint) {
    for (const filePath of getCredentialFilePaths(options)) {
      if (!existsSync(filePath)) continue
      const parsed = parseEnv(readFileSync(filePath, "utf8"))
      if (!password) {
        password = parsed.ORAHAKO_ADMIN_PASSWORD?.trim() || undefined
      }
      if (!endpoint) {
        endpoint = parsed.ORAHAKO_ANNOUNCEMENT_URL?.trim() || undefined
      }
      if (password && endpoint) break
    }
  }

  return {
    ...(password ? { password } : {}),
    endpoint: endpoint || DEFAULT_ENDPOINT,
  }
}

function parseFlags(argv: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (!arg.startsWith("--")) continue
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (!next || next.startsWith("--")) {
      flags[key] = true
    } else {
      flags[key] = next
      i += 1
    }
  }
  return flags
}

function defaultAnnouncementId(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `ann-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
}

function parseIsoTime(input: string, fieldName: string): string {
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${fieldName} 不是有效的时间格式: ${input}`)
  }
  return date.toISOString()
}

function openEditorForContent(): string {
  const editor = process.env.VISUAL || process.env.EDITOR || "vi"
  const dir = mkdtempSync(join(tmpdir(), "orahako-announce-"))
  const filePath = join(dir, "announcement.md")
  writeFileSync(
    filePath,
    "<!-- 在此输入公告正文（支持 Markdown），保存并退出编辑器以继续；留空则取消 -->\n",
    "utf8"
  )
  try {
    const res = spawnSync(editor, [filePath], { stdio: "inherit", shell: true })
    if (res.status !== 0) {
      throw new Error(`编辑器退出异常 (exit ${res.status ?? "unknown"})`)
    }
    const raw = readFileSync(filePath, "utf8")
    return raw.replace(/^<!--[\s\S]*?-->\s*/m, "").trim()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function resolvePassword(
  rl: ReturnType<typeof createInterface>,
  configuredPassword?: string
): Promise<string> {
  if (configuredPassword) return configuredPassword
  const entered = (await rl.question("管理员密码 (ORAHAKO_ADMIN_PASSWORD): ")).trim()
  if (!entered) {
    throw new Error("未提供管理员密码")
  }
  return entered
}

function formatAnnouncement(item: Announcement): string {
  const lines = [
    `[${item.level.toUpperCase()}] ${item.title} (${item.id})`,
    `  发布时间: ${item.publishedAt}${item.expireAt ? ` | 过期时间: ${item.expireAt}` : ""}`,
    `  正文: ${item.content.replace(/\n+/g, " / ")}`,
  ]
  return lines.join("\n")
}

async function handleStatus(endpoint: string, password: string): Promise<void> {
  const headers = { Authorization: `Bearer ${password}` }
  const [currentRes, historyRes] = await Promise.all([
    fetch(endpoint, { headers }),
    fetch(`${endpoint}?history=true`, { headers }),
  ])

  console.log("=== 当前公告 ===")
  if (currentRes.status === 404) {
    console.log("（当前无生效公告）")
  } else if (!currentRes.ok) {
    const body = await currentRes.text()
    throw new Error(`获取当前公告失败 (HTTP ${currentRes.status}): ${body}`)
  } else {
    const current = (await currentRes.json()) as Announcement
    console.log(formatAnnouncement(current))
  }

  console.log("\n=== 最近历史 ===")
  if (!historyRes.ok) {
    console.log(`（获取历史失败: HTTP ${historyRes.status}）`)
    return
  }
  const history = (await historyRes.json()) as { entries?: Announcement[] }
  const entries = history.entries ?? []
  if (entries.length === 0) {
    console.log("（暂无历史公告）")
    return
  }
  for (const item of entries.slice(0, 5)) {
    console.log(formatAnnouncement(item))
  }
}

async function handlePublish(
  endpoint: string,
  password: string,
  flags: Record<string, string | boolean>,
  rl: ReturnType<typeof createInterface>
): Promise<void> {
  const now = new Date()
  const fallbackId = defaultAnnouncementId(now)

  const id =
    typeof flags.id === "string"
      ? flags.id.trim()
      : (await rl.question(`公告 ID [${fallbackId}]: `)).trim() || fallbackId

  const title =
    typeof flags.title === "string" ? flags.title.trim() : (await rl.question("公告标题: ")).trim()
  if (!title) throw new Error("公告标题不能为空")

  const levelRaw =
    typeof flags.level === "string"
      ? flags.level.trim()
      : (await rl.question("级别 (info/warning/critical) [info]: ")).trim() || "info"
  if (!LEVELS.includes(levelRaw as AnnouncementLevel)) {
    throw new Error(`无效级别: ${levelRaw}，可选: ${LEVELS.join(", ")}`)
  }
  const level = levelRaw as AnnouncementLevel

  const publishedAtInput =
    typeof flags["published-at"] === "string"
      ? flags["published-at"].trim()
      : (await rl.question("生效时间（留空立即生效，支持 ISO 或本地时间）: ")).trim()
  const publishedAt = publishedAtInput
    ? parseIsoTime(publishedAtInput, "publishedAt")
    : now.toISOString()

  const expireAtInput =
    typeof flags["expire-at"] === "string"
      ? flags["expire-at"].trim()
      : (await rl.question("过期时间（可选，留空永不过期）: ")).trim()
  const expireAt = expireAtInput ? parseIsoTime(expireAtInput, "expireAt") : undefined

  const content = typeof flags.content === "string" ? flags.content.trim() : openEditorForContent()
  if (!content) {
    throw new Error("公告正文为空，已取消发布")
  }

  const payload = {
    id,
    title,
    content,
    level,
    publishedAt,
    ...(expireAt ? { expireAt } : {}),
  }

  console.log("\n即将发布以下公告:")
  console.log(JSON.stringify(payload, null, 2))

  if (flags.yes !== true) {
    const confirm = (await rl.question("\n确认发布？(y/N): ")).trim().toLowerCase()
    if (confirm !== "y" && confirm !== "yes") {
      console.log("已取消发布。")
      return
    }
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${password}`,
    },
    body: JSON.stringify(payload),
  })

  const text = await res.text()
  if (!res.ok) {
    throw new Error(`发布失败 (HTTP ${res.status}): ${text}`)
  }

  console.log("\n公告发布成功。")
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  if (args.includes("--help") || args.includes("-h")) {
    printUsage()
    return
  }

  const command = args[0] && !args[0].startsWith("--") ? args[0] : "status"
  const flags = parseFlags(args[0] && !args[0].startsWith("--") ? args.slice(1) : args)
  const config = resolveAnnounceConfig()

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const password = await resolvePassword(rl, config.password)
    if (command === "status") {
      await handleStatus(config.endpoint, password)
    } else if (command === "publish") {
      await handlePublish(config.endpoint, password, flags, rl)
    } else {
      printUsage()
      process.exitCode = 1
    }
  } finally {
    rl.close()
  }
}

const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
