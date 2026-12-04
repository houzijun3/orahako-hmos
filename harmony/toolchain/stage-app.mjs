import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app")
const destination = path.resolve(process.argv[2] ?? path.join(path.parse(source).root, "CodexBuild/orahako-harmony"))
if (!/^[\x20-\x7e]+$/.test(destination)) throw new Error("Hvigor requires an ASCII build directory")
if (destination === source || destination.startsWith(source + path.sep))
  throw new Error("Use a separate build directory")
// Generated chunks must mirror this build; cp alone would retain old hashes.
const generated = path.resolve(destination, "entry/src/main/resources/rawfile/web")
if (!generated.startsWith(destination + path.sep)) throw new Error("Invalid generated resource directory")
fs.rmSync(generated, { recursive: true, force: true })
fs.cpSync(source, destination, {
  recursive: true,
  filter: (file) => {
    const relative = path.relative(source, file)
    if (relative === "build-profile.json5") {
      const existing = path.join(destination, relative)
      if (fs.existsSync(existing) && /["']?signingConfigs["']?\s*:/.test(fs.readFileSync(existing, "utf8"))) {
        console.log("Preserved the local DevEco signing configuration in the build directory")
        return false
      }
    }
    return !relative
      .split(path.sep)
      .some((part) => ["build", "node_modules", "oh_modules", ".hvigor", ".idea", "signing"].includes(part))
  },
})
console.log(destination)
