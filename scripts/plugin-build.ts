import { fileURLToPath } from "node:url"
import {
  PLUGIN_TAILWIND_STYLESHEET,
  packPlugin as packPluginWithCli,
  type PackPluginOptions,
  type PackedPlugin,
} from "@orahako/cli"

const HOST_ROOT = fileURLToPath(new URL("..", import.meta.url))

export { PLUGIN_TAILWIND_STYLESHEET, type PackPluginOptions, type PackedPlugin }

export function packPlugin(
  pluginDirectory: string,
  output?: string,
  options: Omit<PackPluginOptions, "hostRoot"> = {}
): Promise<PackedPlugin> {
  return packPluginWithCli(pluginDirectory, output, { ...options, hostRoot: HOST_ROOT })
}
