import { platformFetch } from "@orahako/sdk"
import type { PluginKeyValueStorage } from "@orahako/sdk"
import type {
  AnalyticsTrackOptions,
  AnalyticsTrackResult,
  PluginAnalyticsService,
} from "./contract"

export const DEFAULT_DEDUPE_STORAGE_PREFIX = "dedupe"

const OUTBOX_CAPACITY = 200

type AnalyticsPayload = Readonly<Record<string, unknown>>

interface AnalyticsSendOutcome {
  readonly result: AnalyticsTrackResult
  readonly retryable: boolean
}

function launchIdOf(payload: AnalyticsPayload): string | null {
  return typeof payload.launchId === "string" && payload.launchId.length > 0
    ? payload.launchId
    : null
}

function parseOutbox(raw: string | null): AnalyticsPayload[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is AnalyticsPayload =>
        typeof item === "object" && item !== null && !Array.isArray(item)
    )
  } catch {
    return []
  }
}

export interface ConfiguredAnalyticsOptions {
  readonly endpoint?: string | null
  readonly storageKeyPrefix?: string
  readonly storage?: Pick<PluginKeyValueStorage, "getItem" | "setItem"> | null
  readonly now?: () => Date
  readonly fetchImpl?: typeof fetch
}

export class ConfiguredAnalyticsService implements Pick<
  PluginAnalyticsService,
  "endpoint" | "track"
> {
  readonly endpoint: string | null
  private readonly storageKeyPrefix: string
  private readonly storage: Pick<PluginKeyValueStorage, "getItem" | "setItem"> | null
  private readonly memory = new Map<string, string>()
  private readonly locks = new Map<string, Promise<unknown>>()
  private readonly now: () => Date
  private readonly fetchImpl: typeof fetch
  private readonly outboxStorageKey: string
  private readonly outboxLockKey: string
  private outbox: AnalyticsPayload[] = []
  private outboxLoaded = false
  private disposed = false

  constructor({
    endpoint,
    storageKeyPrefix = DEFAULT_DEDUPE_STORAGE_PREFIX,
    storage = null,
    now = () => new Date(),
    fetchImpl = (...args) => platformFetch(...args),
  }: ConfiguredAnalyticsOptions = {}) {
    const trimmed = endpoint?.trim() ?? ""
    this.endpoint = trimmed.length > 0 ? trimmed : null
    this.storageKeyPrefix = storageKeyPrefix
    this.storage = storage
    this.now = now
    this.fetchImpl = fetchImpl
    this.outboxStorageKey = `${this.storageKeyPrefix}:outbox`
    this.outboxLockKey = `${this.outboxStorageKey}:lock`
  }

  async track(
    payload: AnalyticsPayload,
    options: AnalyticsTrackOptions
  ): Promise<AnalyticsTrackResult> {
    if (!options.enabled) {
      return { tracked: false, reason: "disabled", date: null }
    }
    if (!this.endpoint || this.disposed) {
      return { tracked: false, reason: "unavailable", date: null }
    }

    const endpoint = this.endpoint
    const date = this.now().toISOString().split("T")[0]!
    const watchKey = `${this.storageKeyPrefix}:${options.dedupeKey ?? "default"}`

    if (options.retryFailed && !options.oncePerDay) {
      return this.runWithKeyLock(this.outboxLockKey, () => this.trackWithOutbox(endpoint, payload))
    }

    if (!options.oncePerDay) {
      return (await this.sendPayload(endpoint, payload, null, undefined)).result
    }

    if (this.memory.get(watchKey) === date) {
      return { tracked: false, reason: "duplicate", date }
    }

    return this.runWithKeyLock(watchKey, async (): Promise<AnalyticsTrackResult> => {
      if (this.disposed) {
        return { tracked: false, reason: "unavailable", date: null }
      }
      if (this.memory.get(watchKey) === date) {
        return { tracked: false, reason: "duplicate", date }
      }
      const persistedDate = await this.readPersisted(watchKey)
      if (persistedDate === date) {
        this.memory.set(watchKey, date)
        return { tracked: false, reason: "duplicate", date }
      }
      if (this.disposed) {
        return { tracked: false, reason: "unavailable", date: null }
      }
      return (await this.sendPayload(endpoint, payload, date, watchKey)).result
    })
  }

  private async trackWithOutbox(
    endpoint: string,
    payload: AnalyticsPayload
  ): Promise<AnalyticsTrackResult> {
    if (this.disposed) {
      return { tracked: false, reason: "unavailable", date: null }
    }

    if (!this.outboxLoaded) {
      const persisted = parseOutbox(await this.readPersisted(this.outboxStorageKey))
      for (const item of persisted) {
        this.enqueueOutbox(item)
      }
      this.outboxLoaded = true
    }
    if (this.disposed) {
      return { tracked: false, reason: "unavailable", date: null }
    }

    const currentEntry = this.enqueueOutbox(payload)
    await this.persistOutbox()
    let currentResult: AnalyticsTrackResult = { tracked: false, reason: "failed", date: null }

    while (this.outbox.length > 0 && !this.disposed) {
      const entry = this.outbox[0]!
      const outcome = await this.sendPayload(endpoint, entry, null, undefined)
      if (entry === currentEntry) {
        currentResult = outcome.result
      }
      if (outcome.retryable) break

      this.outbox.shift()
      await this.persistOutbox()
    }

    return currentResult
  }

  private enqueueOutbox(payload: AnalyticsPayload): AnalyticsPayload {
    const launchId = launchIdOf(payload)
    if (launchId) {
      const existing = this.outbox.find((item) => launchIdOf(item) === launchId)
      if (existing) return existing
    }

    const entry = { ...payload }
    this.outbox.push(entry)
    if (this.outbox.length > OUTBOX_CAPACITY) {
      this.outbox.splice(0, this.outbox.length - OUTBOX_CAPACITY)
    }
    return entry
  }

  private async persistOutbox(): Promise<void> {
    await this.writePersisted(this.outboxStorageKey, JSON.stringify(this.outbox))
  }

  dispose(): void {
    this.disposed = true
  }

  private async sendPayload(
    endpoint: string,
    payload: AnalyticsPayload,
    date: string | null,
    watchKey: string | undefined
  ): Promise<AnalyticsSendOutcome> {
    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        return {
          result: { tracked: false, reason: "failed", date: null },
          retryable:
            response.status === 408 ||
            response.status === 425 ||
            response.status === 429 ||
            response.status >= 500,
        }
      }
      if (watchKey && date) {
        this.memory.set(watchKey, date)
        await this.writePersisted(watchKey, date)
      }
      return {
        result: { tracked: true, reason: "sent", date },
        retryable: false,
      }
    } catch {
      return {
        result: { tracked: false, reason: "failed", date: null },
        retryable: true,
      }
    }
  }

  private async readPersisted(key: string): Promise<string | null> {
    if (!this.storage) return null
    try {
      return await this.storage.getItem(key)
    } catch {
      return null
    }
  }

  private async writePersisted(key: string, value: string): Promise<void> {
    if (!this.storage || this.disposed) return
    try {
      await this.storage.setItem(key, value)
    } catch {
      // Storage failures do not invalidate the in-memory daily watch.
    }
  }

  private runWithKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve()
    const current = previous.catch(() => undefined).then(fn)
    this.locks.set(key, current)
    void current.finally(() => {
      if (this.locks.get(key) === current) {
        this.locks.delete(key)
      }
    })
    return current
  }
}
