import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  Link2,
  Loader2,
  PackageSearch,
  RefreshCw,
  Search,
  Server,
  Settings2,
  Trash2,
  ChevronLeft,
} from 'lucide-react'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Checkbox } from '../components/ui/checkbox'
import { Input } from '../components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Tabs } from '../components/ui/tabs'
import { cn } from '../lib/utils'

interface HealthPayload {
  ok: boolean
  version: string
  storageRoot: string
  readonly: boolean
  host: string
  port: number
  downloadEngine: string
}

interface ModelInfoFile {
  id: string
  path: string
  name: string
  sizeBytes?: number
  downloadUrl?: string
  primary?: boolean
  type?: string
  format?: string
}

interface ModelInfoVersion {
  id: string
  name: string
  files: ModelInfoFile[]
  recommendedFileIds?: string[]
  totalBytes?: number
  createdAt?: string
  updatedAt?: string
  baseModel?: string
}

interface ModelInfoResult {
  hub: 'hf' | 'civitai'
  source: string
  id: string
  name: string
  url: string
  description?: string | null
  tags?: string[]
  downloads?: number
  likes?: number
  updatedAt?: string
  totalBytes?: number
  versions: ModelInfoVersion[]
}

interface LinkPlatform {
  id: string
  implemented: boolean
  description: string
}

interface DownloadFileResult {
  fileId: string
  name: string
  dest: string
  status: 'completed' | 'failed' | 'skipped'
  message?: string
}

interface DownloadJobResult {
  ok: boolean
  hub: ModelInfoResult['hub']
  modelId: string
  versionId: string
  engine: string
  results: DownloadFileResult[]
  error?: string
}

interface InstalledModel {
  hub: 'huggingface' | 'civitai'
  modelId: string
  versionId: string
  path: string
  fileCount: number
  sizeBytes: number
  updatedAt?: string
}

interface InstalledModelsPayload {
  storageRoot: string
  models: InstalledModel[]
}

interface InstalledModelFile {
  path: string
  name: string
  sizeBytes: number
  updatedAt?: string
}

interface InstalledModelDetail {
  hub: InstalledModel['hub']
  modelId: string
  versionId: string
  fileCount: number
  sizeBytes: number
  updatedAt?: string
  files: InstalledModelFile[]
}

type Section = 'models' | 'library' | 'downloads' | 'links' | 'status'

const sections: Array<{ value: Section; label: string }> = [
  { value: 'models', label: '搜索' },
  { value: 'library', label: '已安装模型' },
  { value: 'downloads', label: '下载状态' },
  { value: 'links', label: '应用绑定' },
  { value: 'status', label: '状态' },
]

async function loadJson<T> (url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const payload = await response.json().catch(() => ({})) as { message?: string; error?: string }
  if (!response.ok) {
    throw new Error(payload.message || payload.error || `${response.status} ${response.statusText}`)
  }
  return payload as T
}

function formatBytes (value?: number): string {
  if (typeof value !== 'number') {
    return '-'
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = value
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

function formatNumber (value?: number): string {
  return typeof value === 'number' ? value.toLocaleString() : '-'
}

function defaultSelectedFileIds (version?: ModelInfoVersion): string[] {
  if (!version) {
    return []
  }
  if (version.recommendedFileIds && version.recommendedFileIds.length > 0) {
    return version.recommendedFileIds
  }
  const downloadable = version.files.filter((file) => file.downloadUrl)
  if (downloadable.length === 0) {
    return []
  }
  const largest = [...downloadable].sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))[0]
  return largest ? [largest.id] : []
}

