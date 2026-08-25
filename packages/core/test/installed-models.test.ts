import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import {
  MODEL_FILE_MANIFEST_SUFFIX,
  deleteInstalledModel,
  getInstalledModelDetail,
  isModelFileManifestPath,
  listInstalledModels,
  resolveInstalledModelPath,
} from '../src/installed-models'

async function createStorage () {
  const storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'modomo-core-test-'))
  onTestFinished(async () => {
    await fs.rm(storageRoot, { recursive: true, force: true })
  })
  return storageRoot
}

async function writeStorageFile (storageRoot: string, relativePath: string, contents: Uint8Array) {
  const target = path.join(storageRoot, relativePath)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, contents)
  return target
}

test('recognizes only the reserved manifest suffix', () => {
  expect(MODEL_FILE_MANIFEST_SUFFIX).toBe('.modomo-manifest.json')
  expect(isModelFileManifestPath('model.bin.modomo-manifest.json')).toBe(true)
  expect(isModelFileManifestPath('model.bin.modomo-manifest.json.bak')).toBe(false)
  expect(isModelFileManifestPath('model.bin.manifest.json')).toBe(false)
})

test('lists payload files while excluding manifests from counts, sizes, and details', async () => {
  const storageRoot = await createStorage()
  const hfRoot = 'huggingface/acme/model/main'
  const civitaiRoot = 'civitai/123/456'

  await writeStorageFile(storageRoot, `${hfRoot}/weights/model.bin`, Buffer.alloc(11))
  await writeStorageFile(storageRoot, `${hfRoot}/tokenizer.json`, Buffer.alloc(7))
  await writeStorageFile(storageRoot, `${hfRoot}/notes.modomo-manifest.json.bak`, Buffer.alloc(3))
  await writeStorageFile(storageRoot, `${hfRoot}/weights/model.bin${MODEL_FILE_MANIFEST_SUFFIX}`, Buffer.alloc(101))
  await writeStorageFile(storageRoot, `${hfRoot}/tokenizer.json${MODEL_FILE_MANIFEST_SUFFIX}`, Buffer.alloc(89))
  await writeStorageFile(storageRoot, `${civitaiRoot}/model.safetensors`, Buffer.alloc(13))
  await writeStorageFile(storageRoot, `${civitaiRoot}/model.safetensors${MODEL_FILE_MANIFEST_SUFFIX}`, Buffer.alloc(73))
  await writeStorageFile(
    storageRoot,
    `huggingface/manifest-only/model/main/orphan.bin${MODEL_FILE_MANIFEST_SUFFIX}`,
    Buffer.alloc(53)
  )

  const models = await listInstalledModels(storageRoot)
  expect(models).toHaveLength(2)

  const huggingFace = models.find((model) => model.hub === 'huggingface')
  expect(huggingFace).toMatchObject({
    modelId: 'acme/model',
    versionId: 'main',
    fileCount: 3,
    sizeBytes: 21,
  })
  expect(huggingFace?.updatedAt).toBeTruthy()

  const civitai = models.find((model) => model.hub === 'civitai')
  expect(civitai).toMatchObject({
    modelId: '123',
    versionId: '456',
    fileCount: 1,
    sizeBytes: 13,
  })

  const detail = await getInstalledModelDetail(storageRoot, {
    hub: 'huggingface',
    modelId: 'acme/model',
    versionId: 'main',
  })
  expect(detail.files.map((file) => file.path)).toEqual([
    'notes.modomo-manifest.json.bak',
    'tokenizer.json',
    'weights/model.bin',
  ])
  expect(detail.files.reduce((sum, file) => sum + file.sizeBytes, 0)).toBe(21)

  await expect(listInstalledModels(storageRoot, { hub: 'hf' })).resolves.toEqual([
    expect.objectContaining({ modelId: 'acme/model' }),
  ])
  await expect(listInstalledModels(storageRoot, { query: 'ACME', version: 'MAIN' })).resolves.toEqual([
    expect.objectContaining({ modelId: 'acme/model' }),
  ])
})

test('deletes payload recursively while preserving adjacent manifests', async () => {
  const storageRoot = await createStorage()
  const versionRoot = path.join(storageRoot, 'huggingface/acme/model/main')
  const ref = { hub: 'huggingface' as const, modelId: 'acme/model', versionId: 'main' }

  const rootPayload = await writeStorageFile(storageRoot, 'huggingface/acme/model/main/model.bin', Buffer.alloc(5))
  const rootManifest = await writeStorageFile(
    storageRoot,
    `huggingface/acme/model/main/model.bin${MODEL_FILE_MANIFEST_SUFFIX}`,
    Buffer.alloc(41)
  )
  const nestedPayload = await writeStorageFile(storageRoot, 'huggingface/acme/model/main/nested/tokenizer.json', Buffer.alloc(9))
  const nestedManifest = await writeStorageFile(
    storageRoot,
    `huggingface/acme/model/main/nested/tokenizer.json${MODEL_FILE_MANIFEST_SUFFIX}`,
    Buffer.alloc(47)
  )
  await writeStorageFile(storageRoot, 'huggingface/acme/model/main/transient/cache.bin', Buffer.alloc(4))

  await expect(deleteInstalledModel(storageRoot, ref)).resolves.toMatchObject({ fileCount: 3, sizeBytes: 18 })
  await expect(fs.access(rootPayload)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(fs.access(nestedPayload)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(fs.access(path.join(versionRoot, 'transient'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(fs.access(rootManifest)).resolves.toBeUndefined()
  await expect(fs.access(nestedManifest)).resolves.toBeUndefined()
  await expect(listInstalledModels(storageRoot)).resolves.toEqual([])
  await expect(getInstalledModelDetail(storageRoot, ref)).rejects.toThrow('installed_model_not_found')
})

test('rejects unsafe model and version path segments', async () => {
  const storageRoot = await createStorage()

  expect(() => resolveInstalledModelPath(storageRoot, {
    hub: 'huggingface',
    modelId: 'acme/model/extra',
    versionId: 'main',
  })).toThrow('installed_model_invalid_model_id')
  expect(() => resolveInstalledModelPath(storageRoot, {
    hub: 'huggingface',
    modelId: 'acme/model',
    versionId: '..',
  })).toThrow('installed_model_invalid_version')
  expect(() => resolveInstalledModelPath(storageRoot, {
    hub: 'huggingface',
    modelId: 'acme/model',
    versionId: '..\\outside',
  })).toThrow('installed_model_invalid_version')
  expect(() => resolveInstalledModelPath(storageRoot, {
    hub: 'civitai',
    modelId: '..',
    versionId: 'main',
  })).toThrow('installed_model_invalid_model_id')
  expect(() => resolveInstalledModelPath(storageRoot, {
    hub: 'civitai',
    modelId: '123/456',
    versionId: 'main',
  })).toThrow('installed_model_invalid_model_id')
  expect(() => resolveInstalledModelPath(storageRoot, {
    hub: 'huggingface',
    modelId: 'acme\\nested/model',
    versionId: 'main',
  })).toThrow('installed_model_invalid_model_id')
  await expect(deleteInstalledModel(storageRoot, {
    hub: 'huggingface',
    modelId: 'acme/model',
    versionId: 'main',
  })).rejects.toThrow('installed_model_not_found')
})
