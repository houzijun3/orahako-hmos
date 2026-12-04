import { rcp } from '@kit.RemoteCommunicationKit'
import util from '@ohos.util'
import url from '@ohos.url'
import { JsonMap, text } from './Types'

export interface NetworkReply {
  status: number
  url: string
  headers: Record<string, string | string[]>
  bodyBase64: string
}

/** No CookieRepository and no automatic redirects: the JS CookieJar owns both. */
export class Network {
  private sessions: Map<string, rcp.Session> = new Map()

  cancel(id: string): void { this.sessions.get(id)?.cancel() }

  dispose(): void {
    this.sessions.forEach((session: rcp.Session) => { session.cancel() })
    this.sessions.clear()
  }

  async send(id: string, args: JsonMap): Promise<NetworkReply> {
    const target = text(args['url'])
    const parsed = new url.URL(target)
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || target.length > 16384) {
      throw new Error('Invalid HTTP URL')
    }
    const method = text(args['method'], 'GET').toUpperCase()
    if (!['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'PATCH', 'OPTIONS'].includes(method)) throw new Error('Unsupported HTTP method')
    const session = rcp.createSession({ cacheControl: { noCache: true, noStore: true } })
    this.sessions.set(id, session)
    let oversized = false
    try {
      const chunks: Uint8Array[] = []
      let size = 0
      const timeout = Math.min(Math.max(Number(args['timeoutMs'] ?? 30000), 1), 120000)
      const configuration: rcp.Configuration = {
        transfer: { autoRedirect: false, timeout: { connectMs: timeout, transferMs: timeout } },
        tracing: { httpEventsHandler: { onDataReceive: (data: ArrayBuffer): number => {
          if (size + data.byteLength > 64 * 1024 * 1024) { oversized = true; return 0 }
          chunks.push(new Uint8Array(data).slice()); size += data.byteLength
          return data.byteLength
        } } }
      }
      const encoded = args['bodyBase64']
      const body = encoded === undefined || encoded === null ? undefined : text(encoded).length === 0
        ? new ArrayBuffer(0) : new util.Base64Helper().decodeSync(text(encoded)).buffer as ArrayBuffer
      const request = new rcp.Request(target, method as rcp.HttpMethod, (args['headers'] ?? {}) as Record<string, string>, body)
      request.configuration = configuration
      const response = await session.fetch(request)
      if (oversized) throw new Error('HTTP response exceeds 64 MiB')
      let bytes: Uint8Array
      if (chunks.length) {
        bytes = new Uint8Array(size)
        let offset = 0
        chunks.forEach((chunk: Uint8Array) => { bytes.set(chunk, offset); offset += chunk.length })
      } else bytes = new Uint8Array(response.body ?? new ArrayBuffer(0))
      if (bytes.length > 64 * 1024 * 1024) throw new Error('HTTP response exceeds 64 MiB')
      const headers: Record<string, string | string[]> = {}
      const raw = response.headers as Record<string, string | string[]>
      Object.keys(raw).forEach((key: string) => { headers[key.toLowerCase()] = raw[key] })
      console.info('[OrahakoHTTP] ' + method + ' ' + parsed.origin + ' status=' + response.statusCode.toString())
      return { status: response.statusCode, url: target, headers,
        bodyBase64: bytes.length === 0 ? '' : new util.Base64Helper().encodeToStringSync(bytes) }
    } finally {
      this.sessions.delete(id)
      session.close()
    }
  }
}
