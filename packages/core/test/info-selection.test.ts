import { expect, test } from 'vitest'
import { getRecommendedModelInfoFiles } from '../src/info-selection'
import type { ModelInfoFile } from '../src/info'

function file (id: string, options: Partial<ModelInfoFile> = {}): ModelInfoFile {
  return {
    id,
    name: id,
    path: id,
    downloadUrl: `https://example.com/${id}`,
    ...options,
  }
}

test('Civitai defaults to primary files only', () => {
  const files = [
    file('preview.safetensors', { sizeBytes: 200 }),
    file('model.safetensors', { primary: true, sizeBytes: 100 }),
    file('config.json', { sizeBytes: 10 }),
  ]

  expect(getRecommendedModelInfoFiles(files, 'civitai').map((item) => item.id))
    .toEqual(['model.safetensors'])
})

test('Civitai falls back to the largest downloadable file without a primary', () => {
  const files = [
    file('small.safetensors', { sizeBytes: 100 }),
    file('large.safetensors', { sizeBytes: 200 }),
  ]

  expect(getRecommendedModelInfoFiles(files, 'civitai').map((item) => item.id))
    .toEqual(['large.safetensors'])
})
