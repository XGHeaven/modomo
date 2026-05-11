import { Modomo } from '../manager'
import { HubFile, Model, ModelFile, ModelFormat, ModelType, ModelVersion } from '../type'
import { Hub } from './hub'
import { fileDownloadInfo, listFiles } from '@huggingface/hub'
import * as path from 'path'

const HUB_URL = 'https://huggingface.co'

export interface HuggingFaceHubOptions {
  hubUrl?: string
}

const extRegExp = /\.(safetensors|ckpt)$/i

export class HuggingFaceHub extends Hub {
  private hubUrl: string

  constructor (modomo: Modomo, options: HuggingFaceHubOptions = {}) {
    super(modomo, 'huggingface')
    this.hubUrl = options.hubUrl || HUB_URL
  }

  override async getModelById (modelId: string): Promise<Model> {
    return {
      id: modelId,
      name: modelId,
      isInstalled: async () => false,
      versions: async () => [
        {
          id: 'main',
          name: 'main',
          modelId,
          images: [],
          isInstalled: async () => false,
        },
      ],
    }
  }

  override async getFilesFromVersion (version: ModelVersion): Promise<ModelFile[]> {
    const files = listFiles({
      repo: version.modelId,
      recursive: true,
      revision: version.id,
      hubUrl: this.hubUrl
    })

    const modelFiles: ModelFile[] = []

    for await (const file of files) {
      if (file.type === 'directory') {
        continue
      }
      const filename = path.basename(file.path)
      const match = filename.match(extRegExp)
      if (match) {
        modelFiles.push({
          modelId: version.modelId,
          versionId: version.id,
          name: filename,
          primary: file.path,
          type: ModelType.CheckPoint,
          files: [{
            modelId: version.modelId,
            versionId: version.id,
            path: file.path,
            id: file.path
          }],
          format: parseFormat(match[1]),
          isInstalled: async () => false,
        })
      }
    }

    return modelFiles
  }

  override async getVersionsFromModel (model: Model): Promise<ModelVersion[]> {
    return [{
      id: 'main',
      name: 'main',
      modelId: model.id,
      images: [],
      isInstalled: async () => false,
    }]
  }

  override async getFilePath (file: HubFile): Promise<string> {
    return file.path
  }

  override async getModel (modelId: string): Promise<Model | null> {
    return this.getModelById(modelId)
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

  override async getFileDownloadLink (file: HubFile): Promise<string> {
    const info = await fileDownloadInfo({ repo: file.modelId, path: file.path })
    let downloadLink: string
    if (info?.downloadLink) {
      downloadLink = info.downloadLink
    } else {
      downloadLink = `${HUB_URL}/${file.modelId}/raw/main/${file.path}`
    }

    return downloadLink
  }
}

function parseFormat (ext: string): ModelFormat {
  ext = ext.toLowerCase()
  if (ext === 'safetensors') {
    return ModelFormat.SafeTensor
  }

  if (ext === 'ckpt') {
    return ModelFormat.CKPT
  }

  return ModelFormat.Other
}
