import fs from '@ohos.file.fs'
import { BusinessError } from '@ohos.base'

export function ensureDirectory(path: string): void {
  try {
    fs.mkdirSync(path, true)
  } catch (error) {
    // HarmonyOS may report EEXIST even when recursive creation was requested.
    // Accept an existing directory, while preserving file conflicts and other errors.
    if ((error as BusinessError).code !== 13900015 || !fs.statSync(path).isDirectory()) throw error
  }
}
