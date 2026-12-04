import { CONTEXT_PIPELINE, type Context } from "./context"
import type { ObservableSource } from "./observable"

export type HttpValuePipelineContext = Pick<Context, typeof CONTEXT_PIPELINE>

/** Applies every `http/request` listener in order, threading replacements. */
export function runHttpRequestPipeline(
  ctx: HttpValuePipelineContext,
  request: HttpRequest
): Promise<HttpRequest> {
  return ctx[CONTEXT_PIPELINE]("http/request", request)
}

/**
 * Applies every `http/response` listener in order with the effective request
 * as the second argument, threading response replacements.
 */
export function runHttpResponsePipeline(
  ctx: HttpValuePipelineContext,
  response: HttpResponse,
  request: HttpRequest
): Promise<HttpResponse> {
  return ctx[CONTEXT_PIPELINE]("http/response", response, request)
}

export interface CookieEntry {
  readonly name: string
  readonly value: string
  readonly domain: string
  readonly path: string
  readonly secure: boolean
  /** Epoch seconds; null is a session cookie. */
  readonly expires: number | null
}

export interface HttpRequest {
  readonly method: "GET" | "POST"
  readonly url: string
  readonly headers?: Readonly<Record<string, string>>
  readonly cookies?: readonly CookieEntry[]
  readonly body?: string | URLSearchParams | FormData
  readonly redirect: "manual" | "follow"
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly responseType?: string
  readonly proxyTargetInHeader?: boolean
  /** Counts this request toward an open task opened via `activity.beginTask`. */
  readonly task?: number
}

export interface HttpResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string | string[]>>
  readonly url: string
  text(): Promise<string>
  arrayBuffer(): Promise<ArrayBuffer>
}

/** Coarse host-transport category; no URL, host, query or headers are exposed. */
export type NetworkActivityCategory = string

export interface NetworkActivityEntry {
  readonly id: number
  readonly category: NetworkActivityCategory
  readonly label?: string
  readonly method: "GET" | "POST"
  /** Monotonic milliseconds from performance.now(). */
  readonly startedAt: number
}

export interface NetworkActivitySession {
  readonly startedAt: number
  readonly endedAt: number
  readonly totalMs: number
  readonly count: number
  readonly failed: number
  readonly slowestCategory: NetworkActivityCategory | null
  readonly slowestLabel?: string
  readonly slowestMs: number
}

export type NetworkActivityOutcome = "ok" | "error" | "aborted"

export interface NetworkActivityRecord {
  readonly id: number
  readonly category: NetworkActivityCategory
  readonly label?: string
  readonly method: "GET" | "POST"
  readonly startedAt: number
  readonly endedAt: number
  readonly durationMs: number
  readonly outcome: NetworkActivityOutcome
}

export interface NetworkActivitySnapshot {
  readonly active: readonly NetworkActivityEntry[]
  readonly history: readonly NetworkActivityRecord[]
  readonly session: NetworkActivitySession | null
  readonly revision: number
  /** Tasks outlive request sessions; they clear on `reset`. */
  readonly tasks: readonly NetworkTask[]
}

export interface NetworkActivitySink {
  beginRequest(url: string, method: "GET" | "POST"): (outcome?: NetworkActivityOutcome) => void
  /** Settles one request toward an open task opened via `beginTask`. */
  reportTask(id: number, outcome?: NetworkActivityOutcome): void
}

/** A named, bounded set of requests the user is waiting on. */
export interface NetworkTaskSpec {
  readonly label: string
  /** Expected request count. A single-request task may also report bytes. */
  readonly total: number
}

export interface NetworkTask extends NetworkTaskSpec {
  readonly id: number
  readonly done: number
  readonly failed: number
  /** Byte progress, reported by transports able to observe it. */
  readonly received?: number
  readonly byteTotal?: number
  readonly startedAt: number
}

export interface NetworkTaskHandle {
  readonly id: number
  /** Settles one request toward the task; for transports outside `ctx.http`. */
  report(outcome?: NetworkActivityOutcome): void
  /** Drops the task immediately; for work abandoned before reaching `total`. */
  cancel(): void
  reportBytes(received: number, total?: number): void
}

export interface PluginHttpActivityService
  extends NetworkActivitySink, ObservableSource<NetworkActivitySnapshot> {
  readonly state: ObservableSource<NetworkActivitySnapshot>
  registerLabeler(labeler: (url: string) => string | undefined): () => void
  registerClassifier(classifier: (url: string) => NetworkActivityCategory | undefined): () => void
  /** Opens a task that lives until `total` requests have settled. */
  beginTask(spec: NetworkTaskSpec): NetworkTaskHandle
}

export interface PluginHttpService {
  /** Stateless request through the native transport or same-origin Web proxy. */
  send(request: HttpRequest): Promise<HttpResponse>
  readonly activity: PluginHttpActivityService
}

/**
 * Root-facing shape of the `http` service. Plugins receive a per-consumer
 * `PluginHttpService` view; hosts and the kernel see this instead.
 */
export interface PluginHttpRegistryService {
  readonly activity: PluginHttpActivityService
}
