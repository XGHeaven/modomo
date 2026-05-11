export enum ModelType {
  CheckPoint = 'checkpoint',
  Lora = 'lora',
  ControlNet = 'controlnet',
  Embedding = 'embedding',
}

export enum ModelFormat {
  TensorFlow = 'tensorflow',
  SafeTensor = 'safetensor',
  CKPT = 'ckpt',
  Other = 'other'
}

export enum ModelHub {
  Civit = 'civitai',
  Hf = 'hf'
}

export interface ModelInfo {
  modelId: string
  versionId: string
  snapshot: string[]
  type: ModelInfo
}

export interface Model {
  id: string
  name: string
  isInstalled: () => Promise<boolean>
  versions: () => Promise<ModelVersion[]>
}

export interface ModelVersion {
  id: string
  modelId: string
  name: string
  images: string[]
  isInstalled: () => Promise<boolean>
}

export interface ModelFile {
  modelId: string
  versionId: string
  name: string
  // primary file id
  primary: string
  // all files
  files: HubFile[]
  type: ModelType
  format: ModelFormat
  isInstalled: () => Promise<boolean>
}

export interface HubFile {
  id: string
  path: string
  modelId: string
  versionId: string
}
