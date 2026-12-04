import webview from '@ohos.web.webview'
import common from '@ohos.app.ability.common'
import crypto from '@ohos.security.cryptoFramework'
import util from '@ohos.util'
import url from '@ohos.url'
import picker from '@ohos.file.picker'
import window from '@ohos.window'
import Want from '@ohos.app.ability.Want'
import { NativeHost } from '../base/NativeHost'
import { JsonMap } from '../base/Types'
import { readBytes } from '../base/BinaryFiles'
import { filePath, safeRelative } from '../base/Files'

interface WireRequest { version: number; token: string; id: string; service: string; method: string; payload: JsonMap }
interface HostFailure { message?: string; code?: number }
interface WireReply { id?: string; ok?: boolean; value?: Object | null; error?: HostFailure; event?: string; data?: JsonMap }
class HostProxy {
  private receive: (message: string) => void
  constructor(receive: (message: string) => void) { this.receive = receive }
  postMessage(message: string): void { this.receive(message) }
}

@Entry
@Component
struct Index {
  @State private ready: boolean = false
  @State private failure: string = ''
  @StorageLink('orahakoLaunchUrl') @Watch('launchChanged') launchUrl: string = ''
  @StorageLink('orahakoIsActive') @Watch('activeChanged') isActive: boolean = true
  private controller: webview.WebviewController = new webview.WebviewController()
  private host?: NativeHost
  private context: common.UIAbilityContext = this.getUIContext().getHostContext() as common.UIAbilityContext
  private token: string = new util.Base64Helper().encodeToStringSync(crypto.createRandom().generateRandomSync(24).data)
  private bootstrap: string = ''
  private proxy: HostProxy = new HostProxy((message: string) => { void this.receive(message) })

  aboutToAppear(): void { void this.initialize() }
  aboutToDisappear(): void { this.host?.dispose() }

  private async initialize(): Promise<void> {
    this.failure = ''
    try {
      this.host = new NativeHost(this.context, () => this.updateSafeArea(), (data: JsonMap) => this.event('files:hapProgress', data))
      await this.host.initialize()
      this.host.launchUrl = this.launchUrl
      const script = await this.context.resourceManager.getRawFileContent('bootstrap.js')
      this.bootstrap = new util.TextDecoder('utf-8').decodeToString(script).replace('__BRIDGE_TOKEN__', this.token)
      this.ready = true
    } catch (error) {
      this.host?.dispose()
      this.failure = '初始化失败：' + ((error as HostFailure).message ?? '未知错误')
    }
  }

  private trusted(): boolean {
    try { return new url.URL(this.controller.getUrl()).origin === 'https://orahako.local' } catch (_) { return false }
  }
  private async deliver(value: WireReply): Promise<void> {
    if (this.trusted()) await this.controller.runJavaScript('globalThis.__orahakoReceive?.(' + JSON.stringify(value) + ')').catch(() => {})
  }
  private event(name: string, data: JsonMap): void { void this.deliver({ event: name, data }) }
  private launchChanged(): void {
    if (this.host) this.host.launchUrl = this.launchUrl
    if (this.launchUrl) this.event('app:appUrlOpen', { url: this.launchUrl })
  }
  private activeChanged(): void { this.event('app:appStateChange', { isActive: this.isActive }) }

  private async receive(message: string): Promise<void> {
    if (!this.host || !this.trusted() || typeof message !== 'string' || message.length > 96 * 1024 * 1024) return
    let request: WireRequest
    try { request = JSON.parse(message) as WireRequest } catch (_) { return }
    if (request.version !== 1 || request.token !== this.token || typeof request.id !== 'string' ||
      request.id.length > 128 || typeof request.service !== 'string' || typeof request.method !== 'string') return
    try {
      const value = await this.host.invoke(request.id, request.service, request.method, request.payload ?? {})
      await this.deliver({ id: request.id, ok: true, value: value ?? null })
    } catch (error) {
      const failure = error as HostFailure
      console.warn('[OrahakoBridge] ' + request.service + '/' + request.method + ' code=' + (failure.code ?? 0).toString())
      await this.deliver({ id: request.id, ok: false, error: { message: failure.message ?? 'Host operation failed', code: failure.code ?? 0 } })
    }
  }

