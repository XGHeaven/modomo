import { Modomo } from '../../manager'
import { HubFile, Model, ModelFile, ModelFormat, ModelType, ModelVersion } from '../../type'
import { Hub } from '../hub'
import { ModelResponse, CivitaiModelFile, ModelVersionResponse } from './api'
import { CivitaiModel } from './model'
import * as path from 'path'

interface CivitaiHubFile extends HubFile {
  _raw: CivitaiModelFile
}

export interface CivitaiHubModel extends Model {
  _raw: ModelResponse
}

export interface CivitaiHubModelVersion extends ModelVersion {
  _raw: ModelVersionResponse
}

export class CivitaiHub extends Hub {
  constructor (modomo: Modomo) {
    super(modomo, 'civitai')
  }

  override async getFilesFromVersion (version: CivitaiHubModelVersion): Promise<ModelFile[]> {
    return parseModelVersionFiles(version._raw)
  }

  override async getModelById (modelId: string): Promise<Model> {
    const model = await requestModel(modelId)
    return parseModel(model)
  }

  override async getVersionsFromModel (model: CivitaiHubModel): Promise<CivitaiHubModelVersion[]> {
    return model._raw.modelVersions.map(version => parseModelVersion(version))
  }

  override async getFileDownloadLink (file: CivitaiHubFile): Promise<string> {
    return file._raw.downloadUrl
  }

  override async getFilePath (file: CivitaiHubFile): Promise<string> {
    return path.join(this.name, file.modelId, file.versionId, file.path)
  }

  override async getModels (): Promise<Model[]> {
    return []
  }

  override async initModel (_model: Model): Promise<boolean> {
    return true
  }

  override async initVersion (_version: ModelVersion): Promise<boolean> {
    return true
  }

  override async getModel (modelId: string): Promise<Model | null> {
    let cache: ModelResponse
    const jsonFilePath = path.join(this.name, modelId, '.modomo', 'info.json')
    if (await this.modomo.fs.exists(jsonFilePath)) {
      cache = JSON.parse(await this.modomo.fs.readFile(jsonFilePath))
    } else {
      cache = await requestModel(modelId)
    }
    return new CivitaiModel(this.modomo, modelId, cache)
  }
}

async function requestModel (modelId: string) {
  const resp = await fetch(`https://civitai.com/api/v1/models/${modelId}`)
  const metadata = (await resp.json()) as ModelResponse
  metadata.modelVersions.forEach(version => {
    version.modelId = metadata.id
    version.model = {
      name: metadata.name,
      type: metadata.type,
      nsfw: metadata.nsfw,
      poi: metadata.poi
    }
  })
  return metadata
}

function parseModel (model: ModelResponse): CivitaiHubModel {
  return {
    id: model.id.toString(),
    name: model.name,
    _raw: model,
    isInstalled: async () => false,
    versions: async () => model.modelVersions.map((v) => parseModelVersion(v)),
  }
}

function parseModelVersion (version: ModelVersionResponse): CivitaiHubModelVersion {
  return {
    id: version.id.toString(),
    name: version.name,
    modelId: version.modelId.toString(),
    _raw: version,
    images: [],
    isInstalled: async () => false,
  }
}

function parseModelVersionFiles (version: ModelVersionResponse): ModelFile[] {
  const modelType = parseModelTypeFromVersion(version)
  const primaryFile = version.files.find(file => file.primary)
  if (!primaryFile) {
    return []
  }
  const file: ModelFile = {
    name: primaryFile.name,
    primary: primaryFile.id.toString(),
    modelId: version.modelId.toString(),
    versionId: version.id.toString(),
    type: modelType,
    format: parseModelFormat(primaryFile),
    files: version.files.map(file => parseModelHubFile(version.modelId.toString(), version.id.toString(), file)),
    isInstalled: async () => false,
  }
  return [
    file
  ]
}

export function parseModelHubFile (modelId: string, versionId: string, file: CivitaiModelFile): CivitaiHubFile {
  return {
    id: file.id.toString(),
    path: file.name,
    _raw: file,
    modelId,
    versionId
  }
}

export function parseModelTypeFromVersion (version: ModelVersionResponse): ModelType {
  switch (version.model.type) {
    case 'LORA': return ModelType.Lora
    case 'Checkpoint': return ModelType.CheckPoint
    case 'Controlnet': return ModelType.ControlNet
    default: throw new Error(`Unknown model type: ${version.model.type}`)
  }
}

export function parseModelFormat (file: CivitaiModelFile): ModelFormat {
  switch (file.metadata?.format) {
    case 'PickleTensor': return ModelFormat.SafeTensor
    case 'TensorFlow': return ModelFormat.TensorFlow
    default: return ModelFormat.Other
  }
}
