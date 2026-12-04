import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import { unzipSync } from "fflate"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const git = (...args) =>
  execFileSync("git", ["-c", "safe.directory=" + root.replaceAll("\\", "/"), ...args], {
    cwd: root,
    encoding: "utf8",
  }).trim()
assert.equal(
  git("status", "--porcelain"),
  "",
  "Commit and verify the source before packaging a release"
)
const sourceCommit = git("rev-parse", "HEAD")
const app = JSON.parse(
  fs.readFileSync(path.join(root, "harmony/app/AppScope/app.json5"), "utf8")
).app
const web = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version
const tag = "hmos-v" + app.versionName
const name = "orahako-" + web + "-harmony-" + app.versionName + "-unsigned.hap"
const artifact = path.join(root, "harmony/artifacts", name)
const bytes = fs.readFileSync(artifact)
const files = unzipSync(bytes)
const profile = JSON.parse(new TextDecoder().decode(files["module.json"]))
assert.equal(profile.app.versionName, app.versionName)
assert.equal(profile.app.versionCode, app.versionCode)
assert.equal(profile.app.bundleName, "me.uwen.orahako")
assert(
  !Object.keys(files).some((name) => /\.(p12|pfx|pem|cer|p7b|jks|keystore)$/i.test(name)),
  "Unexpected signing material"
)
// The source ZIP is made from the exact committed tree, never from local signing or test folders.
const directory = path.join(root, "harmony/artifacts/release-" + tag)
fs.mkdirSync(directory, { recursive: true })
fs.copyFileSync(artifact, path.join(directory, name))
const hash = (data) => createHash("sha256").update(data).digest("hex")
const metadata = {
  schemaVersion: 1,
  bundleName: app.bundleName,
  versionName: app.versionName,
  versionCode: app.versionCode,
  sourceCommit,
  artifact: { name, size: bytes.length, sha256: hash(bytes), unsigned: true },
}
fs.writeFileSync(
  path.join(directory, "harmony-update.json"),
  JSON.stringify(metadata, null, 2) + "\n"
)
fs.writeFileSync(path.join(directory, "SOURCE_COMMIT.txt"), sourceCommit + "\n")
execFileSync(
  "git",
  [
    "-c",
    "safe.directory=" + root.replaceAll("\\", "/"),
    "archive",
    "--format=zip",
    "--prefix=orahako-hmos/",
    "-o",
    path.join(directory, "orahako-hmos-source.zip"),
    "HEAD",
  ],
  { cwd: root }
)
const entries = [name, "harmony-update.json", "SOURCE_COMMIT.txt", "orahako-hmos-source.zip"]
fs.writeFileSync(
  path.join(directory, "SHA256SUMS"),
  entries
    .map((entry) => hash(fs.readFileSync(path.join(directory, entry))) + "  " + entry)
    .join("\n") + "\n"
)
console.log(JSON.stringify({ tag, sourceCommit, directory, ...metadata.artifact }, null, 2))
