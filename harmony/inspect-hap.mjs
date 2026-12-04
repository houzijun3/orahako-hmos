import assert from "node:assert/strict"
import fs from "node:fs"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { unzipSync } from "fflate"

const file = path.resolve(process.argv[2])
const bytes = fs.readFileSync(file)
const files = unzipSync(bytes)
const keys = Object.keys(files)
const text = (name) => new TextDecoder().decode(files[name])
assert(files["ets/modules.abc"], "Missing compiled ArkTS")
assert(files["resources/rawfile/web/index.html"], "Missing static application")
assert(
  text("resources/rawfile/bootstrap.js").includes("__BRIDGE_TOKEN__"),
  "Missing document-start bridge template"
)
assert(
  keys.some((name) => /resources\/rawfile\/web\/_next\/static\/chunks\/.+\.js$/.test(name)),
  "Missing application chunks"
)
assert(
  !keys.some((name) => /\.(?:p12|pfx|pem|cer|csr|jks|keystore|p7b)$/i.test(name)),
  "Signing material must not be packaged"
)
const profile = JSON.parse(text("module.json"))
assert.equal(profile.app.bundleName, "me.uwen.orahako")
const native = JSON.parse(fs.readFileSync(new URL("./app/AppScope/app.json5", import.meta.url), "utf8")).app
assert.equal(profile.app.versionName, native.versionName)
assert.equal(profile.app.versionCode, native.versionCode)
assert(files["resources/rawfile/web/generated/oss-notices.json"], "Missing offline open source notices")
assert(files["resources/rawfile/environment-build.json"], "Missing native build environment metadata")
const buildEnvironment = JSON.parse(text("resources/rawfile/environment-build.json"))
for (const key of ["compileSdkVersion", "targetSdkVersion", "compatibleSdkVersion", "runtimeOS"])
  assert(typeof buildEnvironment[key] === "string" && buildEnvironment[key].length > 0, "Missing build environment: " + key)
const notices = JSON.parse(text("resources/rawfile/web/generated/oss-notices.json"))
assert(notices.packages.length > 100 && notices.packages.every((entry) => entry.texts.length > 0), "Incomplete license catalog")
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist")
function fileNames(directory, relative = "") {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = relative + entry.name
    return entry.isDirectory() ? fileNames(path.join(directory, entry.name), name + "/") : [name]
  })
}
assert.deepEqual(
  keys.filter((name) => name.startsWith("resources/rawfile/web/")).map((name) => name.slice(22)).sort(),
  fileNames(webRoot).sort(),
  "HAP web assets must exactly match the current export, without stale chunks"
)
for (const name of keys.filter((name) => name.startsWith("resources/rawfile/web/"))) {
  assert(Buffer.from(files[name]).equals(fs.readFileSync(path.join(webRoot, name.slice(22)))), "Stale packaged bytes: " + name)
}
const report = {
  artifact: path.basename(file),
  sha256: createHash("sha256").update(bytes).digest("hex"),
  bytes: bytes.length,
  bundleName: profile.app.bundleName,
  targetAPIVersion: profile.app.targetAPIVersion,
  packagedFiles: keys.length,
  webFiles: keys.filter((name) => name.startsWith("resources/rawfile/web/")).length,
  signing: /-unsigned\.hap$/i.test(file) ? "unsigned" : "requires-signature-verification",
  deviceAcceptance: "pending",
}
fs.writeFileSync(
  path.join(path.dirname(file), /-unsigned\.hap$/i.test(file) ? "hap-inspection.json" : "signed-hap-inspection.json"),
  JSON.stringify(report, null, 2) + "\n"
)
console.log(JSON.stringify(report, null, 2))
