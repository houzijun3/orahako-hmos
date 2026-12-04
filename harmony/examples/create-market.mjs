import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const file = path.join(root, "artifacts/harmony-hello-1.0.0.zip")
const bytes = fs.readFileSync(file)
const index = {
  schemaVersion: 1,
  updatedAt: new Date().toISOString(),
  plugins: [{
    id: "org.example.harmony-hello",
    name: "Harmony 插件验证",
    summary: "验证 Harmony ESM 插件安装、执行与重启恢复",
    author: "Orahako Harmony port",
    trust: "unreviewed",
    categories: ["tool"],
    versions: [{
      apiVersion: 1, version: "1.0.0", platforms: ["harmony"],
      zipUrl: path.basename(file),
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length, publishedAt: new Date().toISOString(),
    }],
  }],
}
fs.writeFileSync(path.join(root, "artifacts/market.json"), JSON.stringify(index, null, 2) + "\n")
console.log("Generated harmony/artifacts/market.json")
