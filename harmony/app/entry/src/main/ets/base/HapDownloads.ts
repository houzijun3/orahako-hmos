import common from '@ohos.app.ability.common'
import request from '@ohos.request'
import fs from '@ohos.file.fs'
import crypto from '@ohos.security.cryptoFramework'
import picker from '@ohos.file.picker'
import url from '@ohos.url'
import { JsonMap, text } from './Types'

interface Download {
  token: string
  path: string
  name: string
  size: number
  sha256: string
  ready: boolean
  cancelled: boolean
  task?: request.agent.Task
  reject?: (error: Error) => void
}

/** Public release files only. Never receives school cookies or starts an installer. */
export class HapDownloads {
  private current?: Download
  private directory: string
  constructor(private context: common.UIAbilityContext, private progress: (data: JsonMap) => void) {
    this.directory = context.cacheDir + '/hap-updates'
    if (!fs.accessSync(this.directory)) fs.mkdirSync(this.directory)
    for (const name of fs.listFileSync(this.directory)) {
      if (/^[a-f0-9-]+\.(part|ready)$/.test(name)) this.unlink(this.directory + '/' + name)
    }
  }
  private unlink(path: string): void { try { fs.unlinkSync(path) } catch (_) {} }
  reset(): void {
    const item = this.current
    this.current = undefined
    if (item) void this.stop(item)
  }
  private async stop(item: Download): Promise<void> {
    item.cancelled = true
    item.reject?.(new Error('CANCELLED'))
    if (item.task) await request.agent.remove(item.task.tid).catch(() => {})
    this.unlink(item.path)
  }
  async cancel(token: string): Promise<Object> {
    const item = this.current
    if (item?.token === token) { this.current = undefined; await this.stop(item) }
    return { cancelled: true }
  }
  private assertActive(item: Download): void {
    if (item.cancelled || this.current !== item) throw new Error('CANCELLED')
  }
  async download(args: JsonMap): Promise<Object> {
    const token = text(args['token'])
    const name = text(args['name'])
    const sha256 = text(args['sha256'])
    const size = Number(args['size'])
    const target = new url.URL(text(args['url']))
    if (!/^[a-f0-9-]{36}$/.test(token) || !/^[\w.-]+-unsigned\.hap$/.test(name) ||
      !/^[a-f0-9]{64}$/.test(sha256) || !Number.isSafeInteger(size) || size <= 0 || size > 200 * 1024 * 1024 ||
      target.origin !== 'https://github.com' || target.username || target.password || target.search || target.hash ||
      !/^\/houzijun3\/orahako-hmos\/releases\/download\/hmos-v[\w.-]+\//.test(target.pathname) ||
      target.pathname.substring(target.pathname.lastIndexOf('/') + 1) !== name) throw new Error('INVALID_DOWNLOAD')
    const previous = this.current
    const item: Download = { token, name, sha256, size, path: this.directory + '/' + token + '.part', ready: false, cancelled: false }
    this.current = item
    if (previous) await this.stop(previous)
    try {
      this.assertActive(item)
      const task = await request.agent.create(this.context, {
        action: request.agent.Action.DOWNLOAD, url: target.toString(), mode: request.agent.Mode.FOREGROUND,
        saveas: item.path, overwrite: false, metered: true, roaming: true, network: request.agent.Network.ANY,
        retry: false, redirect: true, title: 'Orahako HAP', headers: { 'Accept': 'application/octet-stream' }
      })
      item.task = task
      this.assertActive(item)
      await this.transfer(item, task)
      this.assertActive(item)
      this.progress({ token, percent: 100, phase: 'verifying' })
      await this.verify(item)
      this.assertActive(item)
      const readyPath = this.directory + '/' + token + '.ready'
      fs.renameSync(item.path, readyPath)
      item.path = readyPath
      item.ready = true
      return { verified: true }
    } catch (error) {
      if (this.current === item) this.current = undefined
      await this.stop(item)
      throw error
    } finally {
      if (item.task) await request.agent.remove(item.task.tid).catch(() => {})
    }
  }
  private async transfer(item: Download, task: request.agent.Task): Promise<void> {
    let timer: number = 0
    const progress = (value: request.agent.Progress): void => {
      if (value.processed > item.size) { item.reject?.(new Error('SIZE_MISMATCH')); return }
      if (!item.cancelled) this.progress({ token: item.token, phase: 'downloading', percent: Math.floor(value.processed * 100 / item.size) })
    }
    const complete = (_: request.agent.Progress): void => { finish?.() }
    const failed = (_: request.agent.Progress): void => { item.reject?.(new Error('DOWNLOAD_FAILED')) }
    let finish: (() => void) | undefined
    try {
      await new Promise<void>((resolve, reject) => {
        finish = resolve
        item.reject = reject
        task.on('progress', progress)
        task.on('completed', complete)
        task.on('failed', failed)
        task.on('pause', failed)
        timer = setTimeout(() => reject(new Error('DOWNLOAD_TIMEOUT')), 270_000)
        void task.start().catch(reject)
      })
    } finally {
      clearTimeout(timer)
      item.reject = undefined
      task.off('progress', progress); task.off('completed', complete); task.off('failed', failed); task.off('pause', failed)
    }
  }
  private async verify(item: Download): Promise<void> {
    const file = fs.openSync(item.path, fs.OpenMode.READ_ONLY)
    try {
      if (fs.statSync(file.fd).size !== item.size) throw new Error('SIZE_MISMATCH')
      const digest = crypto.createMd('SHA256')
      let offset = 0
      while (offset < item.size) {
        this.assertActive(item)
        const bytes = new ArrayBuffer(Math.min(256 * 1024, item.size - offset))
        const count = fs.readSync(file.fd, bytes, { offset, length: bytes.byteLength })
        if (count <= 0) throw new Error('INCOMPLETE_DOWNLOAD')
        await digest.update({ data: new Uint8Array(bytes, 0, count) })
        offset += count
      }
      const result = await digest.digest()
      let hash = ''
      for (const byte of result.data) hash += byte.toString(16).padStart(2, '0')
      if (hash !== item.sha256) throw new Error('CHECKSUM_MISMATCH')
    } finally { fs.closeSync(file) }
  }
  async export(token: string): Promise<Object> {
    const item = this.current
    if (!item || item.token !== token || !item.ready) throw new Error('DOWNLOAD_NOT_READY')
    const targets = await new picker.DocumentViewPicker(this.context).save({ newFileNames: [item.name] })
    if (targets.length !== 1) return { saved: false }
    this.assertActive(item)
    const file = fs.openSync(targets[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC)
    try { fs.copyFileSync(item.path, file.fd); fs.fsyncSync(file.fd) } finally { fs.closeSync(file) }
    return { saved: true }
  }
}
