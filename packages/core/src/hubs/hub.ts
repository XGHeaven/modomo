import { Modomo } from '../manager'
import { HubFile, Model, ModelFile, ModelVersion } from '../type'

// export interface HubFile {
//   modelId: string
//   versionId: string
//   path: string
//   filename: string
// }

// export interface ModelInfo {
//   name: string
//   versions: string[]
// }

// export interface VersionFile {
//   version: ModelVersion
//   files: HubFile[]
// }

export abstract class Hub {
  constructor (protected modomo: Modomo, public name: string) {
    modomo.hub = this
  }

  abstract getFilesFromVersion (version: ModelVersion): Promise<ModelFile[]>

  abstract getVersionsFromModel (model: Model): Promise<ModelVersion[]>

  abstract getModelById (modelId: string): Promise<Model>

  abstract getFileDownloadLink (file: HubFile): Promise<string>

  abstract getFilePath (file: HubFile): Promise<string>

  abstract getModel (modelId: string): Promise<Model | null>

  abstract getModels (): Promise<Model[]>

  abstract initModel (model: Model): Promise<boolean>
  abstract initVersion (version: ModelVersion): Promise<boolean>
}