export function App () {
  const [activeSection, setActiveSection] = useState<Section>('models')
  const [source, setSource] = useState('')
  const [health, setHealth] = useState<HealthPayload | null>(null)
  const [config, setConfig] = useState<unknown>(null)
  const [platforms, setPlatforms] = useState<LinkPlatform[]>([])
  const [installedModels, setInstalledModels] = useState<InstalledModel[]>([])
  const [libraryStorageRoot, setLibraryStorageRoot] = useState('')
  const [libraryHub, setLibraryHub] = useState('')
  const [libraryQuery, setLibraryQuery] = useState('')
  const [libraryVersionId, setLibraryVersionId] = useState('')
  const [info, setInfo] = useState<ModelInfoResult | null>(null)
  const [versionId, setVersionId] = useState('')
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set())
  const [events, setEvents] = useState<string[]>([])
  const [downloadResult, setDownloadResult] = useState<DownloadJobResult | null>(null)
  const [loadingInfo, setLoadingInfo] = useState(false)
  const [loadingLibrary, setLoadingLibrary] = useState(false)
  const [removingModelKey, setRemovingModelKey] = useState<string | null>(null)
  const [submittingDownload, setSubmittingDownload] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedVersion = useMemo(() => {
    return info?.versions.find((version) => version.id === versionId) ?? info?.versions[0]
  }, [info, versionId])

  const selectedFiles = useMemo(() => {
    if (!selectedVersion) {
      return []
    }
    return selectedVersion.files.filter((file) => selectedFileIds.has(file.id))
  }, [selectedFileIds, selectedVersion])

  async function refreshRuntime () {
    setRefreshing(true)
    try {
      const [nextHealth, nextConfig, links] = await Promise.all([
        loadJson<HealthPayload>('/api/health'),
        loadJson<unknown>('/api/config'),
        loadJson<{ platforms: LinkPlatform[] }>('/api/links/platforms'),
      ])
      setHealth(nextHealth)
      setConfig(nextConfig)
      setPlatforms(links.platforms)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRefreshing(false)
    }
  }

  async function inspectModel () {
    const trimmed = source.trim()
    if (!trimmed) {
      setError('请输入 Hugging Face 或 Civitai 地址')
      return
    }

    setLoadingInfo(true)
    setError(null)
    setDownloadResult(null)
    try {
      const nextInfo = await loadJson<ModelInfoResult>(`/api/models/info?source=${encodeURIComponent(trimmed)}`)
      const firstVersion = nextInfo.versions[0]
      setInfo(nextInfo)
      setVersionId(firstVersion?.id ?? '')
      setSelectedFileIds(new Set(defaultSelectedFileIds(firstVersion)))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingInfo(false)
    }
  }

  async function loadLibrary () {
    setLoadingLibrary(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (libraryHub) params.set('hub', libraryHub)
      if (libraryQuery.trim()) params.set('query', libraryQuery.trim())
      if (libraryVersionId.trim()) params.set('versionId', libraryVersionId.trim())
      const suffix = params.toString() ? `?${params.toString()}` : ''
      const payload = await loadJson<InstalledModelsPayload>(`/api/library/models${suffix}`)
      setInstalledModels(payload.models)
      setLibraryStorageRoot(payload.storageRoot)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingLibrary(false)
    }
  }

  async function removeInstalledModel (model: InstalledModel) {
    const label = `${model.hub} / ${model.modelId} @ ${model.versionId}`
    if (!window.confirm(`确定删除已安装模型？\n${label}`)) {
      return
    }

    const key = `${model.hub}-${model.modelId}-${model.versionId}`
    setRemovingModelKey(key)
    setError(null)
    try {
      await loadJson<{ ok: boolean }>('/api/library/models', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hub: model.hub,
          modelId: model.modelId,
          versionId: model.versionId,
        }),
      })
      await loadLibrary()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRemovingModelKey(null)
    }
  }

  async function submitDownload () {
    if (!info || !selectedVersion || selectedFiles.length === 0) {
      setError('请选择要下载的文件')
      return
    }

    setSubmittingDownload(true)
    setError(null)
    try {
      const result = await loadJson<DownloadJobResult>('/api/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: info.source,
          versionId: selectedVersion.id,
          fileIds: selectedFiles.map((file) => file.id),
        }),
      })
      setDownloadResult(result)
      setActiveSection('downloads')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSubmittingDownload(false)
    }
  }

  function toggleFile (file: ModelInfoFile, checked: boolean) {
    setSelectedFileIds((current) => {
      const next = new Set(current)
      if (checked) {
        next.add(file.id)
      } else {
        next.delete(file.id)
      }
      return next
    })
  }

  function selectRecommended () {
    if (!selectedVersion) {
      return
    }
    setSelectedFileIds(new Set(defaultSelectedFileIds(selectedVersion)))
  }

  function selectAll () {
    if (!selectedVersion) {
      return
    }
    setSelectedFileIds(new Set(selectedVersion.files.filter((file) => file.downloadUrl).map((file) => file.id)))
  }

  function handleAsyncError (e: unknown) {
    setError(e instanceof Error ? e.message : String(e))
  }

  useEffect(() => {
    refreshRuntime().catch(handleAsyncError)
    loadLibrary().catch(handleAsyncError)
    const eventSource = new EventSource('/api/events')
    eventSource.onmessage = (event) => {
      setEvents((current) => [event.data, ...current].slice(0, 8))
    }
    eventSource.onerror = () => {
      setEvents((current) => ['events disconnected', ...current].slice(0, 8))
      eventSource.close()
    }
    return () => {
      eventSource.close()
    }
  }, [])

  return (
    <main className='min-h-screen'>
      <div className='mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-5 md:px-6'>
        <header className='flex flex-col gap-3 border-b pb-4 lg:flex-row lg:items-center lg:justify-between'>
          <div>
            <div className='flex items-center gap-2'>
              <div className='flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground'>
                <FileDown className='h-5 w-5' />
              </div>
              <div>
                <h1 className='text-xl font-semibold'>Modomo</h1>
                <p className='text-sm text-muted-foreground'>本地模型管理台</p>
              </div>
            </div>
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            <RuntimeBadge health={health} />
            <Button
              variant='outline'
              size='sm'
              onClick={() => {
                refreshRuntime().catch(handleAsyncError)
              }}
              disabled={refreshing}
            >
              <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
              刷新
            </Button>
          </div>
        </header>

        <Tabs value={activeSection} onValueChange={(value) => setActiveSection(value as Section)} items={sections} />

        {error
          ? (
            <div className='rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive'>
              {error}
            </div>
            )
          : null}

        {activeSection === 'models'
          ? (
            <ModelSection
              source={source}
              loading={loadingInfo}
              onSourceChange={setSource}
              onInspect={() => {
                inspectModel().catch(handleAsyncError)
              }}
              info={info}
              selectedVersion={selectedVersion}
              selectedFileIds={selectedFileIds}
              onVersionChange={(nextVersionId) => {
                const nextVersion = info?.versions.find((version) => version.id === nextVersionId)
                setVersionId(nextVersionId)
                setSelectedFileIds(new Set(defaultSelectedFileIds(nextVersion)))
              }}
              onToggleFile={toggleFile}
              onSelectAll={selectAll}
              onSelectRecommended={selectRecommended}
              onDownload={() => {
                submitDownload().catch(handleAsyncError)
              }}
              submitting={submittingDownload}
              readonly={health?.readonly ?? false}
            />
            )
          : null}

        {activeSection === 'library'
          ? (
            <LibrarySection
              models={installedModels}
              storageRoot={libraryStorageRoot || health?.storageRoot || ''}
              hub={libraryHub}
              query={libraryQuery}
              versionId={libraryVersionId}
              loading={loadingLibrary}
              removingModelKey={removingModelKey}
              readonly={health?.readonly ?? false}
              onHubChange={setLibraryHub}
              onQueryChange={setLibraryQuery}
              onVersionIdChange={setLibraryVersionId}
              onRefresh={() => {
                loadLibrary().catch(handleAsyncError)
              }}
              onRemove={(model) => {
                removeInstalledModel(model).catch(handleAsyncError)
              }}
            />
            )
          : null}

        {activeSection === 'downloads'
          ? (
            <DownloadSection
              result={downloadResult}
              info={info}
              selectedVersion={selectedVersion}
              selectedFiles={selectedFiles}
              onDownload={() => {
                submitDownload().catch(handleAsyncError)
              }}
              submitting={submittingDownload}
              readonly={health?.readonly ?? false}
            />
            )
          : null}

        {activeSection === 'links' ? <LinksSection platforms={platforms} /> : null}

        {activeSection === 'status'
          ? (
            <StatusSection health={health} config={config} events={events} />
            )
          : null}
      </div>
    </main>
  )
}

