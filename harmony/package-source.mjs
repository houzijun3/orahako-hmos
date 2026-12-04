import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { zipSync, unzipSync } from "fflate"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const files = execFileSync("git", ["-c", `safe.directory=${root.replaceAll("\\", "/")}`,
  "ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8" })
  .split("\0").filter(Boolean)
const entries = {}
for (const file of files) {
  if (/(?:^|\/)(?:\.git|\.idea|\.agents|\.codex|node_modules|oh_modules|signing)(?:\/|$)/.test(file) ||
      /\.(?:p12|pfx|pem|cer|csr|p7b|jks|keystore|hap)$/i.test(file) ||
      /(?:^|\/)local\.properties$/.test(file) || /^\.env(?:\.|$)/.test(file)) continue
  const absolute = path.resolve(root, file)
  if (!absolute.startsWith(root + path.sep)) throw new Error("Invalid source path")
  if (fs.existsSync(absolute) && fs.lstatSync(absolute).isFile()) entries[file] = fs.readFileSync(absolute)
}
for (const required of ["LICENSE", "harmony/NOTICE", "harmony/README.md", "harmony/DEVECO.md", "harmony/app/build-profile.template.json5", "harmony/provenance.json", "harmony/toolchain/pnpm-lock.yaml"])
  if (!entries[required]) throw new Error(`Missing source: ${required}`)
const bytes = zipSync(entries, { level: 6 })
if (Object.keys(unzipSync(bytes)).length !== Object.keys(entries).length) throw new Error("Archive validation failed")
const webVersion = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version
const hapVersion = JSON.parse(fs.readFileSync(path.join(root, "harmony/app/AppScope/app.json5"), "utf8")).app.versionName
const artifact = `orahako-${webVersion}-harmony-${hapVersion}-source.zip`
fs.mkdirSync(path.join(root, "harmony/artifacts"), { recursive: true })
fs.writeFileSync(path.join(root, "harmony/artifacts", artifact), bytes)
const report = { artifact, files: Object.keys(entries).length, bytes: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"), signingMaterial: "excluded" }
fs.writeFileSync(path.join(root, "harmony/artifacts/source-inspection.json"), JSON.stringify(report, null, 2) + "\n")
console.log(report)
