import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { App, shardFileInfo } from '../src/ui/App'
import '../styles.css'

const modelId = 'Qwen/Qwen3.6-27B'
const source = `https://huggingface.co/${modelId}`

const files = [
  {
    id: 'shard-1',
    path: 'model-00001-of-00002.safetensors',
    name: 'model-00001-of-00002.safetensors',
    sizeBytes: 20,
    downloadUrl: 'https://example.test/model-00001-of-00002.safetensors',
  },
  {
    id: 'shard-2',
    path: 'model-00002-of-00002.safetensors',
    name: 'model-00002-of-00002.safetensors',
    sizeBytes: 20,
    downloadUrl: 'https://example.test/model-00002-of-00002.safetensors',
  },
]

const managedModel = {
  hub: 'huggingface',
  modelId,
  name: modelId,
  source,
  url: source,
  versions: [
    {
      id: 'main',
      name: 'main',
      modelType: 'lora',
      hash: '6a9e13bd6fc8f0983b9b99948120bc37f49c13e9',
      localState: 'partial',
      installed: {
        hub: 'huggingface',
        modelId,
        versionId: 'main',
        path: `/tmp/modomo-test/huggingface/${modelId}/main`,
        fileCount: 1,
        sizeBytes: 20,
      },
      manifestFiles: [
        ...files.map((file, index) => ({
          state: index === 0 ? 'completed' as const : 'not_downloaded' as const,
          updatedAt: '2026-08-08T00:00:00.000Z',
          localExists: index === 0,
          file: {
            id: file.id,
            path: file.path,
            name: file.name,
            sizeBytes: file.sizeBytes,
          },
        })),
        {
          state: 'failed' as const,
          updatedAt: '2026-08-08T00:00:00.000Z',
          localExists: false,
          error: 'mock config read failed',
          file: {
            id: 'config.json',
            path: 'config.json',
            name: 'config.json',
            sizeBytes: 42,
          },
        },
      ],
    },
  ],
}

const modelInfo = {
  hub: 'hf',
  source,
  id: modelId,
  name: modelId,
  url: source,
  versions: [
    {
      id: 'main',
      name: 'main',
      hash: '6a9e13bd6fc8f0983b9b99948120bc37f49c13e9',
      files,
      recommendedFileIds: files.map((file) => file.id),
      totalBytes: 40,
    },
  ],
}

const runningTask = {
  id: 'task-running-1',
  type: 'download',
  group: `hf:${modelId}:main`,
  state: 'running',
  createdAt: '2026-08-08T00:00:00.000Z',
  updatedAt: '2026-08-08T00:00:01.000Z',
  request: { source, versionId: 'main', fileIds: files.map((file) => file.id) },
  progress: {
    filesCompleted: 0,
    filesTotal: 2,
    completedBytes: 20,
    totalBytes: 40,
    files: files.map((file) => ({
      fileId: file.id,
      name: file.name,
      dest: file.path,
      status: 'downloading',
      completedBytes: 10,
      totalBytes: 20,
    })),
  },
}

class FakeEventSource {
  static instances: FakeEventSource[] = []

  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  closed = false

  constructor (readonly url: string) {
    FakeEventSource.instances.push(this)
  }

  emit (payload: unknown) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(payload) }))
  }

  close () {
    this.closed = true
  }
}

let root: Root | undefined
let container: HTMLDivElement | undefined

function jsonResponse (body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function installApiMocks (
  managedModels: unknown[] = [managedModel],
  resolvedModelInfo: unknown = modelInfo,
  webuiLinks: unknown[] = []
) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (url === '/api/health') {
      return jsonResponse({
        ok: true,
        version: '0.1.0',
        storageRoot: '/tmp/modomo-test',
        configDirectory: '/tmp/modomo-config',
        readonly: false,
        host: '127.0.0.1',
        port: 7862,
        downloadEngine: 'folder-proxy',
      })
    }
    if (url === '/api/config') return jsonResponse({})
    if (url === '/api/links/platforms') return jsonResponse({ platforms: [] })
    if (url === '/api/links/webui') {
      if (init?.method === 'POST') return jsonResponse({ link: {} }, 201)
      if (init?.method === 'DELETE') return jsonResponse({ ok: true })
      return jsonResponse({ root: '/tmp/modomo-test/prelude/webui', links: webuiLinks })
    }
    if (url === '/api/models') {
      return jsonResponse({ storageRoot: '/tmp/modomo-test', models: managedModels })
    }
    if (url.startsWith('/api/models/info?')) return jsonResponse(resolvedModelInfo)
    return jsonResponse({ error: `unexpected request: ${url}` }, 404)
  })

  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('EventSource', FakeEventSource as unknown as typeof EventSource)
  return fetchMock
}

