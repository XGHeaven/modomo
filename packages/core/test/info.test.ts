import { afterEach, expect, test, vi } from 'vitest'
import { getModelInfo } from '../src/info'
import { ModelType } from '../src/type'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('resolves the immutable Hugging Face commit hash for a revision', async () => {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = input.toString()
    if (url.endsWith('/api/models/acme/model/revision/release')) {
      return new Response(JSON.stringify({
        id: 'acme/model',
        sha: '0123456789abcdef0123456789abcdef01234567',
      }), { status: 200 })
    }
    if (url.includes('/api/models/acme/model/tree/release')) {
      return new Response(JSON.stringify([{
        type: 'file',
        path: 'model.safetensors',
        size: 42,
      }]), { status: 200 })
    }
    return new Response('{}', { status: 404, statusText: 'Not Found' })
  })
  vi.stubGlobal('fetch', fetchMock)

  const info = await getModelInfo('acme/model@release')

  expect(info.versions[0]?.hash).toBe('0123456789abcdef0123456789abcdef01234567')
  expect(info.versions[0]?.modelType).toBe(ModelType.CheckPoint)
  expect(fetchMock).toHaveBeenCalledWith(
    'https://huggingface.co/api/models/acme/model/revision/release',
    expect.any(Object)
  )
})

test('normalizes the Civitai model type at version level', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    id: 42,
    name: 'Example LoRA',
    modelVersions: [{
      id: 7,
      name: 'v1',
      baseModel: 'SD 1.5',
      model: { name: 'Example LoRA', type: 'LORA' },
      images: [{ url: 'https://image.civitai.com/example.webp', type: 'image' }],
      files: [{ id: 9, name: 'example.safetensors', primary: true }],
    }],
  }), { status: 200 })))

  const info = await getModelInfo('https://civitai.com/models/42')

  expect(info.versions[0]?.modelType).toBe(ModelType.Lora)
  expect(info.versions[0]?.imageUrl).toBe('https://image.civitai.com/example.webp')
  expect(info.versions[0]?.baseModel).toBe('SD 1.5')
})
