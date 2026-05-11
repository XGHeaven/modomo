import { ModelType } from '../type'
import { Linker } from './linker'
import { FileSystem } from '../fs/fs'
import * as path from 'path'

const FolderMap: Record<ModelType, string> = {
  [ModelType.CheckPoint]: 'Stable-diffusion',
  [ModelType.ControlNet]: 'ControlNet',
  [ModelType.Embedding]: 'embeddings',
  [ModelType.Lora]: 'Lora'
}

const namespace = 'webui'

export class WebuiLinker extends Linker {
  constructor (protected storage: FileSystem) {
    super()
  }

  async getLinks () {

  }

  async link (type: ModelType, filePath: string): Promise<void> {
    const typeName = FolderMap[type]
    const filename = path.basename(filePath)
    const target = path.join('prelude', namespace, typeName, filename)
    const rel = path.relative(target, filePath)
    await this.storage.linkFile(target, rel)
  }
}