function RuntimeBadge ({ health }: { health: HealthPayload | null }) {
  if (!health) {
    return <Badge variant='outline'>未连接</Badge>
  }
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <Badge variant={health.ok ? 'secondary' : 'destructive'}>
        <Activity className='h-3 w-3' />
        {health.ok ? '运行中' : '异常'}
      </Badge>
      <Badge variant='outline'>{health.downloadEngine}</Badge>
      {health.readonly ? <Badge variant='outline'>只读</Badge> : null}
    </div>
  )
}

function SearchBar ({
  source,
  loading,
  onSourceChange,
  onSubmit,
}: {
  source: string
  loading: boolean
  onSourceChange: (value: string) => void
  onSubmit: () => void
}) {
  return (
    <form
      className='flex w-full gap-2'
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <Input
        value={source}
        onChange={(event) => onSourceChange(event.target.value)}
        placeholder='Hugging Face repo / URL 或 Civitai URL'
      />
      <Button type='submit' disabled={loading}>
        {loading ? <Loader2 className='h-4 w-4 animate-spin' /> : <Search className='h-4 w-4' />}
        解析
      </Button>
    </form>
  )
}

function ModelSection ({
  source,
  loading,
  onSourceChange,
  onInspect,
  info,
  selectedVersion,
  selectedFileIds,
  onVersionChange,
  onToggleFile,
  onSelectAll,
  onSelectRecommended,
  onDownload,
  submitting,
  readonly,
}: {
  source: string
  loading: boolean
  onSourceChange: (value: string) => void
  onInspect: () => void
  info: ModelInfoResult | null
  selectedVersion?: ModelInfoVersion
  selectedFileIds: Set<string>
  onVersionChange: (versionId: string) => void
  onToggleFile: (file: ModelInfoFile, checked: boolean) => void
  onSelectAll: () => void
  onSelectRecommended: () => void
  onDownload: () => void
  submitting: boolean
  readonly: boolean
}) {
  if (!info) {
    return (
      <div className='flex flex-col gap-4'>
        <SearchBar
          source={source}
          loading={loading}
          onSourceChange={onSourceChange}
          onSubmit={onInspect}
        />
        <EmptyState />
      </div>
    )
  }

  const selectedCount = selectedVersion?.files.filter((file) => selectedFileIds.has(file.id)).length ?? 0

  return (
    <div className='flex flex-col gap-4'>
      <SearchBar
        source={source}
        loading={loading}
        onSourceChange={onSourceChange}
        onSubmit={onInspect}
      />
      <div className='grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]'>
        <Card>
          <CardHeader className='flex flex-col gap-3 md:flex-row md:items-start md:justify-between'>
            <div>
              <CardTitle>{info.name}</CardTitle>
              <CardDescription>{info.id}</CardDescription>
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge variant='outline'>{info.hub === 'hf' ? 'Hugging Face' : 'Civitai'}</Badge>
              <Button asChild variant='outline' size='sm'>
                <a href={info.url} target='_blank' rel='noreferrer'>
                  <ExternalLink className='h-4 w-4' />
                  打开
                </a>
              </Button>
            </div>
          </CardHeader>
          <CardContent className='flex flex-col gap-4'>
            <div className='grid gap-3 sm:grid-cols-3'>
              <Metric label='总大小' value={formatBytes(info.totalBytes)} />
              <Metric label='下载数' value={formatNumber(info.downloads)} />
              <Metric label='喜欢数' value={formatNumber(info.likes)} />
            </div>

            <div className='flex flex-col gap-3'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <Tabs
                  value={selectedVersion?.id ?? ''}
                  onValueChange={onVersionChange}
                  items={info.versions.map((version) => ({ value: version.id, label: version.name }))}
                />
                <div className='flex gap-2'>
                  <Button type='button' variant='outline' size='sm' onClick={onSelectRecommended}>
                    推荐
                  </Button>
                  <Button type='button' variant='outline' size='sm' onClick={onSelectAll}>
                    全选
                  </Button>
                </div>
              </div>

              <FileTable
                files={selectedVersion?.files ?? []}
                selectedFileIds={selectedFileIds}
                onToggleFile={onToggleFile}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>选择</CardTitle>
            <CardDescription>{selectedVersion?.name ?? '-'}</CardDescription>
          </CardHeader>
          <CardContent className='flex flex-col gap-4'>
            <div className='grid grid-cols-2 gap-3'>
              <Metric label='文件' value={String(selectedVersion?.files.length ?? 0)} />
              <Metric label='已选' value={String(selectedCount)} />
            </div>
            <div className='rounded-md border bg-muted/40 p-3 text-sm'>
              <div className='mb-1 text-muted-foreground'>下载大小</div>
              <div className='font-medium'>
                {formatBytes((selectedVersion?.files ?? [])
                  .filter((file) => selectedFileIds.has(file.id))
                  .reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0))}
              </div>
            </div>
            <Button type='button' onClick={onDownload} disabled={readonly || submitting || selectedCount === 0}>
              {submitting ? <Loader2 className='h-4 w-4 animate-spin' /> : <Download className='h-4 w-4' />}
              提交下载
            </Button>
            {readonly ? <p className='text-sm text-muted-foreground'>当前服务以只读模式运行。</p> : null}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function FileTable ({
  files,
  selectedFileIds,
  onToggleFile,
}: {
  files: ModelInfoFile[]
  selectedFileIds: Set<string>
  onToggleFile: (file: ModelInfoFile, checked: boolean) => void
}) {
  if (files.length === 0) {
    return <div className='rounded-md border p-6 text-sm text-muted-foreground'>没有可展示的文件。</div>
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className='w-10' />
          <TableHead>文件</TableHead>
          <TableHead>类型</TableHead>
          <TableHead className='text-right'>大小</TableHead>
          <TableHead className='w-24 text-right'>链接</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {files.map((file) => (
          <TableRow key={file.id}>
            <TableCell>
              <Checkbox
                checked={selectedFileIds.has(file.id)}
                disabled={!file.downloadUrl}
                onCheckedChange={(checked) => onToggleFile(file, checked === true)}
                aria-label={`选择 ${file.name}`}
              />
            </TableCell>
            <TableCell>
              <div className='flex min-w-0 flex-col gap-1'>
                <span className='truncate font-medium'>{file.name}</span>
                <span className='truncate text-xs text-muted-foreground'>{file.path}</span>
              </div>
            </TableCell>
            <TableCell>
              <div className='flex flex-wrap gap-1'>
                {file.primary ? <Badge variant='secondary'>primary</Badge> : null}
                {file.type ? <Badge variant='outline'>{file.type}</Badge> : null}
                {file.format ? <Badge variant='outline'>{file.format}</Badge> : null}
              </div>
            </TableCell>
            <TableCell className='text-right'>{formatBytes(file.sizeBytes)}</TableCell>
            <TableCell className='text-right'>
              {file.downloadUrl
                ? (
                  <div className='flex justify-end gap-1'>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      title='复制链接'
                      onClick={() => {
                        navigator.clipboard.writeText(file.downloadUrl ?? '').catch(() => undefined)
                      }}
                    >
                      <Copy className='h-4 w-4' />
                    </Button>
                    <Button asChild variant='ghost' size='icon' title='打开链接'>
                      <a href={file.downloadUrl} target='_blank' rel='noreferrer'>
                        <ExternalLink className='h-4 w-4' />
                      </a>
                    </Button>
                  </div>
                  )
                : (
                  <span className='text-muted-foreground'>-</span>
                  )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function formatUpdatedAt (value?: string): string {
  return value ? value.slice(0, 19).replace('T', ' ') : '-'
}

function LibrarySection ({
  models,
  storageRoot,
  hub,
  query,
  versionId,
  loading,
  removingModelKey,
  readonly,
  onHubChange,
  onQueryChange,
  onVersionIdChange,
  onRefresh,
  onRemove,
}: {
  models: InstalledModel[]
  storageRoot: string
  hub: string
  query: string
  versionId: string
  loading: boolean
  removingModelKey: string | null
  readonly: boolean
  onHubChange: (value: string) => void
  onQueryChange: (value: string) => void
  onVersionIdChange: (value: string) => void
  onRefresh: () => void
  onRemove: (model: InstalledModel) => void
}) {
  const [selectedModel, setSelectedModel] = useState<InstalledModel | null>(null)
  const [detail, setDetail] = useState<InstalledModelDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  useEffect(() => {
    if (!selectedModel) {
      setDetail(null)
      setDetailError(null)
      return
    }

    const stillExists = models.some((model) =>
      model.hub === selectedModel.hub &&
      model.modelId === selectedModel.modelId &&
      model.versionId === selectedModel.versionId
    )
    if (!stillExists) {
      setSelectedModel(null)
      return
    }

    let cancelled = false
    setLoadingDetail(true)
    setDetailError(null)
    const params = new URLSearchParams({
      hub: selectedModel.hub,
      modelId: selectedModel.modelId,
      versionId: selectedModel.versionId,
    })
    loadJson<InstalledModelDetail>(`/api/library/models/files?${params.toString()}`)
      .then((payload) => {
        if (!cancelled) {
          setDetail(payload)
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setDetail(null)
          setDetailError(e instanceof Error ? e.message : String(e))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetail(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [models, selectedModel])

  if (selectedModel) {
    return (
      <InstalledModelDetailView
        model={selectedModel}
        detail={detail}
        loading={loadingDetail}
        error={detailError}
        readonly={readonly}
        removing={removingModelKey === `${selectedModel.hub}-${selectedModel.modelId}-${selectedModel.versionId}`}
        onBack={() => setSelectedModel(null)}
        onRemove={() => onRemove(selectedModel)}
      />
    )
  }

  return (
    <Card>
      <CardHeader className='flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between'>
        <div>
          <CardTitle className='flex items-center gap-2'>
            <PackageSearch className='h-4 w-4' />
            已安装模型
          </CardTitle>
          <CardDescription>{storageRoot || '未读取存储目录'}</CardDescription>
        </div>
        <div className='flex flex-col gap-2 md:flex-row'>
          <select
            className='h-9 rounded-md border bg-card px-3 text-sm'
            value={hub}
            onChange={(event) => onHubChange(event.target.value)}
            aria-label='来源'
          >
            <option value=''>全部来源</option>
            <option value='huggingface'>Hugging Face</option>
            <option value='civitai'>Civitai</option>
          </select>
          <Input
            className='md:w-44'
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder='关键词'
          />
          <Input
            className='md:w-36'
            value={versionId}
            onChange={(event) => onVersionIdChange(event.target.value)}
            placeholder='版本 ID'
          />
          <Button type='button' variant='outline' onClick={onRefresh} disabled={loading}>
            {loading ? <Loader2 className='h-4 w-4 animate-spin' /> : <RefreshCw className='h-4 w-4' />}
            筛选
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {models.length > 0
          ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>来源</TableHead>
                  <TableHead>模型</TableHead>
                  <TableHead>版本</TableHead>
                  <TableHead className='text-right'>文件数</TableHead>
                  <TableHead className='text-right'>大小</TableHead>
                  <TableHead>更新时间</TableHead>
                  <TableHead className='w-16 text-right'>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {models.map((model) => {
                  const rowKey = `${model.hub}-${model.modelId}-${model.versionId}`
                  const removing = removingModelKey === rowKey
                  return (
                    <TableRow key={rowKey}>
                      <TableCell>
                        <Badge variant='outline'>{model.hub === 'huggingface' ? 'Hugging Face' : 'Civitai'}</Badge>
                      </TableCell>
                      <TableCell>
                        <button
                          type='button'
                          className='max-w-md truncate text-left font-medium text-primary underline-offset-4 hover:underline'
                          title={model.modelId}
                          onClick={() => setSelectedModel(model)}
                        >
                          {model.modelId}
                        </button>
                      </TableCell>
                      <TableCell>{model.versionId}</TableCell>
                      <TableCell className='text-right'>{model.fileCount}</TableCell>
                      <TableCell className='text-right'>{formatBytes(model.sizeBytes)}</TableCell>
                      <TableCell>{formatUpdatedAt(model.updatedAt)}</TableCell>
                      <TableCell className='text-right'>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon'
                          title='删除'
                          disabled={readonly || removing || loading}
                          onClick={() => onRemove(model)}
                        >
                          {removing
                            ? <Loader2 className='h-4 w-4 animate-spin' />
                            : <Trash2 className='h-4 w-4 text-destructive' />}
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            )
          : (
            <div className='rounded-md border p-6 text-sm text-muted-foreground'>
              {loading ? '正在扫描本地模型。' : '未找到本地已安装模型。'}
            </div>
            )}
      </CardContent>
    </Card>
  )
}

function InstalledModelDetailView ({
  model,
  detail,
  loading,
  error,
  readonly,
  removing,
  onBack,
  onRemove,
}: {
  model: InstalledModel
  detail: InstalledModelDetail | null
  loading: boolean
  error: string | null
  readonly: boolean
  removing: boolean
  onBack: () => void
  onRemove: () => void
}) {
  return (
    <Card>
      <CardHeader className='flex flex-col gap-3'>
        <div className='flex flex-wrap items-center gap-2'>
          <Button type='button' variant='outline' size='sm' onClick={onBack}>
            <ChevronLeft className='h-4 w-4' />
            返回列表
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={readonly || removing}
            onClick={onRemove}
          >
            {removing
              ? <Loader2 className='h-4 w-4 animate-spin' />
              : <Trash2 className='h-4 w-4 text-destructive' />}
            删除
          </Button>
        </div>
        <div className='flex flex-col gap-2 md:flex-row md:items-start md:justify-between'>
          <div>
            <CardTitle>{model.modelId}</CardTitle>
            <CardDescription className='flex flex-wrap items-center gap-2 pt-1'>
              <Badge variant='outline'>{model.hub === 'huggingface' ? 'Hugging Face' : 'Civitai'}</Badge>
              <span>版本 {model.versionId}</span>
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className='flex flex-col gap-4'>
        <div className='grid gap-3 sm:grid-cols-3'>
          <Metric label='文件数' value={String(detail?.fileCount ?? model.fileCount)} />
          <Metric label='总大小' value={formatBytes(detail?.sizeBytes ?? model.sizeBytes)} />
          <Metric label='更新时间' value={formatUpdatedAt(detail?.updatedAt ?? model.updatedAt)} />
        </div>

        {error
          ? (
            <div className='rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive'>
              {error}
            </div>
            )
          : null}

        {loading
          ? (
            <div className='flex items-center gap-2 rounded-md border p-6 text-sm text-muted-foreground'>
              <Loader2 className='h-4 w-4 animate-spin' />
              正在读取文件列表。
            </div>
            )
          : null}

        {!loading && detail && detail.files.length > 0
          ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>文件</TableHead>
                  <TableHead className='text-right'>大小</TableHead>
                  <TableHead>更新时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.files.map((file) => (
                  <TableRow key={file.path}>
                    <TableCell>
                      <div className='flex min-w-0 flex-col gap-1'>
                        <span className='truncate font-medium'>{file.name}</span>
                        <span className='truncate text-xs text-muted-foreground'>{file.path}</span>
                      </div>
                    </TableCell>
                    <TableCell className='text-right'>{formatBytes(file.sizeBytes)}</TableCell>
                    <TableCell>{formatUpdatedAt(file.updatedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            )
          : null}

        {!loading && !error && detail && detail.files.length === 0
          ? (
            <div className='rounded-md border p-6 text-sm text-muted-foreground'>该版本目录下没有文件。</div>
            )
          : null}
      </CardContent>
    </Card>
  )
}

function DownloadSection ({
  result,
  info,
  selectedVersion,
  selectedFiles,
  onDownload,
  submitting,
  readonly,
}: {
  result: DownloadJobResult | null
  info: ModelInfoResult | null
  selectedVersion?: ModelInfoVersion
  selectedFiles: ModelInfoFile[]
  onDownload: () => void
  submitting: boolean
  readonly: boolean
}) {
  return (
    <div className='grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]'>
      <Card>
        <CardHeader>
          <CardTitle>下载任务</CardTitle>
          <CardDescription>{info?.name ?? '尚未选择模型'}</CardDescription>
        </CardHeader>
        <CardContent className='flex flex-col gap-4'>
          <Metric label='版本' value={selectedVersion?.name ?? '-'} />
          <Metric label='文件数' value={String(selectedFiles.length)} />
          <Metric
            label='大小'
            value={formatBytes(selectedFiles.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0))}
          />
          <Button onClick={onDownload} disabled={readonly || submitting || !info || selectedFiles.length === 0}>
            {submitting ? <Loader2 className='h-4 w-4 animate-spin' /> : <Download className='h-4 w-4' />}
            开始下载
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>结果</CardTitle>
          <CardDescription>{result ? result.engine : '等待任务提交'}</CardDescription>
        </CardHeader>
        <CardContent>
          {result
            ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>文件</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>目标路径</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.results.map((item) => (
                    <TableRow key={`${item.fileId}-${item.dest}`}>
                      <TableCell>{item.name}</TableCell>
                      <TableCell>
                        <Badge variant={item.status === 'completed' ? 'secondary' : item.status === 'failed' ? 'destructive' : 'outline'}>
                          {item.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className='max-w-xl truncate text-muted-foreground' title={item.message ?? item.dest}>
                          {item.message ?? item.dest}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              )
            : (
              <div className='rounded-md border p-6 text-sm text-muted-foreground'>暂无下载结果。</div>
              )}
        </CardContent>
      </Card>
    </div>
  )
}

function LinksSection ({ platforms }: { platforms: LinkPlatform[] }) {
  return (
    <div className='grid gap-4 md:grid-cols-3'>
      {platforms.map((platform) => (
        <Card key={platform.id}>
          <CardHeader>
            <CardTitle className='flex items-center gap-2'>
              <Link2 className='h-4 w-4' />
              {platform.id}
            </CardTitle>
            <CardDescription>{platform.description}</CardDescription>
          </CardHeader>
          <CardContent>
            <Badge variant={platform.implemented ? 'secondary' : 'outline'}>
              {platform.implemented ? '已实现' : '规划中'}
            </Badge>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

function StatusSection ({
  health,
  config,
  events,
}: {
  health: HealthPayload | null
  config: unknown
  events: string[]
}) {
  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2'>
            <Server className='h-4 w-4' />
            服务
          </CardTitle>
          <CardDescription>{health ? `${health.host}:${health.port}` : '未连接'}</CardDescription>
        </CardHeader>
        <CardContent className='grid gap-3 sm:grid-cols-2'>
          <Metric label='版本' value={health?.version ?? '-'} />
          <Metric label='下载引擎' value={health?.downloadEngine ?? '-'} />
          <Metric label='只读' value={health?.readonly ? '是' : '否'} />
          <Metric label='存储目录' value={health?.storageRoot ?? '-'} wide />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2'>
            <Settings2 className='h-4 w-4' />
            配置
          </CardTitle>
          <CardDescription>已脱敏</CardDescription>
        </CardHeader>
        <CardContent>
          <pre className='max-h-72 overflow-auto rounded-md border bg-muted/40 p-3 text-xs'>
            {JSON.stringify(config ?? {}, null, 2)}
          </pre>
        </CardContent>
      </Card>

      <Card className='lg:col-span-2'>
        <CardHeader>
          <CardTitle className='flex items-center gap-2'>
            <Activity className='h-4 w-4' />
            事件
          </CardTitle>
          <CardDescription>{events.length > 0 ? '最近事件' : '等待事件'}</CardDescription>
        </CardHeader>
        <CardContent>
          {events.length > 0
            ? (
              <div className='grid gap-2'>
                {events.map((event, index) => (
                  <div key={`${event}-${index}`} className='flex items-center gap-2 rounded-md border px-3 py-2 text-sm'>
                    <CheckCircle2 className='h-4 w-4 text-secondary' />
                    <span className='truncate'>{event}</span>
                  </div>
                ))}
              </div>
              )
            : (
              <div className='rounded-md border p-6 text-sm text-muted-foreground'>暂无事件。</div>
              )}
        </CardContent>
      </Card>
    </div>
  )
}

function EmptyState () {
  return (
    <Card>
      <CardContent className='flex min-h-64 flex-col items-center justify-center gap-3 text-center'>
        <div className='flex h-12 w-12 items-center justify-center rounded-md bg-muted'>
          <Search className='h-6 w-6 text-muted-foreground' />
        </div>
        <p className='text-sm text-muted-foreground'>在上方输入 Hugging Face repo / URL 或 Civitai 模型链接后解析。</p>
      </CardContent>
    </Card>
  )
}

function Metric ({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={cn('rounded-md border bg-muted/30 p-3', wide && 'sm:col-span-2')}>
      <div className='text-xs text-muted-foreground'>{label}</div>
      <div className='mt-1 truncate text-sm font-medium' title={value}>
        {value}
      </div>
    </div>
  )
}