  private updateSafeArea(): void {
    void window.getLastWindow(this.context).then((win: window.Window) => {
      const top = this.getUIContext().px2vp(win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM).topRect.height)
      const bottom = this.getUIContext().px2vp(win.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR).bottomRect.height)
      if (this.trusted()) void this.controller.runJavaScript(
        'document.documentElement.style.setProperty("--safe-area-inset-top",' + JSON.stringify(top.toString() + 'px') + ');' +
        'document.documentElement.style.setProperty("--safe-area-inset-bottom",' + JSON.stringify(bottom.toString() + 'px') + ');'
      ).catch(() => {})
    }).catch(() => {})
  }
  private mime(path: string): string {
    const extension = path.substring(path.lastIndexOf('.') + 1).toLowerCase()
    const types = new Map<string, string>([
      ['html', 'text/html'], ['js', 'application/javascript'], ['css', 'text/css'],
      ['json', 'application/json'], ['txt', 'text/plain'], ['svg', 'image/svg+xml'],
      ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp'],
      ['gif', 'image/gif'], ['ico', 'image/x-icon'], ['woff2', 'font/woff2'],
      ['mp4', 'video/mp4'], ['webm', 'video/webm'], ['ics', 'text/calendar']
    ])
    return types.get(extension) ?? 'application/octet-stream'
  }
  private intercept(request: WebResourceRequest): WebResourceResponse {
    const target = new url.URL(request.getRequestUrl())
    if (target.origin !== 'https://orahako.local') return new WebResourceResponse()
    const response = new WebResourceResponse()
    response.setResponseIsReady(false)
    void this.respond(target.pathname, response)
    return response
  }
  private async respond(pathname: string, response: WebResourceResponse): Promise<void> {
    try {
      let path = decodeURIComponent(pathname).replace(/^\//, '')
      if (!path || path.endsWith('/')) path += 'index.html'
      safeRelative(path)
      let bytes: Uint8Array
      if (path.startsWith('__files__/')) {
        const parts = path.substring(10).split('/')
        bytes = readBytes(filePath(this.context, parts[0], parts.slice(1).join('/')))
      } else bytes = await this.context.resourceManager.getRawFileContent('web/' + path)
      response.setResponseCode(200)
      response.setReasonMessage('OK')
      response.setResponseMimeType(this.mime(path))
      response.setResponseEncoding('utf-8')
      response.setResponseHeader([
        { headerKey: 'Cache-Control', headerValue: 'no-store' },
        { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' },
        { headerKey: 'Content-Security-Policy', headerValue: "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline' blob:; img-src 'self' data: blob: https:; connect-src 'self' https:; font-src 'self' data: blob:; media-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'" }
      ])
      response.setResponseData(bytes.buffer as ArrayBuffer)
    } catch (_) {
      response.setResponseCode(404); response.setReasonMessage('Not Found')
      response.setResponseMimeType('text/plain'); response.setResponseData('Not found')
    } finally { response.setResponseIsReady(true) }
  }

  onBackPress(): boolean { this.event('app:backButton', { canGoBack: this.controller.accessBackward() }); return true }
  build() {
    Column() {
      if (this.ready) {
        Web({ src: 'https://orahako.local/', controller: this.controller })
          .width('100%').height('100%').javaScriptAccess(true).domStorageAccess(true)
          .fileAccess(false).mixedMode(MixedMode.None).cacheMode(CacheMode.None)
          .javaScriptProxy({ object: this.proxy, name: 'orahakoNative', methodList: ['postMessage'], controller: this.controller })
          .javaScriptOnDocumentStart([{ script: this.bootstrap, scriptRules: ['https://orahako.local'] }])
          .onInterceptRequest((event) => event ? this.intercept(event.request) : new WebResourceResponse())
          .onOverrideUrlLoading((request: WebResourceRequest) => {
            const target = new url.URL(request.getRequestUrl())
            if (target.origin === 'https://orahako.local') return false
            if (['https:', 'http:'].includes(target.protocol)) {
              const want: Want = { action: 'ohos.want.action.viewData', uri: target.toString() }
              void this.context.startAbility(want).catch(() => {})
            }
            return true
          })
          .onPageEnd(() => { this.updateSafeArea() })
          .onShowFileSelector((event) => {
            if (!event) return false
            void new picker.DocumentViewPicker(this.context).select({ maxSelectNumber: 1 })
              .then((uris: string[]) => event.result.handleFileList(uris))
              .catch(() => event.result.handleFileList([]))
            return true
          })
      } else if (this.failure) {
        Text(this.failure).padding(24)
        Button('重试').onClick(() => { void this.initialize() })
      } else {
        LoadingProgress().width(48).height(48)
        Text('正在启动酸橙盒').margin(16)
      }
    }.width('100%').height('100%').justifyContent(FlexAlign.Center)
      .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }
}
