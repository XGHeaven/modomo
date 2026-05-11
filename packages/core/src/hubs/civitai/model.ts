import { Modomo } from '../../manager'
import { ModelFile, ModelVersion } from '../../type'
import { AbstractModel, AbstractModelFile, AbstractModelVersion } from '../model'
import { ModelResponse, ModelVersionResponse } from './api'
import { parseModelFormat, parseModelHubFile, parseModelTypeFromVersion } from './hub'

export class CivitaiModel extends AbstractModel {
  constructor (modomo: Modomo, id: string, public cache: ModelResponse) {
    super(modomo, id, cache.name)
  }

  override async versions (): Promise<ModelVersion[]> {
    return this.cache.modelVersions.map(version => {
      return new CivitaiModelVersion(this, version.id.toString(), version.name, version)
    })
  }
}

export class CivitaiModelVersion extends AbstractModelVersion {
  constructor (model: CivitaiModel, id: string, name: string, public _versionCache: ModelVersionResponse) {
    super(model, id, name)
  }

  override async files (): Promise<ModelFile[]> {
    const version = this._versionCache
    const modelType = parseModelTypeFromVersion(version)
    const primaryFile = version.files.find(file => file.primary)
    if (!primaryFile) {
      return []
    }

    const file = new CivitaiModelFile(this, version.files.map(file => parseModelHubFile(version.modelId.toString(), version.id.toString(), file)), primaryFile.id.toString(), primaryFile.name, modelType, parseModelFormat(primaryFile))
    return [
      file
    ]
  }

  override get images (): string[] {
    return this._versionCache.images.map(image => image.url)
  }
}

export class CivitaiModelFile extends AbstractModelFile {
}
