import { Capacitor } from "@capacitor/core"

export type PluginPlatform = "web" | "android" | "harmony"

export interface HostListenerHandle {
  remove(): Promise<void>
}

export interface HarmonyCallOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export interface HarmonyHost {
  readonly protocolVersion: 1
  readonly ready: Promise<void>
  call<T>(
    service: string,
    method: string,
    payload?: Record<string, unknown>,
    options?: HarmonyCallOptions
  ): Promise<T>
  addListener(event: string, listener: (data: unknown) => void): Promise<HostListenerHandle>
}

declare global {
  var __orahakoHarmony: HarmonyHost | undefined
}

export function getHarmonyHost(): HarmonyHost {
  const host = globalThis.__orahakoHarmony
  if (host?.protocolVersion !== 1) throw new Error("Harmony host bridge v1 is unavailable")
  return host
}

export function getPlatform(): PluginPlatform {
  if (globalThis.__orahakoHarmony?.protocolVersion === 1) return "harmony"
  try {
    return Capacitor.isNativePlatform() ? "android" : "web"
  } catch {
    return "web"
  }
}

export function isNativePlatform(): boolean {
  return getPlatform() !== "web"
}

export async function harmonyCall<T>(
  service: string,
  method: string,
  payload: Record<string, unknown> = {},
  options?: HarmonyCallOptions
): Promise<T> {
  const host = getHarmonyHost()
  await host.ready
  options?.signal?.throwIfAborted()
  return host.call<T>(service, method, payload, options)
}

export interface HarmonyHttpReply {
  readonly status: number
  readonly url: string
  readonly headers: Record<string, string | string[]>
  readonly bodyBase64: string
}

export function decodeHostBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function encodeHostBytes(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ""
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

/** Native transport for cross-origin resources; packaged assets stay in ArkWeb. */
export async function platformFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (getPlatform() !== "harmony") return init === undefined ? fetch(input) : fetch(input, init)
  const target = new URL(
    input instanceof Request ? input.url : String(input),
    globalThis.location?.href
  )
  if (!/^https?:$/.test(target.protocol) || target.origin === globalThis.location?.origin) {
    return fetch(input, init)
  }

  const request = new Request(input instanceof Request ? input : target, init)
  let url = target.toString()
  let method = request.method
  let body = request.body === null ? undefined : await request.arrayBuffer()
  const headers = new Headers(request.headers)
  for (let redirects = 0; redirects <= 20; redirects++) {
    const reply = await harmonyCall<HarmonyHttpReply>(
      "http",
      "send",
      {
        url,
        method,
        headers: Object.fromEntries(headers),
        ...(body !== undefined ? { bodyBase64: encodeHostBytes(body) } : {}),
      },
      { signal: request.signal, timeoutMs: 60_000 }
    )
    const responseHeaders = new Headers()
    for (const [key, value] of Object.entries(reply.headers)) {
      for (const entry of Array.isArray(value) ? value : [value]) responseHeaders.append(key, entry)
    }
    const location = responseHeaders.get("location")
    const redirect = [301, 302, 303, 307, 308].includes(reply.status) && location
    if (redirect && request.redirect === "error") throw new TypeError("Unexpected HTTP redirect")
    if (!redirect || request.redirect === "manual") {
      const bytes = decodeHostBytes(reply.bodyBase64)
      const response = new Response(
        method === "HEAD" || [204, 205, 304].includes(reply.status) ? null : bytes,
        { status: reply.status, headers: responseHeaders }
      )
      Object.defineProperties(response, {
        url: { value: reply.url || url },
        redirected: { value: redirects > 0 },
      })
      return response
    }
    const next = new URL(location, url)
    if (!/^https?:$/.test(next.protocol) || next.username || next.password) {
      throw new TypeError("Invalid HTTP redirect target")
    }
    if (new URL(url).origin !== next.origin) {
      headers.delete("authorization")
      headers.delete("cookie")
    }
    if (
      (reply.status === 303 && method !== "HEAD") ||
      ([301, 302].includes(reply.status) && method === "POST")
    ) {
      method = "GET"
      body = undefined
      headers.delete("content-type")
      headers.delete("content-length")
    }
    url = next.toString()
  }
  throw new TypeError("Too many HTTP redirects")
}

/** Lifecycle adapter shared by the router and deep-link runtime. */
export interface PlatformAppEvents {
  appUrlOpen: { readonly url: string }
  appStateChange: { readonly isActive: boolean }
  backButton: { readonly canGoBack: boolean }
}

export interface PlatformAppAdapter {
  addListener<K extends keyof PlatformAppEvents>(
    event: K,
    listener: (data: PlatformAppEvents[K]) => void
  ): Promise<HostListenerHandle>
  getLaunchUrl(): Promise<{ url?: string } | undefined>
  exitApp(): Promise<void>
}

export async function loadPlatformAppAdapter(): Promise<PlatformAppAdapter> {
  if (getPlatform() !== "harmony") {
    const { App } = await import("@capacitor/app")
    // Capacitor proxies expose a `then` member; returning the proxy from an
    // async function would assimilate it as a permanently pending promise.
    return {
      addListener: (event, listener) => {
        switch (event) {
          case "appUrlOpen":
            return App.addListener(event, (data) =>
              listener(data as PlatformAppEvents[typeof event])
            )
          case "appStateChange":
            return App.addListener(event, (data) =>
              listener(data as PlatformAppEvents[typeof event])
            )
          case "backButton":
            return App.addListener(event, (data) =>
              listener(data as PlatformAppEvents[typeof event])
            )
        }
      },
      getLaunchUrl: () => App.getLaunchUrl(),
      exitApp: () => App.exitApp(),
    }
  }
  return {
    async addListener<K extends keyof PlatformAppEvents>(
      event: K,
      listener: (data: PlatformAppEvents[K]) => void
    ) {
      return getHarmonyHost().addListener(`app:${event}`, (data) => {
        listener(data as PlatformAppEvents[K])
      })
    },
    getLaunchUrl: () => harmonyCall<{ url?: string }>("app", "getLaunchUrl"),
    exitApp: () => harmonyCall<void>("app", "exitApp"),
  }
}
