import fs from "node:fs"
import ts from "typescript"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const raw = path.join(root, "harmony/app/entry/src/main/resources/rawfile")
const source = path.join(root, "dist")
if (!fs.existsSync(path.join(source, "index.html")))
  throw new Error("Build APP_DEPLOYMENT=harmony with an empty APP_BASE_PATH first")
const chunks = fs.readdirSync(path.join(source, "_next/static/chunks"))
if (!chunks.length) throw new Error("Static application chunks are missing")
fs.mkdirSync(raw, { recursive: true })
fs.rmSync(path.join(raw, "web"), { recursive: true, force: true })
fs.cpSync(source, path.join(raw, "web"), { recursive: true })
fs.copyFileSync(path.join(root, "harmony/bootstrap.js"), path.join(raw, "bootstrap.js"))
const localProfile = path.join(root, "harmony/app/build-profile.json5")
const profileFile = fs.existsSync(localProfile) ? localProfile : path.join(root, "harmony/app/build-profile.template.json5")
const { config: profile, error } = ts.readConfigFile(profileFile, (file) => fs.readFileSync(file, "utf8"))
if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"))
const product = profile.app.products.find((entry) => entry.name === "default")
if (!product) throw new Error("Default Harmony build product is missing")
const buildEnvironment = Object.fromEntries(["compileSdkVersion", "targetSdkVersion", "compatibleSdkVersion", "runtimeOS"].map((key) => {
  if (typeof product[key] !== "string") throw new Error("Missing build environment field: " + key)
  return [key, product[key]]
}))
fs.writeFileSync(path.join(raw, "environment-build.json"), JSON.stringify(buildEnvironment))
console.log("Packaged the static application, build environment and document-start bridge")
