import { FileSystem } from '../fs/fs'
import { Downloader } from './downloader'
import * as path from 'path'

export class MockDownloader extends Downloader {
  constructor (private fs: FileSystem) {
    super()
  }

  async downloadFile (url: string, dest: string): Promise<string> {
    await this.fs.mkdir(path.dirname(dest))
    await this.fs.writeFile(dest, 'mock')
    return dest
  }

  override async getDownloadStatus (id: string): Promise<{ id: string }> {
    return { id: String(id) }
  }
}
