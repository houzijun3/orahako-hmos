#!/usr/bin/env node
import { readFile } from "node:fs/promises"
import process from "node:process"
import { inspectPluginArchive, verifyMarketIndexAgainstPackages } from "./market"
import { packPlugin } from "./pack"

const USAGE = `Usage: orahako <command> [options]

Commands:
  pack <plugin-directory> [output.zip] [--strict]
      Validate, bundle, and package an API v1 plugin ZIP
  inspect <plugin.zip>
      Print validated manifest and canonical releaseMetadata from a plugin ZIP
  verify-market <index.json> <plugin.zip...> [--allow-missing]
      Verify marketplace index release entries match the packaged ZIP manifests
`

function parseFlags(args: string[]): { flags: Set<string>; positional: string[] } {
  const flags = new Set<string>()
  const positional: string[] = []
  for (const arg of args) {
    if (arg.startsWith("--")) flags.add(arg)
    else positional.push(arg)
  }
  return { flags, positional }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)

  if (!command || command === "-h" || command === "--help") {
    console.log(USAGE)
    return
  }

  const { flags, positional } = parseFlags(rest)

  if (command === "pack") {
    const [directory, output] = positional
    if (!directory) {
      console.error(USAGE)
      process.exitCode = 1
      return
    }
    const packed = await packPlugin(directory, output, { strict: flags.has("--strict") })
    for (const warning of packed.warnings) {
      console.warn(`[orahako pack] warning: ${warning}`)
    }
    console.log(JSON.stringify(packed, null, 2))
    return
  }

  if (command === "inspect") {
    const [zipPath] = positional
    if (!zipPath) {
      console.error(USAGE)
      process.exitCode = 1
      return
    }
    const inspected = await inspectPluginArchive(zipPath)
    console.log(JSON.stringify(inspected, null, 2))
    return
  }

  if (command === "verify-market") {
    const [indexPath, ...zipPaths] = positional
    if (!indexPath || zipPaths.length === 0) {
      console.error(USAGE)
      process.exitCode = 1
      return
    }
    const rawIndex: unknown = JSON.parse(await readFile(indexPath, "utf8"))
    const result = await verifyMarketIndexAgainstPackages(rawIndex, zipPaths, {
      requirePresent: !flags.has("--allow-missing"),
    })
    if (result.issues.length > 0) {
      for (const issue of result.issues) {
        console.error(
          `[orahako verify-market] ${issue.id}@${issue.version} (${issue.source}): ${issue.message}`
        )
      }
      process.exitCode = 1
      return
    }
    console.log(JSON.stringify({ checked: result.checked, issues: [] }, null, 2))
    return
  }

  console.error(USAGE)
  process.exitCode = 1
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
