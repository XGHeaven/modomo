import type { Modomo } from '../manager'
import { HubFile, Model, ModelFile, ModelFormat, ModelType, ModelVersion } from '../type'

export abstract class AbstractModel implements Model {
  constructor (public modomo: Modomo, public id: string, public name: string) {
  }

  async isInstalled (): Promise<boolean> {
    if (this.modomo.hub) {
      return true
    }
    return false
  }

  abstract versions (): Promise<ModelVersion[]>
}

export abstract class AbstractModelVersion implements ModelVersion {
  modelId: string
  protected modomo: Modomo
  constructor (protected model: AbstractModel, public id: string, public name: string) {
    this.modelId = model.id
    this.modomo = model.modomo
  }

  async isInstalled (): Promise<boolean> {
    return false
  }

  abstract get images (): string[]
  abstract files (): Promise<ModelFile[]>
}

export abstract class AbstractModelFile implements ModelFile {
  modelId: string
  versionId: string
  constructor (public version: AbstractModelVersion, public files: HubFile[], public primary: string, public name: string, public type: ModelType, public format: ModelFormat) {
    this.versionId = version.id
    this.modelId = version.modelId
  }

  async isInstalled (): Promise<boolean> {
    return false
  }
}
