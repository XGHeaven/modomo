import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { ModelInfoResult } from '@modomo/core'
import { runDownloadJob, type DownloadJobUpdate } from '../src/commands/web-download.js'
import { createWebRuntime } from '../src/commands/web-runtime.js'
import { parseByteRate } from '../src/commands/web.js'
import { determineManagedLocalState } from '../src/commands/web-api.js'

test('does not treat a failed manifest with a stale payload as installed', () => {
  expect(determineManagedLocalState([{ localExists: true, state: 'failed' }], true)).toBe('partial')
  expect(determineManagedLocalState([{ localExists: true, state: 'completed' }], true)).toBe('installed')
})

test.each([
  ['10mb/s', 10 * 1024 * 1024],
  ['512kb/s', 512 * 1024],
  ['1.5m', Math.round(1.5 * 1024 * 1024)],
  ['0', 0],
  ['unlimited', 0],
])('parses folder proxy speed %s', (input, expected) => {
  expect(parseByteRate(input)).toBe(expected)
})

test.each([
  ['hub collection root', 'acme/model/weights/model.bin'],
  ['storage collection root', 'hf/acme/model/weights/model.bin'],
])('copies from a %s and reports real byte progress', async (_label, sourceRelativePath) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'modomo-web-download-test-'))
  const sourceRoot = path.join(tempRoot, 'source')
  const storageRoot = path.join(tempRoot, 'storage')
  const sourceFile = path.join(sourceRoot, sourceRelativePath)
  const payload = new Uint8Array(320 * 1024).fill(7)
  await fs.mkdir(path.dirname(sourceFile), { recursive: true })
  await fs.writeFile(sourceFile, payload)

  const runtime = createWebRuntime(
    storageRoot,
    { download: { engine: 'builtin' } },
    { root: sourceRoot, bytesPerSecond: 0 }
  )
  onTestFinished(async () => {
    await runtime.downloader.close()
    await fs.rm(tempRoot, { recursive: true, force: true })
  })
  const info: ModelInfoResult = {
    hub: 'hf',
    source: 'acme/model',
    id: 'acme/model',
    name: 'acme/model',
    url: 'https://huggingface.co/acme/model',
    versions: [{
      id: 'main',
      name: 'main',
      files: [{
        id: 'weights/model.bin',
        path: 'weights/model.bin',
        name: 'model.bin',
        sizeBytes: payload.length,
        downloadUrl: 'https://example.invalid/model.bin',
      }],
    }],
  }
  const updates: DownloadJobUpdate[] = []

  const result = await runDownloadJob(runtime, info, {
    source: info.source,
    versionId: 'main',
    fileIds: ['weights/model.bin'],
  }, (update) => updates.push(update))

  expect(result.ok).toBe(true)
  expect(result.results[0]?.message).toBe('folder proxy copy')
  const copied = await fs.readFile(path.join(storageRoot, 'huggingface/acme/model/main/weights/model.bin'))
  expect(copied.length).toBe(payload.length)
  expect(copied.every((byte) => byte === 7)).toBe(true)
  expect(updates.some((update) => update.type === 'file-progress' && update.completedBytes === payload.length))
    .toBe(true)
})

test('falls back to the requested Hugging Face ID when the canonical ID changed', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'modomo-web-alias-test-'))
  const sourceRoot = path.join(tempRoot, 'source')
  const storageRoot = path.join(tempRoot, 'storage')
  await fs.mkdir(path.join(sourceRoot, 'legacy/model'), { recursive: true })
  await fs.writeFile(path.join(sourceRoot, 'legacy/model/config.json'), new Uint8Array([1, 2, 3]))
  const runtime = createWebRuntime(
    storageRoot,
    { download: { engine: 'builtin' } },
    { root: sourceRoot, bytesPerSecond: 0 }
  )
  onTestFinished(async () => {
    await runtime.downloader.close()
    await fs.rm(tempRoot, { recursive: true, force: true })
  })
  const info: ModelInfoResult = {
    hub: 'hf',
    source: 'legacy/model',
    id: 'new-owner/model',
    name: 'new-owner/model',
    url: 'https://huggingface.co/new-owner/model',
    versions: [{
      id: 'main',
      name: 'main',
      files: [{ id: 'config.json', path: 'config.json', name: 'config.json', sizeBytes: 3 }],
    }],
  }

  const result = await runDownloadJob(runtime, info, {
    source: info.source,
    versionId: 'main',
    fileIds: ['config.json'],
  })

  expect(result.ok).toBe(true)
  await expect(fs.readFile(path.join(storageRoot, 'huggingface/new-owner/model/main/config.json')))
    .resolves.toHaveLength(3)
})
