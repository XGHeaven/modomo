import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { ModelType, WebuiLinkManager } from '../src'

async function fixture () {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'modomo-webui-links-'))
  const source = path.join(root, 'huggingface/acme/model/main/model.safetensors')
  await fs.mkdir(path.dirname(source), { recursive: true })
  await fs.writeFile(source, 'weights')
  onTestFinished(() => fs.rm(root, { recursive: true, force: true }))
  return { root, source }
}

test('creates a relative WebUI symlink and records its source', async () => {
  const { root, source } = await fixture()
  const manager = new WebuiLinkManager(root)
  const link = await manager.create({
    hub: 'huggingface',
    modelId: 'acme/model',
    versionId: 'main',
    filePath: 'model.safetensors',
    modelType: ModelType.CheckPoint,
  })

  expect(link.kind).toBe('relative-symlink')
  expect(link.targetRelativePath).toBe(path.join('Stable-diffusion', 'model.safetensors'))
  const rawTarget = await fs.readlink(link.targetPath)
  expect(path.isAbsolute(rawTarget)).toBe(false)
  expect(path.resolve(path.dirname(link.targetPath), rawTarget)).toBe(source)
  await expect(manager.list()).resolves.toMatchObject([{ id: link.id, status: 'active' }])
})

test('creates and removes a hard link without deleting the canonical file', async () => {
  const { root, source } = await fixture()
  const manager = new WebuiLinkManager(root)
  const link = await manager.create({
    hub: 'huggingface',
    modelId: 'acme/model',
    versionId: 'main',
    filePath: 'model.safetensors',
    modelType: ModelType.Lora,
    kind: 'hardlink',
  })

  const [sourceStat, targetStat] = await Promise.all([fs.stat(source), fs.stat(link.targetPath)])
  expect(targetStat.ino).toBe(sourceStat.ino)
  await manager.remove(link.id)
  await expect(fs.stat(source)).resolves.toBeDefined()
  await expect(fs.lstat(link.targetPath)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('is idempotent for the same binding and rejects a target name collision', async () => {
  const { root } = await fixture()
  const other = path.join(root, 'huggingface/other/model/main/model.safetensors')
  await fs.mkdir(path.dirname(other), { recursive: true })
  await fs.writeFile(other, 'other weights')
  const manager = new WebuiLinkManager(root)
  const input = {
    hub: 'huggingface' as const,
    modelId: 'acme/model',
    versionId: 'main',
    filePath: 'model.safetensors',
    modelType: ModelType.CheckPoint,
  }
  const first = await manager.create(input)
  const second = await manager.create(input)
  expect(second.id).toBe(first.id)

  await expect(manager.create({ ...input, modelId: 'other/model' }))
    .rejects.toThrow('webui_link_target_conflict')
})

test('refuses traversal outside the installed model version', async () => {
  const { root } = await fixture()
  const manager = new WebuiLinkManager(root)
  await expect(manager.create({
    hub: 'huggingface',
    modelId: 'acme/model',
    versionId: 'main',
    filePath: '../model.safetensors',
    modelType: ModelType.CheckPoint,
  })).rejects.toThrow('webui_link_invalid_file_path')
})

test('does not bind configuration or manifest files as WebUI models', async () => {
  const { root } = await fixture()
  const config = path.join(root, 'huggingface/acme/model/main/config.json')
  await fs.writeFile(config, '{}')
  const manager = new WebuiLinkManager(root)
  await expect(manager.create({
    hub: 'huggingface',
    modelId: 'acme/model',
    versionId: 'main',
    filePath: 'config.json',
    modelType: ModelType.CheckPoint,
  })).rejects.toThrow('webui_link_unsupported_file')
})
