import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Downloader } from './downloader'

export interface BuiltinDownloadProgress {
  dest: string
  completedBytes: number
  totalBytes?: number
}

export interface BuiltinDownloaderOptions {
  onProgress?: (progress: BuiltinDownloadProgress) => void
}

function parseContentLength (value: string | null): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

async function existingSize (filePath: string): Promise<number> {
  try {
    const stat = await fsp.stat(filePath)
    return stat.isFile() ? stat.size : 0
  } catch {
    return 0
  }
}

export class BuiltinDownloader extends Downloader<string> {
  constructor (private options: BuiltinDownloaderOptions = {}) {
    super()
  }

  async downloadFile (url: string, dest: string): Promise<string> {
    await fsp.mkdir(path.dirname(dest), { recursive: true })
    const size = await existingSize(dest)
    const headers: Record<string, string> = {
      'user-agent': 'modomo-downloader/1.0',
    }
    if (size > 0) {
      headers.range = `bytes=${size}-`
    }

    const res = await fetch(url, {
      redirect: 'follow',
      headers,
    })

    if (res.status === 416 && size > 0) {
      this.options.onProgress?.({ dest, completedBytes: size, totalBytes: size })
      return dest
    }

    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`)
    }

    const contentLength = parseContentLength(res.headers.get('content-length'))
    if (size > 0 && res.status === 200 && contentLength === size) {
      this.options.onProgress?.({ dest, completedBytes: size, totalBytes: size })
      return dest
    }

    const append = size > 0 && res.status === 206
    const initialBytes = append ? size : 0
    const totalBytes = contentLength === undefined ? undefined : initialBytes + contentLength
    let completedBytes = initialBytes
    this.options.onProgress?.({ dest, completedBytes, totalBytes })
    const progress = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        completedBytes += chunk.length
        this.options.onProgress?.({ dest, completedBytes, totalBytes })
        callback(null, chunk)
      },
    })
    await pipeline(
      Readable.fromWeb(res.body as import('node:stream/web').ReadableStream),
      progress,
      fs.createWriteStream(dest, { flags: append ? 'a' : 'w' })
    )
    this.options.onProgress?.({ dest, completedBytes, totalBytes: totalBytes ?? completedBytes })
    return dest
  }

  override async getDownloadStatus (id: string): Promise<{ id: string }> {
    return { id }
  }
}