function visibleCount (elements: Array<HTMLElement | SVGElement>) {
  return elements.filter((element) => element.getClientRects().length > 0).length
}

test('does not group a weight file whose declared shard count is one', () => {
  expect(shardFileInfo({
    id: 'single-shard',
    name: 'model.safetensors-00001-of-00001.safetensors',
    path: 'model.safetensors-00001-of-00001.safetensors',
  })).toBeUndefined()
  expect(shardFileInfo({
    id: 'multi-shard',
    name: 'model-00001-of-00002.safetensors',
    path: 'model-00001-of-00002.safetensors',
  })?.total).toBe(2)
})

async function clickVisible (elements: Array<HTMLElement | SVGElement>) {
  const element = elements.find((candidate) => candidate.getClientRects().length > 0)
  if (!element) throw new Error('missing visible element')
  await page.elementLocator(element).click()
}

function renderApp (path = '/models') {
  window.history.replaceState(null, '', path)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  root.render(<App />)
}

beforeEach(async () => {
  await page.viewport(462, 700)
  FakeEventSource.instances = []
  installApiMocks()
})

afterEach(() => {
  root?.unmount()
  container?.remove()
  root = undefined
  container = undefined
  vi.unstubAllGlobals()
})

test('streams download progress into the responsive model list', async () => {
  renderApp()

  await expect.element(page.getByText('全部模型', { exact: true })).toBeVisible()
  expect(visibleCount(page.getByRole('button', { name: '复制配置目录' }).elements())).toBe(0)
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
  await expect.poll(() => visibleCount(page.getByText(modelId, { exact: true }).elements())).toBe(1)
  await expect.poll(() => FakeEventSource.instances.length).toBe(1)

  FakeEventSource.instances[0]?.emit({ type: 'connected', tasks: [runningTask] })

  await expect.poll(() => page.getByText('下载中', { exact: true }).elements().length).toBeGreaterThan(0)
  await expect.poll(() => page.getByText('50%', { exact: true }).elements().length).toBeGreaterThan(0)
  await expect.poll(() => visibleCount(page.getByRole('button', { name: '管理', exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByRole('button', { name: '更多信息' }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByText('Hash 6a9e13bd6fc8', { exact: true }).elements())).toBe(1)
  expect(page.getByRole('button', { name: '刷新状态' }).elements().length).toBe(0)
  expect(visibleCount(page.getByRole('button', { name: /继续下载|下载所选文件|查看进度/ }).elements())).toBe(0)
})

test('keeps the desktop model table at a moderately narrow width', async () => {
  await page.viewport(700, 700)
  renderApp()

  await expect.poll(() => visibleCount(page.getByRole('table').elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByText(modelId, { exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByRole('button', { name: '管理', exact: true }).elements())).toBe(1)
})

test('filters and paginates model groups on the management page', async () => {
  const manyModels = Array.from({ length: 11 }, (_, index) => {
    const suffix = index + 1
    const nextModelId = `Acme/model-${suffix}`
    return {
      ...managedModel,
      modelId: nextModelId,
      name: `Model ${suffix}`,
      source: `https://huggingface.co/${nextModelId}`,
      url: `https://huggingface.co/${nextModelId}`,
    }
  })
  installApiMocks(manyModels)
  renderApp()

  await expect.element(page.getByLabelText('搜索模型')).toBeVisible()
  await expect.element(page.getByLabelText('模型来源')).toBeVisible()
  await expect.element(page.getByLabelText('模型状态')).toBeVisible()
  await expect.poll(() => visibleCount(page.getByText('Model 1', { exact: true }).elements())).toBe(1)
  expect(visibleCount(page.getByText('Model 11', { exact: true }).elements())).toBe(0)
  await expect.element(page.getByText('第 1/2 页', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await expect.poll(() => visibleCount(page.getByText('Model 11', { exact: true }).elements())).toBe(1)
  expect(visibleCount(page.getByText('Model 1', { exact: true }).elements())).toBe(0)

  const searchInput = page.getByLabelText('搜索模型').elements()[0]
  if (!searchInput) throw new Error('missing model search input')
  await page.elementLocator(searchInput).fill('Model 3')
  await expect.poll(() => visibleCount(page.getByText('Model 3', { exact: true }).elements())).toBe(1)
  await expect.element(page.getByText('筛选结果：1 个模型，1 个版本', { exact: true })).toBeVisible()
  await expect.element(page.getByText('第 1/1 页', { exact: true })).toBeVisible()
})

test('groups multiple versions under one model title', async () => {
  installApiMocks([{
    ...managedModel,
    versions: [
      ...managedModel.versions,
      {
        ...managedModel.versions[0],
        id: 'release',
        name: 'release',
        hash: '1234567890abcdef1234567890abcdef12345678',
      },
    ],
  }])
  renderApp()

  await expect.poll(() => visibleCount(page.getByText(modelId, { exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByText('2 个版本', { exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByText('main', { exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByText('release', { exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByRole('button', { name: '管理', exact: true }).elements())).toBe(2)
})

test('does not present a Civitai version as having a commit hash', async () => {
  installApiMocks([{
    ...managedModel,
    hub: 'civitai',
    modelId: '10415',
    name: '国风3 GuoFeng3',
    source: 'https://civitai.com/models/10415',
    url: 'https://civitai.com/models/10415',
    versions: [{
      ...managedModel.versions[0],
      id: '106289',
      name: 'v3.4',
      baseModel: 'SD 1.5',
    }],
  }])
  renderApp()

  await expect.poll(() => visibleCount(page.getByText('国风3 GuoFeng3', { exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByText('基底 SD 1.5', { exact: true }).elements())).toBe(1)
  expect(page.getByText(/^Hash /).elements().length).toBe(0)
  expect(page.getByText('版本 Hash', { exact: true }).elements().length).toBe(0)
})

test('keeps copyable configuration and download directories on the status page', async () => {
  renderApp('/status')

  await expect.element(page.getByText('/tmp/modomo-config', { exact: true })).toBeVisible()
  await expect.element(page.getByText('/tmp/modomo-test', { exact: true })).toBeVisible()
  await expect.element(page.getByRole('button', { name: '复制配置目录' })).toBeVisible()
  await expect.element(page.getByRole('button', { name: '复制下载目录' })).toBeVisible()
})

test('shows storage, binding and delete management from more information', async () => {
  renderApp()

  await expect.poll(() => visibleCount(page.getByText('部分下载', { exact: true }).elements())).toBe(1)
  expect(visibleCount(page.getByText('下载失败', { exact: true }).elements())).toBe(0)
  await expect.poll(() => visibleCount(page.getByRole('button', { name: '绑定', exact: true }).elements())).toBe(1)
  const moreInfoButtons = page.getByRole('button', { name: '更多信息' })
  await expect.poll(() => visibleCount(moreInfoButtons.elements())).toBe(1)
  await clickVisible(moreInfoButtons.elements())

  await expect.poll(() => visibleCount(page.getByText(`/tmp/modomo-test/huggingface/${modelId}/main`, { exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByText('绑定功能尚未接入，当前没有可读取的绑定记录', { exact: true }).elements())).toBe(1)
  await expect.poll(() => visibleCount(page.getByText('6a9e13bd6fc8f0983b9b99948120bc37f49c13e9', { exact: true }).elements())).toBe(1)
  expect(visibleCount(page.getByRole('button', { name: '管理绑定' }).elements())).toBe(0)
  await expect.poll(() => visibleCount(page.getByRole('button', { name: '删除本地文件' }).elements())).toBe(1)
})

test('opens a managed model through the browser route without repeating its title', async () => {
  renderApp()

  const modelButtons = page.getByRole('button', { name: modelId, exact: true })
  await expect.poll(() => visibleCount(modelButtons.elements())).toBe(1)
  await clickVisible(modelButtons.elements())

  await expect.element(page.getByRole('button', { name: '返回模型管理' })).toBeVisible()
  await expect.element(page.getByRole('link', { name: '打开模型官网', exact: true })).toBeVisible()
  expect(page.getByRole('link', { name: '打开', exact: true }).elements().length).toBe(0)
  await expect.element(page.getByRole('button', { name: '继续下载所选文件' })).toBeVisible()
  await expect.element(page.getByText('未绑定应用', { exact: true })).toBeVisible()
  await expect.element(page.getByRole('button', { name: '绑定', exact: true })).toBeVisible()
  expect(page.getByText('文件下载', { exact: true }).elements().length).toBe(0)
  await expect.element(page.getByText('Hash 6a9e13bd6fc8', { exact: true })).toBeVisible()
  expect(page.getByText('下一步', { exact: true }).elements().length).toBe(0)
  await expect.poll(() => visibleCount(page.getByText('部分完成', { exact: true }).elements())).toBeGreaterThan(0)
  await expect.poll(() => visibleCount(page.getByText(/1 个文件 · 已选 1 个/).elements())).toBe(1)
  await expect.poll(() => page.getByText(modelId, { exact: true }).elements().length).toBe(1)
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
  expect(window.location.pathname).toBe(`/models/huggingface/${encodeURIComponent(modelId)}`)
  expect(window.location.search).toBe('?version=main')

  await page.getByRole('button', { name: '返回模型管理' }).click()
  await expect.poll(() => window.location.pathname).toBe('/models')
})

test('opens an existing model binding in a configuration dialog', async () => {
  const link = {
    id: 'link-deep',
    hub: 'huggingface',
    modelId,
    versionId: 'main',
    filePath: files[0]?.path,
    modelType: 'lora',
    kind: 'relative-symlink',
    sourcePath: `/tmp/modomo-test/huggingface/${modelId}/main/${files[0]?.path}`,
    targetPath: '/tmp/modomo-test/prelude/webui/models/Lora/model.safetensors',
    sourceRelativePath: `../../../huggingface/${modelId}/main/${files[0]?.path}`,
    targetRelativePath: 'models/Lora/model.safetensors',
    status: 'active',
    createdAt: '2026-08-08T00:00:00.000Z',
  }
  installApiMocks([managedModel], modelInfo, [link])
  renderApp(`/models/huggingface/${encodeURIComponent(modelId)}?version=main`)

  const bindingButton = page.getByRole('button', { name: '打开 WebUI 绑定配置', exact: true })
  await expect.element(bindingButton).toBeVisible()
  await bindingButton.click()

  await expect.element(page.getByRole('dialog')).toBeVisible()
  await expect.element(page.getByText('WebUI 绑定配置', { exact: true })).toBeVisible()
  await expect.element(page.getByText('相对软链接', { exact: true })).toBeVisible()
  await expect.element(page.getByText('models/Lora/model.safetensors', { exact: true })).toBeVisible()
  await expect.element(page.getByRole('button', { name: '解绑', exact: true })).toBeVisible()
  expect(window.location.pathname).toBe(`/models/huggingface/${encodeURIComponent(modelId)}`)
  expect(window.location.search).toBe('?version=main')
})

test('does not repeat completed download state as disabled download controls', async () => {
  const installedVersion = {
    ...managedModel.versions[0],
    localState: 'installed',
    installed: {
      ...managedModel.versions[0].installed,
      fileCount: files.length,
      sizeBytes: 40,
    },
    manifestFiles: files.map((file) => ({
      state: 'completed' as const,
      updatedAt: '2026-08-08T00:00:00.000Z',
      localExists: true,
      file: {
        id: file.id,
        path: file.path,
        name: file.name,
        sizeBytes: file.sizeBytes,
      },
    })),
  }
  installApiMocks([{ ...managedModel, versions: [installedVersion] }])
  renderApp(`/models/huggingface/${encodeURIComponent(modelId)}?version=main`)

  await expect.element(page.getByText('已安装', { exact: true })).toBeVisible()
  await expect.poll(() => visibleCount(page.getByText('1 个文件 · 40 B', { exact: true }).elements())).toBe(1)
  expect(page.getByRole('button', { name: '已全部下载', exact: true }).elements().length).toBe(0)
  expect(page.getByRole('button', { name: '推荐缺失项', exact: true }).elements().length).toBe(0)
  expect(page.getByRole('button', { name: '全选未下载', exact: true }).elements().length).toBe(0)
})

test('opens model-scoped WebUI binding in a dialog and infers its type', async () => {
  const fetchMock = installApiMocks()
  renderApp('/models')

  const bindButtons = page.getByRole('button', { name: '绑定', exact: true })
  await expect.poll(() => visibleCount(bindButtons.elements())).toBe(1)
  await clickVisible(bindButtons.elements())

  await expect.element(page.getByRole('dialog')).toBeVisible()
  await expect.element(page.getByText('绑定到 WebUI', { exact: true })).toBeVisible()
  await expect.element(page.getByRole('combobox', { name: 'WebUI 类型' })).toHaveTextContent('LoRA · Lora')
  await expect.element(page.getByRole('combobox', { name: '绑定方式' })).toHaveTextContent('相对软链接（推荐）')
  expect(window.location.pathname).toBe('/models')
  await page.getByRole('button', { name: '创建绑定' }).click()

  await expect.poll(() => fetchMock.mock.calls.some(([url, init]) => {
    if (url !== '/api/links/webui' || init?.method !== 'POST') return false
    const body = JSON.parse(String(init.body)) as { kind?: string; filePath?: string }
    return body.kind === 'relative-symlink' && body.filePath === files[0]?.path
  })).toBe(true)
})

test('keeps the application binding page focused on status', async () => {
  renderApp('/links')

  await expect.element(page.getByText('应用绑定状态', { exact: true })).toBeVisible()
  await expect.element(page.getByText('WebUI 目录：/tmp/modomo-test/prelude/webui', { exact: true })).toBeVisible()
  expect(page.getByRole('button', { name: '创建绑定' }).elements().length).toBe(0)
  expect(page.getByRole('combobox', { name: '模型文件' }).elements().length).toBe(0)
})

test('uses an in-app confirmation dialog when unlinking', async () => {
  const link = {
    id: 'link-1',
    hub: 'huggingface',
    modelId,
    versionId: 'main',
    filePath: files[0]?.path,
    modelType: 'lora',
    kind: 'relative-symlink',
    sourcePath: `/tmp/modomo-test/huggingface/${modelId}/main/${files[0]?.path}`,
    targetPath: '/tmp/modomo-test/prelude/webui/models/Lora/model.safetensors',
    sourceRelativePath: `../../../huggingface/${modelId}/main/${files[0]?.path}`,
    targetRelativePath: 'models/Lora/model.safetensors',
    status: 'active',
    createdAt: '2026-08-08T00:00:00.000Z',
  }
  const nativeConfirm = vi.spyOn(window, 'confirm')
  const fetchMock = installApiMocks([managedModel], modelInfo, [link])
  renderApp('/links')

  await expect.element(page.getByRole('button', { name: '解绑', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '解绑', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await expect.element(dialog).toBeVisible()
  await expect.element(page.getByText('解除应用绑定？', { exact: true })).toBeVisible()
  await expect.element(page.getByText('只会删除这个应用绑定，不会删除原始模型文件。', { exact: true })).toBeVisible()
  await expect.element(dialog.getByText('models/Lora/model.safetensors', { exact: true })).toBeVisible()
  expect(nativeConfirm).not.toHaveBeenCalled()

  await page.getByRole('button', { name: '确认解绑', exact: true }).click()
  await expect.poll(() => fetchMock.mock.calls.some(([url, init]) => url === '/api/links/webui' && init?.method === 'DELETE')).toBe(true)
})
