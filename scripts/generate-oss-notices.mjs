import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
function licenseFiles(directory, relative = "") {
  return fs
    .readdirSync(path.join(directory, relative), { withFileTypes: true })
    .flatMap((entry) => {
      const name = path.join(relative, entry.name)
      if (entry.isDirectory() && !["node_modules", ".git"].includes(entry.name))
        return licenseFiles(directory, name)
      return entry.isFile() && /^(?:licen[sc]e|copying|notice)(?:$|[._-])/i.test(entry.name)
        ? [name]
        : []
    })
    .sort()
}
export function generateNotices() {
  const localPnpm = path.join(root, "harmony/.tools/web/node_modules/pnpm/bin/pnpm.mjs")
  const output = fs.existsSync(localPnpm)
    ? execFileSync(
        process.execPath,
        [localPnpm, "licenses", "list", "--prod", "--json", "--lockfile-dir", "harmony/toolchain"],
        {
          cwd: root,
          encoding: "utf8",
          maxBuffer: 20 * 1024 * 1024,
        }
      )
    : execFileSync(
        process.platform === "win32" ? "pnpm.cmd" : "pnpm",
        ["licenses", "list", "--prod", "--json", "--lockfile-dir", "harmony/toolchain"],
        {
          cwd: root,
          encoding: "utf8",
          maxBuffer: 20 * 1024 * 1024,
          shell: process.platform === "win32",
        }
      )
  const supplements = JSON.parse(
    fs.readFileSync(path.join(root, "harmony/legal/supplements.json"), "utf8")
  )
  const entries = [
    {
      name: "Orahako (upstream and Harmony port)",
      version: JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version,
      license: "GPL-3.0",
      url: "https://github.com/Youwenqwq/orahako",
      author: "Youwenqwq and contributors; Harmony port by houzijun3",
      texts: [
        { name: "LICENSE", text: fs.readFileSync(path.join(root, "LICENSE"), "utf8") },
        { name: "NOTICE", text: fs.readFileSync(path.join(root, "harmony/NOTICE"), "utf8") },
      ],
    },
  ]
  for (const packages of Object.values(JSON.parse(output)))
    for (const pkg of packages) {
      if (pkg.name.startsWith("@orahako/")) continue
      for (let index = 0; index < pkg.paths.length; index++) {
        const directory = pkg.paths[index]
        const metadata = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"))
        const names = licenseFiles(directory)
        let texts = names.map((name) => ({
          name,
          text: fs.readFileSync(path.join(directory, name), "utf8"),
        }))
        if (!texts.length) {
          const supplement = supplements[metadata.name + "@" + metadata.version]
          if (supplement)
            texts = [
              {
                name: "LICENSE (" + supplement.source + ")",
                text: fs.readFileSync(
                  path.join(root, "harmony/legal/licenses", supplement.file),
                  "utf8"
                ),
              },
            ]
          else if (metadata.name.startsWith("@next/")) {
            const nextLicense = fs.readFileSync(
              path.join(root, "node_modules/next/license.md"),
              "utf8"
            )
            texts = [{ name: "Next.js LICENSE", text: nextLicense }]
          }
        }
        if (!texts.length)
          throw new Error(`Missing license text: ${metadata.name}@${metadata.version}`)
        const repository =
          typeof metadata.repository === "string" ? metadata.repository : metadata.repository?.url
        const source = (metadata.homepage || repository || pkg.homepage || "")
          .replace(/^git\+/, "")
          .replace(/^git:\/\//, "https://")
          .replace(/\.git$/, "")
        const license = typeof metadata.license === "string" ? metadata.license : pkg.license
        if (!license || license === "Unknown")
          throw new Error(`Missing license declaration: ${pkg.name}`)
        entries.push({
          name: metadata.name,
          version: metadata.version,
          license,
          url: /^https?:\/\//.test(source)
            ? source
            : `https://www.npmjs.com/package/${encodeURIComponent(metadata.name)}`,
          author:
            typeof metadata.author === "string"
              ? metadata.author
              : metadata.author?.name || pkg.author || "",
          texts,
        })
      }
    }
  const unique = [
    ...new Map(entries.map((entry) => [`${entry.name}@${entry.version}`, entry])).values(),
  ].sort((a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"))
  const notices = {
    scope:
      "Declared production dependency closure, including transitive packages; not a claim that every package is bundled on every platform.",
    packages: unique,
  }
  fs.mkdirSync(path.join(root, "public/generated"), { recursive: true })
  fs.writeFileSync(
    path.join(root, "public/generated/oss-notices.json"),
    JSON.stringify(notices) + "\n"
  )
  console.log(
    `Generated offline notices for ${unique.length} production dependency versions; ${unique.filter((p) => !p.texts.length).length} packages only ship a license declaration.`
  )
  return notices
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  generateNotices()
