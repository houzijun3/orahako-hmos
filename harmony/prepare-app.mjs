import fs from "node:fs"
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
console.log("Packaged the static application and document-start bridge")
