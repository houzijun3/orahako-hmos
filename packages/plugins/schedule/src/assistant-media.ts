import {
  isNativePlatform,
  LocalMediaController,
  type LocalMediaNativeFs,
  type ObservableSource,
} from "@orahako/sdk"

const DB_NAME = "orahako-schedule-media"
const ASSISTANT_KEY = "widget-assistant"

/**
 * Persists the custom schedule widget assistant media via `@orahako/sdk`'s
 * shared `LocalMediaController` (native `mediaFs` on Capacitor, IndexedDB on Web).
 */
export class AssistantMediaController {
  readonly urlSource: ObservableSource<string | null>
  private readonly controller: LocalMediaController

  constructor(nativeFs?: LocalMediaNativeFs) {
    this.controller = new LocalMediaController({
      dbName: DB_NAME,
      fileKey: ASSISTANT_KEY,
      isNative: isNativePlatform,
      nativeFs,
    })
    this.urlSource = this.controller.urlSource
  }

  save(blob: Blob): Promise<string> {
    return this.controller.saveBlob(blob)
  }

  remove(): Promise<void> {
    return this.controller.remove()
  }

  syncToken(token: string, options?: { readonly force?: boolean }): Promise<void> {
    return this.controller.syncToken(token, options)
  }

  dispose(): void {
    this.controller.dispose()
  }
}
