import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"

const repository = "houzijun3/orahako-hmos"
const tag = process.argv[2]
assert(/^hmos-v[\w.-]+$/.test(tag ?? ""), "Supply a Harmony release tag")
const api = (endpoint, body) =>
  execFileSync(
    "gh",
    [
      "api",
      "repos/" + repository + "/" + endpoint,
      ...(body ? ["--method", "POST", "--input", "-"] : []),
    ],
    {
      input: body ? JSON.stringify(body) : undefined,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }
  )
const release = JSON.parse(api("releases/tags/" + encodeURIComponent(tag)))
assert(!release.draft, "Never publish a draft release to the update feed")
const getAsset = (name) => {
  const asset = release.assets.find((entry) => entry.name === name)
  assert(asset, "Missing public release asset: " + name)
  const bytes = execFileSync(
    "gh",
    [
      "api",
      "repos/" + repository + "/releases/assets/" + asset.id,
      "-H",
      "Accept: application/octet-stream",
    ],
    { maxBuffer: 220 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] }
  )
  assert.equal(bytes.length, asset.size)
  return bytes
}
const metadata = JSON.parse(getAsset("harmony-update.json").toString("utf8"))
let tagObject = JSON.parse(api("git/ref/tags/" + encodeURIComponent(tag))).object
while (tagObject.type === "tag") tagObject = JSON.parse(api("git/tags/" + tagObject.sha)).object
assert.equal(tagObject.type, "commit")
assert.equal(
  tagObject.sha,
  metadata.sourceCommit,
  "Release metadata must point to the exact tagged source"
)
assert.equal(metadata.schemaVersion, 1)
assert.equal(metadata.bundleName, "me.uwen.orahako")
assert.equal(tag, "hmos-v" + metadata.versionName)
assert(Number.isSafeInteger(metadata.versionCode) && metadata.versionCode > 0)
assert(/^[a-f0-9]{40}$/.test(metadata.sourceCommit))
assert.equal(metadata.artifact.unsigned, true)
assert(/^[\w.-]+-unsigned\.hap$/.test(metadata.artifact.name))
assert(/^[a-f0-9]{64}$/.test(metadata.artifact.sha256))
assert(metadata.artifact.size > 0 && metadata.artifact.size <= 200 * 1024 * 1024)
const checksum = (bytes) => createHash("sha256").update(bytes).digest("hex")
const sums = getAsset("SHA256SUMS").toString("utf8")
for (const name of [
  metadata.artifact.name,
  "harmony-update.json",
  "SOURCE_COMMIT.txt",
  "orahako-hmos-source.zip",
]) {
  const bytes = getAsset(name)
  assert(
    sums.split(/\r?\n/).includes(checksum(bytes) + "  " + name),
    "Checksum mismatch for " + name
  )
  if (name === "SOURCE_COMMIT.txt")
    assert.equal(bytes.toString("utf8").trim(), metadata.sourceCommit)
  if (name === metadata.artifact.name) {
    assert.equal(bytes.length, metadata.artifact.size)
    assert.equal(checksum(bytes), metadata.artifact.sha256)
  }
}
const downloadUrl = release.assets.find(
  (asset) => asset.name === metadata.artifact.name
).browser_download_url
assert.equal(
  downloadUrl,
  "https://github.com/" + repository + "/releases/download/" + tag + "/" + metadata.artifact.name
)
const body = release.body ?? ""
assert(body.length <= 64 * 1024)
const feed = JSON.stringify({ ...metadata, tag, downloadUrl, body }, null, 2) + "\n"
let previous = null
try {
  previous = JSON.parse(api("git/ref/heads/harmony-updates")).object.sha
} catch (error) {
  if (!String(error.stderr).includes("HTTP 404")) throw error
}
if (previous) {
  const old = JSON.parse(api("contents/latest.json?ref=harmony-updates"))
  const oldText = Buffer.from(old.content, "base64").toString("utf8")
  const oldFeed = JSON.parse(oldText)
  assert(metadata.versionCode >= oldFeed.versionCode, "Refuse an update feed downgrade")
  if (metadata.versionCode === oldFeed.versionCode)
    assert.equal(
      metadata.artifact.sha256,
      oldFeed.artifact.sha256,
      "Published versions are immutable"
    )
  if (oldText === feed) {
    console.log("Update feed already matches " + tag)
    process.exit(0)
  }
}
const tree = JSON.parse(
  api("git/trees", { tree: [{ path: "latest.json", mode: "100644", type: "blob", content: feed }] })
).sha
const commit = JSON.parse(
  api("git/commits", {
    message: "chore(release): publish " + tag + " update feed",
    tree,
    parents: previous ? [previous] : [],
  })
).sha
if (previous)
  execFileSync(
    "gh",
    [
      "api",
      "repos/" + repository + "/git/refs/heads/harmony-updates",
      "--method",
      "PATCH",
      "--input",
      "-",
    ],
    { input: JSON.stringify({ sha: commit, force: false }), stdio: ["pipe", "pipe", "pipe"] }
  )
else api("git/refs", { ref: "refs/heads/harmony-updates", sha: commit })
console.log("Published verified update feed for " + tag + " at " + commit)
