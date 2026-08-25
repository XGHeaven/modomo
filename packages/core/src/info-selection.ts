import * as path from 'path'
import type { ModelInfoFile, ModelInfoHub } from './info'

function isDocumentationFile (filePath: string): boolean {
  const base = path.posix.basename(filePath).toLowerCase()
  return base === '.gitattributes' ||
    base === '.gitignore' ||
    base === 'readme.md' ||
    base === 'readme.txt' ||
    base === 'license' ||
    base === 'license.txt' ||
    base === 'license.md'
}

function isWeightFile (filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return lower.endsWith('.safetensors') ||
    lower.endsWith('.bin') ||
    lower.endsWith('.gguf') ||
    lower.endsWith('.ckpt') ||
    lower.endsWith('.pt') ||
    lower.endsWith('.pth') ||
    lower.endsWith('.onnx')
}

function isWeightIndexFile (filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return lower.endsWith('.safetensors.index.json') ||
    lower.endsWith('.bin.index.json')
}

function isRuntimeConfigFile (filePath: string): boolean {
  const base = path.posix.basename(filePath).toLowerCase()
  return base === 'config.json' ||
    base === 'generation_config.json' ||
    base === 'tokenizer.json' ||
    base === 'tokenizer.model' ||
    base === 'tokenizer_config.json' ||
    base === 'special_tokens_map.json' ||
    base === 'vocab.json' ||
    base === 'vocab.txt' ||
    base === 'merges.txt' ||
    base === 'chat_template.jinja' ||
    base === 'preprocessor_config.json' ||
    base === 'video_preprocessor_config.json'
}

export function isRecommendedModelInfoFile (file: ModelInfoFile): boolean {
  const filePath = file.path || file.name
  if (!file.downloadUrl || isDocumentationFile(filePath)) {
    return false
  }
  if (file.primary === true) {
    return true
  }
  return isWeightFile(filePath) || isWeightIndexFile(filePath) || isRuntimeConfigFile(filePath)
}

function largestDownloadableFile (files: ModelInfoFile[]): ModelInfoFile | undefined {
  return [...files]
    .filter((file) => !!file.downloadUrl)
    .sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))[0]
}

export function getRecommendedModelInfoFiles (files: ModelInfoFile[], hub?: ModelInfoHub): ModelInfoFile[] {
  if (hub === 'civitai') {
    const primary = files.filter((file) => file.primary === true && !!file.downloadUrl)
    if (primary.length > 0) {
      return primary
    }
    const fallback = largestDownloadableFile(files)
    return fallback ? [fallback] : []
  }
  const recommended = files.filter(isRecommendedModelInfoFile)
  if (recommended.length > 0) {
    return recommended
  }
  const fallback = largestDownloadableFile(files)
  return fallback ? [fallback] : []
}
