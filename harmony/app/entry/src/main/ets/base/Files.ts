import fs from '@ohos.file.fs'
import fileUri from '@ohos.file.fileuri'
import photo from '@ohos.file.photoAccessHelper'
import common from '@ohos.app.ability.common'
import util from '@ohos.util'
import { JsonMap, text } from './Types'
import { readBytes, writeBytes } from './BinaryFiles'
export interface FileOptions { origin: string; imageTitle: string }
import { ensureDirectory } from './Directories'

export function safeRelative(value: string): string {
  if (!value || value.startsWith('/') || value.includes('\\') || value.includes('\u0000') || value.split('/').some((part: string) => part === '..' || part === '.' || part.includes(':'))) throw new Error('Invalid file path')
  return value
}

export function filePath(context: common.Context, directory: string, relative: string): string {
  const root = directory === 'CACHE' ? context.cacheDir : context.filesDir + '/documents'
  ensureDirectory(root)
  return root + '/' + safeRelative(relative)
}

export async function files(context: common.Context, method: string, args: JsonMap, options: FileOptions): Promise<Object> {
  const relative = safeRelative(text(args['path']))
  const directory = text(args['directory'], 'DATA')
  const path = filePath(context, directory, relative)
  if (method === 'getUri') return { uri: options.origin + '/__files__/' + directory + '/' + relative }
  if (method === 'writeFile') {
    if (args['recursive'] === true) ensureDirectory(path.substring(0, path.lastIndexOf('/')))
    const encoding = text(args['encoding'])
    const data = encoding ? new util.TextEncoder().encodeInto(text(args['data'])) : new util.Base64Helper().decodeSync(text(args['data']).replace(/^data:[^,]*,/, ''))
    writeBytes(path, data)
    return { uri: options.origin + '/__files__/' + directory + '/' + relative }
  }
  if (method === 'readFile') {
    const data = readBytes(path)
    return { data: args['encoding'] ? new util.TextDecoder('utf-8').decodeToString(data) : new util.Base64Helper().encodeToStringSync(data) }
  }
  if (method === 'deleteFile') { fs.unlinkSync(path); return {} }
  if (method === 'mkdir') { fs.mkdirSync(path, args['recursive'] === true); return {} }
  if (method === 'rmdir') { fs.rmdirSync(path); return {} }
  if (method === 'stat') {
    const info = fs.statSync(path)
    return { type: info.isDirectory() ? 'directory' : 'file', size: info.size, ctime: info.ctime * 1000, mtime: info.mtime * 1000, uri: path }
  }
  throw new Error('Unsupported file method: ' + method)
}

export async function saveImage(context: common.Context, args: JsonMap, options: FileOptions): Promise<Object> {
  const mime = text(args['mimeType'], 'image/jpeg')
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) throw new Error('Unsupported image format')
  const extension = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'
  const path = filePath(context, 'CACHE', 'image-' + Date.now().toString() + '.' + extension)
  writeBytes(path, new util.Base64Helper().decodeSync(text(args['base64']).replace(/^data:[^,]*,/, '')))
  try {
    const helper = photo.getPhotoAccessHelper(context)
    const uris = await helper.showAssetsCreationDialog([fileUri.getUriFromPath(path)], [{ title: options.imageTitle + '-' + Date.now().toString(), fileNameExtension: extension, photoType: photo.PhotoType.IMAGE }])
    if (uris.length !== 1) throw new Error('已取消保存图片')
    const source = fs.openSync(path, fs.OpenMode.READ_ONLY)
    const destination = fs.openSync(uris[0], fs.OpenMode.WRITE_ONLY)
    try { fs.copyFileSync(source.fd, destination.fd) }
    finally { fs.closeSync(source); fs.closeSync(destination) }
    return { uri: uris[0] }
  } finally { fs.unlinkSync(path) }
}

export function clearDownloadCache(context: common.Context, relative: string): void {
  const directory = filePath(context, 'CACHE', relative || 'apk')
  if (fs.accessSync(directory)) fs.rmdirSync(directory)
}
