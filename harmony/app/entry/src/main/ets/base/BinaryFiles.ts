import fs from '@ohos.file.fs'

export function readBytes(path: string): Uint8Array {
  const file = fs.openSync(path, fs.OpenMode.READ_ONLY)
  try {
    const size = fs.statSync(file.fd).size
    if (size > 80 * 1024 * 1024) throw new Error('File exceeds 80 MiB')
    const data = new ArrayBuffer(size)
    let position = 0
    while (position < size) {
      const chunk = new ArrayBuffer(size - position)
      const count = fs.readSync(file.fd, chunk, { offset: position, length: size - position })
      if (count <= 0) throw new Error('Incomplete file read')
      new Uint8Array(data).set(new Uint8Array(chunk, 0, count), position)
      position += count
    }
    return new Uint8Array(data)
  } finally { fs.closeSync(file) }
}

export function writeBytes(path: string, data: Uint8Array): void {
  const file = fs.openSync(path, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC)
  try {
    let position = 0
    while (position < data.byteLength) {
      const count = fs.writeSync(file.fd, data.slice(position).buffer)
      if (count <= 0) throw new Error('Incomplete file write')
      position += count
    }
    fs.fsyncSync(file.fd)
  } finally { fs.closeSync(file) }
}
