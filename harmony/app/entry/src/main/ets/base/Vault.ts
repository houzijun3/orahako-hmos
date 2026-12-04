import huks from '@ohos.security.huks'
import crypto from '@ohos.security.cryptoFramework'
import fs from '@ohos.file.fs'
import util from '@ohos.util'
import common from '@ohos.app.ability.common'

import { JsonMap } from './Types'
import { readBytes, writeBytes } from './BinaryFiles'
export { JsonMap, text } from './Types'
export { readBytes, writeBytes } from './BinaryFiles'
export interface VaultOptions { keyAlias: string; fileName: string }
const base: huks.HuksParam[] = [
  { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
  { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: 256 },
  { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
  { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE }
]

async function crypt(alias: string, properties: huks.HuksParam[], input: Uint8Array): Promise<Uint8Array> {
  if (input.length > 16 * 1024 * 1024) throw new Error('Secure vault exceeds 16 MiB')
  const session = await huks.initSession(alias, { properties })
  try {
    const chunks: Uint8Array[] = []
    let position = 0
    while (input.length - position > 16384) {
      const result = await huks.updateSession(session.handle, { properties, inData: input.slice(position, position + 16384) })
      if (result.outData) chunks.push(result.outData)
      position += 16384
    }
    const result = await huks.finishSession(session.handle, { properties, inData: input.slice(position) })
    if (result.outData) chunks.push(result.outData)
    const output = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
    position = 0
    for (const chunk of chunks) { output.set(chunk, position); position += chunk.length }
    return output
  } catch (error) {
    await huks.abortSession(session.handle, { properties: [] }).catch(() => {})
    throw error
  }
}

/** Credentials and native session state are authenticated with an application-owned HUKS key. */
export class Vault {
  private path: string
  state: JsonMap = {}
  private alias: string
  constructor(context: common.Context, options: VaultOptions) {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(options.keyAlias) || !/^[A-Za-z0-9._-]{1,128}$/.test(options.fileName)) throw new Error('Invalid vault namespace')
    this.alias = options.keyAlias
    this.path = context.filesDir + '/' + options.fileName
  }
  async load(): Promise<void> {
    // isKeyItemExist rejects with 12000011 for a missing key; hasKeyItem returns false.
    if (!await huks.hasKeyItem(this.alias, { properties: [] })) {
      if (fs.accessSync(this.path)) throw new Error('Secure key unavailable for existing vault')
      await huks.generateKeyItem(this.alias, { properties: base.concat([
        { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT | huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT }
      ]) })
    }
    if (!fs.accessSync(this.path)) { this.state = {}; return }
    const data = readBytes(this.path)
    if (data.length < 29 || data[0] !== 1) throw new Error('Invalid encrypted vault')
    const params = base.concat([
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT },
      { tag: huks.HuksTag.HUKS_TAG_NONCE, value: data.slice(1, 13) },
      { tag: huks.HuksTag.HUKS_TAG_AE_TAG, value: data.slice(data.length - 16) }
    ])
    const plaintext = await crypt(this.alias, params, data.slice(13, data.length - 16))
    this.state = JSON.parse(new util.TextDecoder('utf-8').decodeToString(plaintext)) as JsonMap
  }
  async save(): Promise<void> {
    const nonce = crypto.createRandom().generateRandomSync(12).data
    const params = base.concat([
      { tag: huks.HuksTag.HUKS_TAG_PURPOSE, value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT },
      { tag: huks.HuksTag.HUKS_TAG_NONCE, value: nonce }
    ])
    const ciphertext = await crypt(this.alias, params, new util.TextEncoder().encodeInto(JSON.stringify(this.state)))
    const output = new Uint8Array(13 + ciphertext.length)
    output[0] = 1
    output.set(nonce, 1)
    output.set(ciphertext, 13)
    writeBytes(this.path + '.tmp', output)
    fs.renameSync(this.path + '.tmp', this.path)
  }
}
