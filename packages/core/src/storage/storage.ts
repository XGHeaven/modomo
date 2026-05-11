import { HubFile, Model, ModelVersion } from '../type'

export abstract class Storage {
  abstract getModels (): Promise<Model[]>
  abstract getModel (id: string): Promise<Model | null>
  abstract getModelVersions (model: Model): Promise<ModelVersion[]>
  abstract initModel (model: Model): Promise<boolean>
  abstract getFilePath (file: HubFile): Promise<string>
}
