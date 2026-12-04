import bundleManager from '@ohos.bundle.bundleManager'
import { HapDownloads } from './HapDownloads'
import { EnvironmentInfo } from './EnvironmentInfo'
import common from '@ohos.app.ability.common'
import picker from '@ohos.file.picker'
import util from '@ohos.util'
import vibrator from '@ohos.vibrator'
import { Vault } from './Vault'
import { SerialQueue } from './SerialQueue'
import { files, saveImage, safeRelative } from './Files'
import { writeBytes } from './BinaryFiles'
import { Network } from './Network'
import { JsonMap, text } from './Types'

export interface Capability {
  id: string
  version: number
  methods: string[]
}

const capabilities: Capability[] = [
  { id: 'native.files', version: 1, methods: ['saveImageToGallery', 'exportTextFile'] },
  { id: 'native.webview', version: 1, methods: ['initSafeArea', 'check'] },
  { id: 'native.haptics', version: 1, methods: ['getCapabilities', 'perform'] }
]

export class NativeHost {
  readonly network: Network = new Network()
  launchUrl: string = ''
  private downloads: HapDownloads
  private vault: Vault
  private queue: SerialQueue = new SerialQueue()
  private leases: Set<string> = new Set()
  private leaseSequence: number = 0
  private disposed: boolean = false

  constructor(private context: common.UIAbilityContext, private updateSafeArea: () => void, progress: (data: JsonMap) => void = () => {}) {
    this.downloads = new HapDownloads(context, progress)
    this.vault = new Vault(context, { keyAlias: 'orahako.harmony.v1', fileName: 'orahako-vault-v1.bin' })
  }

  async initialize(): Promise<void> { await this.vault.load() }
  resetDocument(): void { this.network.dispose(); this.downloads.reset(); this.leases.clear() }
  dispose(): void { this.disposed = true; this.resetDocument() }

  async invoke(id: string, service: string, method: string, args: JsonMap): Promise<Object | null> {
    if (this.disposed) throw new Error('Host was disposed')
    if (service === 'app') {
      if (method === 'hello') {
        if (args['bridgeVersion'] !== 1) throw new Error('Unsupported bridge version')
        this.resetDocument()
        return { bridgeVersion: 1 }
      }
      if (method === 'getInfo') {
        const info = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT)
        return { bundleName: info.name, versionName: info.versionName, versionCode: info.versionCode }
      }
      if (method === 'getEnvironmentInfo') return new EnvironmentInfo(this.context).collect()
      if (method === 'getLaunchUrl') return { url: this.launchUrl }
      if (method === 'exitApp') { await this.context.terminateSelf(); return null }
      throw new Error('Unknown app method')
    }
    if (service === 'http') {
      if (method === 'send') return this.network.send(id, args)
      if (method === 'cancel') { this.network.cancel(text(args['requestId'])); return null }
      throw new Error('Unknown HTTP method')
    }
    if (service === 'secure') return this.queue.run(async () => {
      const key = text(args['key'])
      if (!key || key.length > 1024) throw new Error('Invalid storage key')
      if (method === 'getItem') return this.vault.state[key] ?? null
      if (method !== 'setItem' && method !== 'removeItem') throw new Error('Unknown secure storage method')
      if (method === 'setItem' && typeof args['value'] !== 'string') throw new Error('Invalid secure storage value')
      const previous = this.vault.state
      const next: JsonMap = { ...previous }
      if (method === 'setItem') next[key] = args['value']
      else delete next[key]
      this.vault.state = next
      try { await this.vault.save() } catch (error) { this.vault.state = previous; throw error }
      return null
    })
    if (service === 'files' && method === 'downloadHap') return this.downloads.download(args)
    if (service === 'files' && method === 'cancelHap') return this.downloads.cancel(text(args['token']))
    if (service === 'files' && method === 'exportHap') return this.downloads.export(text(args['token']))
    if (service === 'files') return files(this.context, method, args, { origin: 'https://orahako.local', imageTitle: '酸橙盒' })
    if (service === 'native') {
      if (method === 'describe') return { capabilities }
      if (method === 'acquire') {
        const ref = text(args['id']).replace(/@1$/, '')
        if (!capabilities.some((item: Capability) => item.id === ref)) throw new Error('Unavailable capability')
        const token = (++this.leaseSequence).toString()
        this.leases.add(token)
        return { token, id: ref, version: 1, dependencies: [] }
      }
      if (method === 'release') return { released: this.leases.delete(text(args['token'])) }
      if (method === 'invoke') return this.invokeCapability(text(args['id']), text(args['method']), (args['payload'] ?? {}) as JsonMap)
    }
    throw new Error('Unknown host service or method')
  }

  private async invokeCapability(reference: string, method: string, payload: JsonMap): Promise<Object> {
    const id = reference.replace(/@1$/, '')
    const descriptor = capabilities.find((item: Capability) => item.id === id)
    if (!descriptor || !descriptor.methods.includes(method)) throw new Error('Unavailable capability method')
    if (id === 'native.webview') {
      if (method === 'initSafeArea') this.updateSafeArea()
      return { supported: true }
    }
    if (id === 'native.haptics') {
      if (method === 'getCapabilities') return { hasVibrator: vibrator.isSupportEffect('haptic.clock.timer') }
      const effects: Record<string, string> = { confirm: 'haptic.clock.timer', reject: 'haptic.clock.timer' }
      const effect = effects[text(payload['effect'])] ?? 'haptic.clock.timer'
      try {
        await vibrator.startVibration({ type: 'preset', effectId: effect, count: 1 }, { usage: 'touch' })
        return { performed: true }
      } catch (_) { return { performed: false } }
    }
    if (method === 'saveImageToGallery') return saveImage(this.context, payload, { origin: 'https://orahako.local', imageTitle: '酸橙盒' })
    const fileName = safeRelative(text(payload['fileName'], 'orahako-export.ics'))
    if (fileName.includes('/')) throw new Error('Expected a file name')
    const target = await new picker.DocumentViewPicker(this.context).save({ newFileNames: [fileName] })
    if (target.length !== 1) throw new Error('已取消导出')
    const bytes = new util.TextEncoder().encodeInto(text(payload['content']))
    writeBytes(target[0], bytes)
    return { fileName, uri: target[0], savedToDownloads: false, shared: false }
  }
}
