import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const cli = path.resolve(process.argv[2] ?? "")
const hvigor = fs.existsSync(path.join(cli, "tools/hvigor"))
  ? path.join(cli, "tools/hvigor") : path.join(cli, "hvigor")
const app = path.resolve(
  process.argv[3] ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app")
)
const modules = path.join(app, "node_modules/@ohos")
fs.mkdirSync(modules, { recursive: true })
for (const name of ["hvigor", "hvigor-ohos-plugin"]) {
  const target = path.join(hvigor, name)
  if (!fs.existsSync(path.join(target, "package.json")))
    throw new Error("Missing CLI component: " + target)
  const link = path.join(modules, name)
  if (fs.existsSync(link)) {
    if (fs.realpathSync(link).toLowerCase() === fs.realpathSync(target).toLowerCase()) continue
    if (!fs.lstatSync(link).isSymbolicLink()) throw new Error("Unexpected existing Hvigor dependency: " + link)
    fs.unlinkSync(link)
  }
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir")
}
console.log("Linked the Hvigor plugins from the supplied HarmonyOS CLI")
