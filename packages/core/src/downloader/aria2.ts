import { WebSocket as Aria2Websocket } from 'libaria2'
import { Downloader } from './downloader'
import * as path from 'path'

type ClientOptions = ConstructorParameters<typeof Aria2Websocket.Client>[0]

interface Aria2DownloaderOptions extends ClientOptions {
  pathPrefix?: string
}

export class Aria2Downloader extends Downloader<string> {
  client: Aria2Websocket.Client
  private pathPrefix?: string
  constructor (options: Aria2DownloaderOptions) {
    super()
    this.client = new Aria2Websocket.Client(options)
    this.pathPrefix = options.pathPrefix
  }

  async downloadFile (url: string, dest: string): Promise<string> {
    if (this.pathPrefix) {
      dest = path.join(this.pathPrefix, dest)
    }
    return this.client.addUri(url, {
      dir: path.dirname(dest),
      out: path.basename(dest),
      pause: true,
    })
  }

  async getDownloadStatus (id: string): Promise<any> {
    return this.client.tellStatus(id)
  }
}
