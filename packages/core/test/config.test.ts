import { afterEach, expect, test, vi } from 'vitest'
import { mergeUserConfig } from '../src/config/merge'
import { resolveUserConfigSync } from '../src/config/resolve'

afterEach(() => {
  vi.unstubAllEnvs()
})

test('preserves a configured builtin download proxy', () => {
  expect(mergeUserConfig({
    download: { engine: 'builtin', proxy: 'http://127.0.0.1:7890' },
  }).download).toMatchObject({
    engine: 'builtin',
    proxy: 'http://127.0.0.1:7890',
  })
})

test('allows the environment to override the download proxy', () => {
  vi.stubEnv('MODOMO_DOWNLOAD_PROXY', 'http://127.0.0.1:8899')
  expect(resolveUserConfigSync('/path/that/does/not/exist').download?.proxy)
    .toBe('http://127.0.0.1:8899')
})
