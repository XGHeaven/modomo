import { Downloader } from './downloader'
import { FileSystem } from './fs'
import { Hub } from './hubs'

interface ModomoOptions {
  // storage?: Storage
}

export class Modomo {
  fs!: FileSystem
  hub!: Hub
  downloader!: Downloader
  constructor (private options: ModomoOptions = {}) {}
}
