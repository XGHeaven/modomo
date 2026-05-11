import { FileSystem } from '../fs'
import { HubFile, Model, ModelVersion } from '../type'
import { Storage } from './storage'
import * as path from 'path'

const PREFIX = 'civitai'
const MODEL_MARK_DIR = '.modomo'
const INFO_FILE = 'info.json'

export class CivitaiStorage extends Storage {
  constructor (private fs: FileSystem) {
    super()
  }

  async getModels (): Promise<Model[]> {
    const models: Model[] = []
    const files = await this.fs.readDir(PREFIX)
    for (const file of files) {
      if (file[0] === '.') {
        continue
      }
      const stat = await this.fs.stat(path.join(PREFIX, file))
      if (!stat) {
        continue
      }
      if (stat.type === 'dir') {
        const info = await this.getModel(file)
        if (info) {
          models.push(info)
        }
      }
    }

    return models
  }

  async getModel (id: string): Promise<Model | null> {
    const modomoFolder = path.join(PREFIX, id, MODEL_MARK_DIR)
    if (!await this.fs.exists(modomoFolder)) {
      return null
    }
    const infoPath = path.join(modomoFolder, INFO_FILE)
    if (!await this.fs.exists(infoPath)) {
      return null
    }
    return JSON.parse(await this.fs.readFile(infoPath))
  }

  async initModel (model: Model): Promise<boolean> {
    const folder = path.join(PREFIX, model.id)
    await this.fs.mkdir(folder)
    const modomoFolder = path.join(folder, MODEL_MARK_DIR)
    await this.fs.mkdir(modomoFolder)
    await this.fs.writeFile(path.join(modomoFolder, INFO_FILE), JSON.stringify(model))
    return true
  }

  override async getModelVersions (model: Model): Promise<ModelVersion[]> {
    const list = await this.fs.readDir(path.join(PREFIX, model.id))
    for (const dir of list) {
      if (dir[0] === '.') {
        continue
      }
    }
    return []
  }

  async getFilePath (file: HubFile): Promise<string> {
    return path.join(`/${PREFIX}/${file.modelId}/${file.versionId}`, file.path)
  }
}
