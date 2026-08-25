import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Activity, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, HardDrive, Heart, Link2, Loader2, PackageSearch, RefreshCw, Search, Trash2 } from 'lucide-react'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Checkbox } from '../components/ui/checkbox'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Tabs } from '../components/ui/tabs'
import { cn } from '../lib/utils'
import {
  formatBytes,
  formatNumber,
  groupDownloadTasks,
  groupLogicalFiles,
  hasDistinctSecondaryText,
  loadJson,
  logicalDownloadFileCounts,
  ModelCover,
  shortHash,
  totalLogicalFileBytes,
  type DownloadTaskGroup,
  type DownloadTaskState,
  type DownloadWebTask,
  type HealthPayload,
  type InstalledModel,
  type LinkDialogTarget,
  type LinkPlatform,
  type LogicalFileDescriptor,
  type LogicalFileGroup,
  type ManagedModel,
  type ManagedModelVersion,
  type ModelInfoFile,
  type ModelInfoResult,
  type ModelInfoVersion,
  type WebuiLink,
  type WebuiLinkKind,
  type WebuiModelType,
} from './app-shared'

export function RuntimeBadge ({ health }: { health: HealthPayload | null }) {
  if (!health) {
    return <Badge variant='outline'>未连接</Badge>
  }
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <Badge variant={health.ok ? 'secondary' : 'destructive'}>
        <Activity className='h-3 w-3' />
        {health.ok ? '运行中' : '异常'}
      </Badge>
      <Badge variant='outline'>{health.downloadEngine === 'folder-proxy' ? '文件夹代理' : health.downloadEngine}</Badge>
      {health.readonly ? <Badge variant='outline'>只读</Badge> : null}
    </div>
  )
}

export function DirectoryItem ({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string
  value: string
  copied: boolean
  onCopy: () => void
}) {
  return (
    <div className='flex min-w-0 flex-1 items-center gap-1.5'>
      <span className='shrink-0 text-muted-foreground'>{label}</span>
      <span className='min-w-0 flex-1 truncate font-mono' title={value}>{value}</span>
      <Button type='button' variant='ghost' size='sm' className='h-6 shrink-0 px-1.5' title={`复制${label}`} aria-label={`复制${label}`} onClick={onCopy}>
        {copied ? <CheckCircle2 className='h-3.5 w-3.5' /> : <Copy className='h-3.5 w-3.5' />}
      </Button>
    </div>
  )
}

function AddModelBar ({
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
        placeholder='粘贴 Hugging Face repo / URL 或 Civitai URL'
      />
      <Button type='submit' disabled={loading}>
        {loading ? <Loader2 className='h-4 w-4 animate-spin' /> : <PackageSearch className='h-4 w-4' />}
        添加模型
      </Button>
    </form>
  )
}

export function ManagedModelsSection ({
  models,
  source,
  loading,
  readonly,
  downloadTasks,
  platforms,
  storageRoot,
  removingModelKey,
  onSourceChange,
  onAdd,
  onOpen,
  onRefresh,
  onRemove,
  onManageLinks,
}: {
  models: ManagedModel[]
  source: string
  loading: boolean
  readonly: boolean
  downloadTasks: DownloadWebTask[]
  platforms: LinkPlatform[]
  storageRoot: string
  removingModelKey: string | null
  onSourceChange: (value: string) => void
  onAdd: () => void
  onOpen: (model: ManagedModel, versionId?: string) => void
  onRefresh: () => void
  onRemove: (model: InstalledModel) => void
  onManageLinks: (model: ManagedModel, versionId: string) => void
}) {
  const downloadGroups = groupDownloadTasks(downloadTasks)
  const [addingModel, setAddingModel] = useState(false)
  const [expandedInfo, setExpandedInfo] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [hubFilter, setHubFilter] = useState<'all' | ManagedModel['hub']>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'installed' | 'partial' | 'missing'>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  function downloadGroupFor (model: ManagedModel, version: ManagedModelVersion) {
    const hub = model.hub === 'huggingface' ? 'hf' : 'civitai'
    return downloadGroups.find((item) => item.key === `${hub}:${model.modelId}:${version.id}`)
  }

  function versionState (model: ManagedModel, version: ManagedModelVersion) {
    const group = downloadGroupFor(model, version)
    if (group?.state === 'running') return { key: 'active' as const, label: '下载中', variant: 'outline' as const, spinning: true }
    if (group?.state === 'queued') return { key: 'active' as const, label: '排队中', variant: 'outline' as const, spinning: false }
    if (version.localState === 'installed') return { key: 'installed' as const, label: '已安装', variant: 'secondary' as const, spinning: false }
    if (version.localState === 'partial') return { key: 'partial' as const, label: '部分下载', variant: 'outline' as const, spinning: false }
    return { key: 'missing' as const, label: '未下载', variant: 'outline' as const, spinning: false }
  }

  function toggleInfo (key: string) {
    setExpandedInfo((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const versionCount = models.reduce((sum, model) => sum + model.versions.length, 0)
  const normalizedQuery = query.trim().toLowerCase()
  const filteredModels = models.flatMap((model) => {
    if (hubFilter !== 'all' && model.hub !== hubFilter) return []
    const modelMatchesQuery = !normalizedQuery || [model.name, model.modelId, model.source]
      .some((value) => value.toLowerCase().includes(normalizedQuery))
    const filteredVersions = model.versions.filter((version) => {
      if (statusFilter !== 'all' && versionState(model, version).key !== statusFilter) return false
      return modelMatchesQuery || version.name.toLowerCase().includes(normalizedQuery) || version.id.toLowerCase().includes(normalizedQuery)
    })
    return filteredVersions.length > 0 ? [{ ...model, versions: filteredVersions }] : []
  })
  const filteredVersionCount = filteredModels.reduce((sum, model) => sum + model.versions.length, 0)
  const totalPages = Math.max(1, Math.ceil(filteredModels.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const pagedModels = filteredModels.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const hasFilters = query.trim() !== '' || hubFilter !== 'all' || statusFilter !== 'all'

  useEffect(() => {
    setPage(1)
  }, [query, hubFilter, statusFilter, pageSize])

  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div>
          <h2 className='text-lg font-semibold'>全部模型</h2>
          <p className='text-sm text-muted-foreground'>
            {models.length > 0 ? `${models.length} 个模型，${versionCount} 个版本` : '尚未添加模型'}
          </p>
        </div>
        <div className='flex gap-2'>
          <Button type='button' variant='outline' onClick={onRefresh} disabled={loading}>
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
            刷新列表
          </Button>
          <Button type='button' onClick={() => setAddingModel((current) => !current)} disabled={readonly}>
            <PackageSearch className='h-4 w-4' />
            添加模型
          </Button>
        </div>
      </div>

      {addingModel
        ? (
          <Card>
            <CardHeader>
              <CardTitle>添加模型</CardTitle>
              <CardDescription>添加后会进入统一管理列表，不会立即开始下载。</CardDescription>
            </CardHeader>
            <CardContent className='flex flex-col gap-3 sm:flex-row sm:items-center'>
              <div className='min-w-0 flex-1'>
                <AddModelBar
                  source={source}
                  loading={loading || readonly}
                  onSourceChange={onSourceChange}
                  onSubmit={onAdd}
                />
              </div>
              <Button type='button' variant='ghost' onClick={() => setAddingModel(false)} disabled={loading}>
                取消
              </Button>
            </CardContent>
          </Card>
          )
        : null}

      {readonly ? <p className='text-sm text-muted-foreground'>只读模式下不能添加或下载模型。</p> : null}

      {models.length > 0
        ? (
          <div className='flex flex-col gap-3 rounded-md border bg-card p-3 sm:flex-row sm:items-center'>
            <div className='relative min-w-0 flex-1'>
              <Search className='pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder='搜索模型、ID 或版本'
                aria-label='搜索模型'
                className='pl-9'
              />
            </div>
            <Select
              value={hubFilter}
              onValueChange={(value) => setHubFilter(value as typeof hubFilter)}
            >
              <SelectTrigger className='w-full sm:w-40' aria-label='模型来源'><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value='all'>全部来源</SelectItem>
                <SelectItem value='huggingface'>Hugging Face</SelectItem>
                <SelectItem value='civitai'>Civitai</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={statusFilter}
              onValueChange={(value) => setStatusFilter(value as typeof statusFilter)}
            >
              <SelectTrigger className='w-full sm:w-40' aria-label='模型状态'><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value='all'>全部状态</SelectItem>
                <SelectItem value='active'>正在下载</SelectItem>
                <SelectItem value='installed'>已安装</SelectItem>
                <SelectItem value='partial'>部分下载</SelectItem>
                <SelectItem value='missing'>未下载</SelectItem>
              </SelectContent>
            </Select>
            {hasFilters
              ? (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  onClick={() => {
                    setQuery('')
                    setHubFilter('all')
                    setStatusFilter('all')
                  }}
                >
                  清除筛选
                </Button>
                )
              : null}
          </div>
          )
        : null}

      {filteredModels.length > 0
        ? (
          <>
            <Card className='hidden sm:block'>
              <CardContent className='pt-6'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>版本</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead className='text-right'>本地大小</TableHead>
                      <TableHead className='w-48 text-right'>操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagedModels.map((model) => (
                      <Fragment key={`${model.hub}:${model.modelId}`}>
                        <TableRow className='bg-muted/30 hover:bg-muted/30'>
                          <TableCell colSpan={4} className='py-3'>
                            <div className='flex items-center gap-3'>
                              {model.hub === 'civitai'
                                ? <ModelCover src={model.versions.find((version) => version.imageUrl)?.imageUrl} alt={`${model.name} 封面`} className='h-12 w-12' />
                                : null}
                              <div className='min-w-0'>
                                <button
                                  type='button'
                                  className='max-w-lg truncate text-left font-semibold text-primary underline-offset-4 hover:underline'
                                  onClick={() => onOpen(model, model.versions[0]?.id)}
                                >
                                  {model.name}
                                </button>
                                <div className='mt-1 flex flex-wrap items-center gap-2'>
                                  <Badge variant='outline'>{model.hub === 'huggingface' ? 'Hugging Face' : 'Civitai'}</Badge>
                                  <Badge variant='secondary'>{model.versions.length} 个版本</Badge>
                                  {hasDistinctSecondaryText(model.name, model.modelId)
                                    ? <span className='max-w-md truncate text-xs text-muted-foreground'>{model.modelId}</span>
                                    : null}
                                </div>
                              </div>
                            </div>
                          </TableCell>
                        </TableRow>
                        {model.versions.map((version) => {
                          const key = `${model.hub}:${model.modelId}:${version.id}`
                          const state = versionState(model, version)
                          const group = downloadGroupFor(model, version)
                          const infoExpanded = expandedInfo.has(key)
                          return (
                            <Fragment key={key}>
                              <TableRow>
                                <TableCell className='pl-6'>
                                  <div className='flex flex-wrap items-center gap-2'>
                                    <span className='font-medium'>{version.name}</span>
                                    {model.hub === 'civitai' && version.baseModel
                                      ? <Badge variant='outline'>基底 {version.baseModel}</Badge>
                                      : null}
                                  </div>
                                  {model.hub === 'huggingface'
                                    ? (
                                      <div className='mt-1 font-mono text-xs text-muted-foreground' title={version.hash}>
                                        Hash {shortHash(version.hash)}
                                      </div>
                                      )
                                    : null}
                                </TableCell>
                                <TableCell>
                                  <div className='flex min-w-44 flex-col gap-2'>
                                    <Badge className='w-fit' variant={state.variant}>
                                      {state.spinning ? <Loader2 className='h-3 w-3 animate-spin' /> : null}
                                      {state.label}
                                    </Badge>
                                    {group ? <InlineDownloadProgress group={group} /> : null}
                                  </div>
                                </TableCell>
                                <TableCell className='text-right'>
                                  {group && group.state !== 'completed'
                                    ? `${formatBytes(group.completedBytes)} / ${formatBytes(group.totalBytes)}`
                                    : formatBytes(version.installed?.sizeBytes)}
                                </TableCell>
                                <TableCell className='text-right'>
                                  <div className='flex justify-end gap-1'>
                                    <Button type='button' variant='outline' size='sm' onClick={() => onOpen(model, version.id)}>管理</Button>
                                    <Button type='button' variant='outline' size='sm' onClick={() => onManageLinks(model, version.id)}>
                                      <Link2 className='h-4 w-4' />绑定
                                    </Button>
                                    <Button type='button' variant='ghost' size='sm' onClick={() => toggleInfo(key)}>
                                      {infoExpanded ? <ChevronDown className='h-4 w-4' /> : <ChevronRight className='h-4 w-4' />}
                                      更多信息
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                              {infoExpanded
                                ? (
                                  <TableRow className='bg-muted/20 hover:bg-muted/20'>
                                    <TableCell colSpan={4} className='p-3'>
                                      <ModelMoreInfo
                                        model={model}
                                        version={version}
                                        platforms={platforms}
                                        storageRoot={storageRoot}
                                        removing={version.installed
                                          ? removingModelKey === `${version.installed.hub}-${version.installed.modelId}-${version.installed.versionId}`
                                          : false}
                                        onRemove={onRemove}
                                      />
                                    </TableCell>
                                  </TableRow>
                                  )
                                : null}
                            </Fragment>
                          )
                        })}
                      </Fragment>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <div className='grid gap-3 sm:hidden'>
              {pagedModels.map((model) => (
                <Card key={`${model.hub}:${model.modelId}`}>
                  <CardHeader className='pb-3'>
                    <div className='flex min-w-0 items-start justify-between gap-3'>
                      <div className='flex min-w-0 items-start gap-3'>
                        {model.hub === 'civitai'
                          ? <ModelCover src={model.versions.find((version) => version.imageUrl)?.imageUrl} alt={`${model.name} 封面`} className='h-16 w-16' />
                          : null}
                        <div className='min-w-0'>
                          <button
                            type='button'
                            className='block max-w-full truncate text-left font-semibold text-primary'
                            onClick={() => onOpen(model, model.versions[0]?.id)}
                          >
                            {model.name}
                          </button>
                          <div className='mt-1 text-xs text-muted-foreground'>{model.versions.length} 个版本</div>
                        </div>
                      </div>
                      <Badge variant='outline'>{model.hub === 'huggingface' ? 'HF' : 'Civitai'}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className='divide-y pt-0'>
                    {model.versions.map((version) => {
                      const key = `${model.hub}:${model.modelId}:${version.id}`
                      const state = versionState(model, version)
                      const group = downloadGroupFor(model, version)
                      const infoExpanded = expandedInfo.has(key)
                      return (
                        <div key={key} className='flex flex-col gap-3 py-4 first:pt-1 last:pb-1'>
                          <div className='flex items-start justify-between gap-3'>
                            <div className='min-w-0'>
                              <div className='flex flex-wrap items-center gap-2'>
                                <span className='truncate font-medium'>{version.name}</span>
                                {model.hub === 'civitai' && version.baseModel
                                  ? <Badge variant='outline'>基底 {version.baseModel}</Badge>
                                  : null}
                              </div>
                              {model.hub === 'huggingface'
                                ? (
                                  <div className='mt-1 font-mono text-xs text-muted-foreground' title={version.hash}>
                                    Hash {shortHash(version.hash)}
                                  </div>
                                  )
                                : null}
                            </div>
                            <div className='flex shrink-0 flex-col items-end gap-1'>
                              <Badge variant={state.variant}>
                                {state.spinning ? <Loader2 className='h-3 w-3 animate-spin' /> : null}
                                {state.label}
                              </Badge>
                              <span className='text-xs text-muted-foreground'>
                                {group && group.state !== 'completed'
                                  ? `${formatBytes(group.completedBytes)} / ${formatBytes(group.totalBytes)}`
                                  : formatBytes(version.installed?.sizeBytes)}
                              </span>
                            </div>
                          </div>
                          {group ? <InlineDownloadProgress group={group} /> : null}
                          <div className='grid grid-cols-3 gap-2'>
                            <Button type='button' variant='outline' onClick={() => onOpen(model, version.id)}>管理</Button>
                            <Button type='button' variant='outline' onClick={() => onManageLinks(model, version.id)}>
                              <Link2 className='h-4 w-4' />绑定
                            </Button>
                            <Button type='button' variant='ghost' onClick={() => toggleInfo(key)}>
                              {infoExpanded ? <ChevronDown className='h-4 w-4' /> : <ChevronRight className='h-4 w-4' />}
                              更多信息
                            </Button>
                          </div>
                          {infoExpanded
                            ? (
                              <ModelMoreInfo
                                model={model}
                                version={version}
                                platforms={platforms}
                                storageRoot={storageRoot}
                                removing={version.installed
                                  ? removingModelKey === `${version.installed.hub}-${version.installed.modelId}-${version.installed.versionId}`
                                  : false}
                                onRemove={onRemove}
                              />
                              )
                            : null}
                        </div>
                      )
                    })}
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className='flex flex-col gap-2 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between'>
              <span>筛选结果：{filteredModels.length} 个模型，{filteredVersionCount} 个版本</span>
              <div className='flex flex-wrap items-center gap-2'>
                <label className='inline-flex items-center gap-2'>
                  <span>每页</span>
                  <Select
                    value={String(pageSize)}
                    onValueChange={(value) => setPageSize(Number(value))}
                  >
                    <SelectTrigger className='h-8 w-20 text-foreground' aria-label='每页模型数'><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value='10'>10</SelectItem>
                      <SelectItem value='20'>20</SelectItem>
                      <SelectItem value='50'>50</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
                <span>第 {currentPage}/{totalPages} 页</span>
                <Button type='button' variant='outline' size='sm' disabled={currentPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
                  <ChevronLeft className='h-4 w-4' />上一页
                </Button>
                <Button type='button' variant='outline' size='sm' disabled={currentPage >= totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>
                  下一页<ChevronRight className='h-4 w-4' />
                </Button>
              </div>
            </div>
          </>
          )
        : (
          <Card>
            <CardContent className='p-8 text-center text-sm text-muted-foreground'>
              {models.length > 0
                ? '没有符合当前筛选条件的模型。'
                : '点击“添加模型”，粘贴 Hugging Face 或 Civitai 地址开始纳管。'}
            </CardContent>
          </Card>
          )}
    </div>
  )
}

function InlineDownloadProgress ({ group }: { group: DownloadTaskGroup }) {
  const percent = group.totalBytes && group.totalBytes > 0
    ? Math.min(100, Math.round((group.completedBytes / group.totalBytes) * 100))
    : group.state === 'completed' ? 100 : 0
  const logicalCount = logicalDownloadFileCounts(group)
  return (
    <div className='flex flex-col gap-1'>
      <div className='h-1.5 overflow-hidden rounded-full bg-muted'>
        <div className='h-full bg-primary transition-[width] duration-200' style={{ width: `${percent}%` }} />
      </div>
      <div className='flex justify-between text-xs text-muted-foreground'>
        <span>{logicalCount.completed}/{logicalCount.total} 逻辑文件</span>
        <span>{percent}%</span>
      </div>
    </div>
  )
}

function managedVersionPath (
  storageRoot: string,
  model: ManagedModel,
  version: ManagedModelVersion
): string {
  if (version.installed?.path) return version.installed.path
  const root = storageRoot.replace(/\/+$/, '')
  if (!root) return '存储目录尚未配置'
  const modelPath = model.hub === 'huggingface'
    ? model.modelId.split('/').join('/')
    : model.modelId
  return `${root}/${model.hub}/${modelPath}/${version.id}`
}

function ModelMoreInfo ({
  model,
  version,
  platforms,
  storageRoot,
  removing,
  onRemove,
}: {
  model: ManagedModel
  version: ManagedModelVersion
  platforms: LinkPlatform[]
  storageRoot: string
  removing: boolean
  onRemove: (model: InstalledModel) => void
}) {
  const logicalFiles = groupLogicalFiles(version.manifestFiles, (manifest) => manifest.file)
  const localFiles = version.manifestFiles.filter((manifest) => manifest.localExists).length
  const implementedPlatforms = platforms.filter((platform) => platform.implemented)
  const [bindings, setBindings] = useState<WebuiLink[]>([])

  useEffect(() => {
    if (!implementedPlatforms.some((platform) => platform.id === 'webui')) return
    loadJson<{ links: WebuiLink[] }>('/api/links/webui')
      .then((payload) => setBindings(payload.links.filter((link) =>
        link.hub === model.hub && link.modelId === model.modelId && link.versionId === version.id
      )))
      .catch(() => setBindings([]))
  }, [model.hub, model.modelId, version.id, platforms])

  return (
    <div className='grid gap-3 rounded-md border bg-card p-3 lg:grid-cols-[minmax(0,1fr)_auto]'>
      <dl className='grid min-w-0 gap-x-5 gap-y-2 text-sm sm:grid-cols-[6rem_minmax(0,1fr)]'>
        <dt className='text-muted-foreground'>存储位置</dt>
        <dd className='min-w-0 break-all font-mono text-xs'>{managedVersionPath(storageRoot, model, version)}</dd>
        <dt className='text-muted-foreground'>模型来源</dt>
        <dd className='min-w-0 break-all'>{model.source}</dd>
        {model.hub === 'huggingface'
          ? (
            <>
              <dt className='text-muted-foreground'>版本 Hash</dt>
              <dd className='min-w-0 break-all font-mono text-xs'>{version.hash ?? '未记录'}</dd>
            </>
            )
          : null}
        <dt className='text-muted-foreground'>文件概况</dt>
        <dd>{logicalFiles.length} 个逻辑文件，本地已有 {localFiles}/{version.manifestFiles.length} 个物理文件</dd>
        <dt className='text-muted-foreground'>应用绑定</dt>
        <dd>
          {bindings.length > 0
            ? (
              <div className='grid gap-1'>
                {bindings.map((binding) => (
                  <div key={binding.id} className='flex flex-wrap items-center gap-2'>
                    <span className='break-all font-mono text-xs'>{binding.targetRelativePath}</span>
                    <Badge variant='outline'>{binding.kind === 'relative-symlink' ? '相对软链接' : '硬链接'}</Badge>
                  </div>
                ))}
              </div>
              )
            : implementedPlatforms.length > 0
              ? '尚未绑定到应用'
              : '绑定功能尚未接入，当前没有可读取的绑定记录'}
        </dd>
      </dl>
      <div className='flex items-start gap-2 lg:justify-end'>
        {version.installed
          ? (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              disabled={removing}
              onClick={() => onRemove(version.installed!)}
            >
              {removing
                ? <Loader2 className='h-4 w-4 animate-spin' />
                : <Trash2 className='h-4 w-4 text-destructive' />}
              删除本地文件
            </Button>
            )
          : null}
      </div>
    </div>
  )
}

interface DisplayFileState {
  status: string
  completedBytes: number
  totalBytes?: number
}

function buildDisplayFileStates (
  managedVersion?: ManagedModelVersion,
  group?: DownloadTaskGroup
): Map<string, DisplayFileState> {
  const states = new Map<string, DisplayFileState>()
  for (const manifest of managedVersion?.manifestFiles ?? []) {
    states.set(manifest.file.id, {
      status: manifest.localExists
        ? 'completed'
        : manifest.state === 'completed' ? 'not_downloaded' : manifest.state,
      completedBytes: manifest.localExists ? manifest.file.sizeBytes ?? 0 : 0,
      totalBytes: manifest.file.sizeBytes,
    })
  }
  for (const file of group?.tasks.flatMap((task) => task.progress.files) ?? []) {
    states.set(file.fileId, {
      status: file.status,
      completedBytes: file.completedBytes,
      totalBytes: file.totalBytes,
    })
  }
  return states
}

function summarizeLogicalFileState<T extends LogicalFileDescriptor> (
  group: LogicalFileGroup<T>,
  states: Map<string, DisplayFileState>
): DisplayFileState {
  const fileStates = group.files.map((file) => states.get(file.id) ?? {
    status: 'not_downloaded',
    completedBytes: 0,
    totalBytes: file.sizeBytes,
  })
  const statuses = fileStates.map((file) => file.status)
  const status = statuses.includes('failed')
    ? 'failed'
    : statuses.includes('downloading')
      ? 'downloading'
      : statuses.includes('queued')
        ? 'queued'
        : statuses.every((state) => state === 'completed')
          ? 'completed'
          : statuses.some((state) => state === 'completed')
            ? 'partial'
            : statuses.every((state) => state === 'skipped') ? 'skipped' : 'not_downloaded'
  return {
    status,
    completedBytes: fileStates.reduce((sum, file) => sum + file.completedBytes, 0),
    totalBytes: fileStates.every((file) => file.totalBytes !== undefined)
      ? fileStates.reduce<number>((sum, file) => sum + (file.totalBytes ?? 0), 0)
      : undefined,
  }
}

function ManagedFileStateBadge ({ state }: { state: string }) {
  const labels: Record<string, string> = {
    not_downloaded: '未下载',
    queued: '排队中',
    downloading: '下载中',
    partial: '部分完成',
    completed: '已完成',
    failed: '失败',
    skipped: '已跳过',
  }
  const variant = state === 'failed' ? 'destructive' as const : state === 'completed' ? 'secondary' as const : 'outline' as const
  return <Badge variant={variant}>{labels[state] ?? state}</Badge>
}

export function ModelSection ({
  info,
  selectedVersion,
  selectedFileIds,
  onVersionChange,
  onToggleFiles,
  onSelectAll,
  onSelectRecommended,
  onDownload,
  onBack,
  onManageLinks,
  onRemove,
  submitting,
  removing,
  readonly,
  downloadGroup,
  managedVersion,
  loadingRemote,
}: {
  info: ModelInfoResult
  selectedVersion?: ModelInfoVersion
  selectedFileIds: Set<string>
  onVersionChange: (versionId: string) => void
  onToggleFiles: (files: ModelInfoFile[], checked: boolean) => void
  onSelectAll: () => void
  onSelectRecommended: () => void
  onDownload: () => void
  onBack: () => void
  onManageLinks: () => void
  onRemove?: () => void
  submitting: boolean
  removing: boolean
  readonly: boolean
  downloadGroup?: DownloadTaskGroup
  managedVersion?: ManagedModelVersion
  loadingRemote: boolean
}) {
  const versionFiles = selectedVersion?.files ?? []
  const logicalFiles = groupLogicalFiles(versionFiles, (file) => file)
  const fileStates = buildDisplayFileStates(managedVersion, downloadGroup)
  const selectedCount = versionFiles.filter((file) => selectedFileIds.has(file.id)).length
  const selectedLogicalCount = logicalFiles.filter((group) => {
    const selectable = group.files.filter((file) => file.downloadUrl && fileStates.get(file.id)?.status !== 'completed')
    return selectable.length > 0 && selectable.every((file) => selectedFileIds.has(file.id))
  }).length
  const selectedBytes = versionFiles
    .filter((file) => selectedFileIds.has(file.id))
    .reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0)
  const versionBytes = versionFiles.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0)
  const localState = managedVersion?.localState ?? 'missing'
  const installed = managedVersion?.installed
  const activeDownload = downloadGroup?.state === 'running' || downloadGroup?.state === 'queued'
  const showDownloadControls = localState !== 'installed' || activeDownload
  const downloadLabel = activeDownload
    ? downloadGroup.state === 'queued' ? '等待下载' : '正在下载'
    : selectedCount === 0
      ? loadingRemote ? '正在更新文件信息' : '请选择文件'
      : localState === 'partial' ? '继续下载所选文件' : '下载所选文件'

  return (
    <div className='flex flex-col gap-4'>
      <div>
        <Button type='button' variant='outline' size='sm' onClick={onBack}>
          <ChevronLeft className='h-4 w-4' />
          返回模型管理
        </Button>
      </div>
      <div>
        <Card>
          <CardHeader className='flex flex-col gap-3 md:flex-row md:items-start md:justify-between'>
            <div className='flex min-w-0 items-start gap-4'>
              {info.hub === 'civitai'
                ? <ModelCover src={selectedVersion?.imageUrl} alt={`${info.name} 封面`} className='h-24 w-24 sm:h-28 sm:w-28' />
                : null}
              <div className='min-w-0 pt-1'>
                <div className='flex min-w-0 items-center gap-1.5'>
                  <CardTitle>{info.name}</CardTitle>
                  <Button asChild variant='ghost' size='icon' className='h-7 w-7 shrink-0'>
                    <a href={info.url} target='_blank' rel='noreferrer' title='打开模型官网' aria-label='打开模型官网'>
                      <ExternalLink className='h-3.5 w-3.5' />
                    </a>
                  </Button>
                </div>
                {hasDistinctSecondaryText(info.name, info.id) ? <CardDescription>{info.id}</CardDescription> : null}
              </div>
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge variant='outline'>{info.hub === 'hf' ? 'Hugging Face' : 'Civitai'}</Badge>
              <Badge variant={localState === 'installed' ? 'secondary' : 'outline'}>
                {localState === 'installed' ? '已安装' : localState === 'partial' ? '部分下载' : '未下载'}
              </Badge>
              {info.hub === 'civitai' && selectedVersion?.baseModel
                ? <Badge variant='outline'>基底 {selectedVersion.baseModel}</Badge>
                : null}
              {info.hub === 'hf'
                ? (
                  <Badge variant='outline' className='font-mono' title={selectedVersion?.hash}>
                    Hash {shortHash(selectedVersion?.hash)}
                  </Badge>
                  )
                : null}
              {loadingRemote
                ? (
                  <Badge variant='outline'>
                    <Loader2 className='h-3 w-3 animate-spin' />
                    更新远端信息
                  </Badge>
                  )
                : null}
            </div>
          </CardHeader>
          <CardContent className='flex flex-col gap-4'>
            <div className='flex flex-wrap items-center gap-x-5 gap-y-2 text-sm'>
              <CompactMetric label='总大小' value={formatBytes(info.totalBytes)} icon={<HardDrive className='h-4 w-4' />} />
              <CompactMetric label='下载数' value={formatNumber(info.downloads)} icon={<Download className='h-4 w-4' />} />
              <CompactMetric label='喜欢数' value={formatNumber(info.likes)} icon={<Heart className='h-4 w-4' />} />
            </div>

            <ModelBindingStatus
              hub={info.hub === 'hf' ? 'huggingface' : 'civitai'}
              modelId={info.id}
              versionId={selectedVersion?.id}
              onManageLinks={onManageLinks}
            />

            <div className='flex flex-col gap-3'>
              <div className='flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between'>
                <Tabs
                  value={selectedVersion?.id ?? ''}
                  onValueChange={onVersionChange}
                  items={info.versions.map((version) => ({ value: version.id, label: version.name }))}
                />
                <div className='flex flex-wrap items-center gap-2'>
                  <span className='text-xs text-muted-foreground'>
                    {showDownloadControls
                      ? `${logicalFiles.length} 个文件 · 已选 ${selectedLogicalCount} 个 · ${formatBytes(selectedBytes)}`
                      : `${logicalFiles.length} 个文件 · ${formatBytes(versionBytes)}`}
                  </span>
                  {showDownloadControls
                    ? (
                      <>
                        <Button type='button' variant='outline' size='sm' onClick={onSelectRecommended}>
                          推荐缺失项
                        </Button>
                        <Button type='button' variant='outline' size='sm' onClick={onSelectAll}>
                          全选未下载
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          onClick={onDownload}
                          disabled={readonly || submitting || activeDownload || selectedCount === 0}
                        >
                          {submitting || activeDownload ? <Loader2 className='h-4 w-4 animate-spin' /> : <Download className='h-4 w-4' />}
                          {downloadLabel}
                        </Button>
                      </>
                      )
                    : null}
                </div>
              </div>

              {downloadGroup ? <ModelDownloadProgress group={downloadGroup} /> : null}
              {readonly ? <p className='text-xs text-muted-foreground'>当前服务以只读模式运行。</p> : null}

              <FileTable
                files={versionFiles}
                selectedFileIds={selectedFileIds}
                onToggleFiles={onToggleFiles}
                states={fileStates}
              />
            </div>
          </CardContent>
        </Card>

      </div>
      {installed
        ? (
          <div className='flex justify-end'>
            <Button type='button' variant='ghost' disabled={readonly || removing} onClick={onRemove}>
              {removing
                ? <Loader2 className='h-4 w-4 animate-spin' />
                : <Trash2 className='h-4 w-4 text-destructive' />}
              删除本地文件
            </Button>
          </div>
          )
        : null}
    </div>
  )
}

function ModelBindingStatus ({
  hub,
  modelId,
  versionId,
  onManageLinks,
}: {
  hub: ManagedModel['hub']
  modelId: string
  versionId?: string
  onManageLinks: () => void
}) {
  const [links, setLinks] = useState<WebuiLink[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedLink, setSelectedLink] = useState<WebuiLink | null>(null)

  useEffect(() => {
    let active = true
    const loadLinks = () => {
      setLoading(true)
      loadJson<{ links: WebuiLink[] }>('/api/links/webui')
        .then((payload) => {
          if (!active) return
          setLinks(payload.links.filter((link) =>
            link.hub === hub && link.modelId === modelId && link.versionId === versionId
          ))
        })
        .catch(() => {
          if (active) setLinks([])
        })
        .finally(() => {
          if (active) setLoading(false)
        })
    }
    loadLinks()
    window.addEventListener('modomo:links-changed', loadLinks)
    return () => {
      active = false
      window.removeEventListener('modomo:links-changed', loadLinks)
    }
  }, [hub, modelId, versionId])

  const firstLink = links[0]

  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/30 px-3 py-2'>
        <div className='flex min-w-0 flex-wrap items-center gap-2 text-sm'>
          <Link2 className='h-4 w-4 text-muted-foreground' />
          {loading
            ? <span className='text-muted-foreground'>读取绑定状态</span>
            : firstLink
              ? (
                <>
                  <span className='text-muted-foreground'>已绑定</span>
                  <button
                    type='button'
                    className='inline-flex items-center gap-1 rounded-md border bg-card px-2 py-1 font-medium transition-colors hover:border-primary/40 hover:bg-primary/5'
                    aria-label='打开 WebUI 绑定配置'
                    title='打开 WebUI 绑定配置'
                    onClick={() => setSelectedLink(firstLink)}
                  >
                    WebUI
                    <ChevronRight className='h-3.5 w-3.5' />
                  </button>
                </>
                )
              : <span className='text-muted-foreground'>未绑定应用</span>}
        </div>
        <Button type='button' variant='outline' size='sm' onClick={onManageLinks} disabled={!versionId}>
          <Link2 className='h-4 w-4' />
          绑定
        </Button>
      </div>
      {selectedLink
        ? (
          <ExistingLinkDialog
            link={selectedLink}
            onClose={() => setSelectedLink(null)}
            onRemoved={() => {
              setSelectedLink(null)
              window.dispatchEvent(new Event('modomo:links-changed'))
            }}
          />
          )
        : null}
    </>
  )
}

function ExistingLinkDialog ({ link, onClose, onRemoved }: { link: WebuiLink; onClose: () => void; onRemoved: () => void }) {
  const [confirmingRemoval, setConfirmingRemoval] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !removing && !confirmingRemoval) onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [confirmingRemoval, onClose, removing])

  async function removeLink () {
    setRemoving(true)
    setMessage(null)
    try {
      await loadJson('/api/links/webui', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: link.id }),
      })
      onRemoved()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
      setConfirmingRemoval(false)
    } finally {
      setRemoving(false)
    }
  }

  return (
    <div
      className='fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4'
      role='presentation'
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !removing) onClose()
      }}
    >
      <div className='w-full max-w-lg rounded-lg border bg-card shadow-xl' role='dialog' aria-modal='true' aria-labelledby='existing-link-dialog-title'>
        <div className='border-b p-4'>
          <h2 id='existing-link-dialog-title' className='text-lg font-semibold'>WebUI 绑定配置</h2>
          <p className='mt-1 text-sm text-muted-foreground'>当前模型版本已绑定到 WebUI</p>
        </div>
        <div className='grid gap-3 p-4 text-sm'>
          {message ? <div className='rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive'>{message}</div> : null}
          <dl className='grid gap-x-4 gap-y-2 sm:grid-cols-[5rem_minmax(0,1fr)]'>
            <dt className='text-muted-foreground'>状态</dt>
            <dd><LinkStatusBadge status={link.status} /></dd>
            <dt className='text-muted-foreground'>类型</dt>
            <dd>{webuiModelTypeOptions.find((option) => option.value === link.modelType)?.label ?? link.modelType}</dd>
            <dt className='text-muted-foreground'>绑定方式</dt>
            <dd>{link.kind === 'relative-symlink' ? '相对软链接' : '硬链接'}</dd>
            <dt className='text-muted-foreground'>模型文件</dt>
            <dd className='break-all font-mono text-xs'>{link.filePath}</dd>
            <dt className='text-muted-foreground'>WebUI 目标</dt>
            <dd className='break-all font-mono text-xs'>{link.targetRelativePath}</dd>
          </dl>
        </div>
        <div className='flex justify-between gap-2 border-t p-4'>
          <Button type='button' variant='ghost' disabled={removing} onClick={() => setConfirmingRemoval(true)}>
            <Trash2 className='h-4 w-4 text-destructive' />解绑
          </Button>
          <Button type='button' variant='outline' disabled={removing} onClick={onClose}>关闭</Button>
        </div>
      </div>
      {confirmingRemoval
        ? (
          <ConfirmDialog
            title='解除应用绑定？'
            description={(
              <>
                <p>只会删除这个应用绑定，不会删除原始模型文件。</p>
                <p className='mt-2 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs'>{link.targetRelativePath}</p>
              </>
            )}
            confirmLabel='确认解绑'
            busy={removing}
            onCancel={() => setConfirmingRemoval(false)}
            onConfirm={() => removeLink().catch(() => undefined)}
          />
          )
        : null}
    </div>
  )
}

function ModelDownloadProgress ({ group }: { group: DownloadTaskGroup }) {
  const percent = group.totalBytes && group.totalBytes > 0
    ? Math.min(100, Math.round((group.completedBytes / group.totalBytes) * 100))
    : undefined
  const logicalCount = logicalDownloadFileCounts(group)
  return (
    <div className='rounded-md bg-muted/40 px-3 py-2'>
      <div className='mb-2 flex items-center justify-between gap-2'>
        <div className='flex items-center gap-2 text-sm font-medium'>
          <TaskStateBadge state={group.state} />
          <span>{logicalCount.completed}/{logicalCount.total} 逻辑文件</span>
        </div>
        <span className='text-xs text-muted-foreground'>{percent !== undefined ? `${percent}%` : '-'}</span>
      </div>
      <div className='h-2 overflow-hidden rounded-full bg-muted'>
        <div
          className='h-full bg-primary transition-[width] duration-200'
          style={{ width: `${percent ?? (group.state === 'completed' ? 100 : 0)}%` }}
        />
      </div>
      <div className='mt-1 flex justify-between text-xs text-muted-foreground'>
        <span>{formatBytes(group.completedBytes)} / {formatBytes(group.totalBytes)}</span>
        <span>{group.tasks.length} 个任务</span>
      </div>
    </div>
  )
}

function FileTable ({
  files,
  selectedFileIds,
  onToggleFiles,
  states,
}: {
  files: ModelInfoFile[]
  selectedFileIds: Set<string>
  onToggleFiles: (files: ModelInfoFile[], checked: boolean) => void
  states: Map<string, DisplayFileState>
}) {
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())
  const groups = groupLogicalFiles(files, (file) => file)

  if (files.length === 0) {
    return <div className='rounded-md border p-6 text-sm text-muted-foreground'>没有可展示的文件。</div>
  }

  function toggleGroup (key: string) {
    setExpandedGroups((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const items = groups.map((group) => {
    const representative = group.files[0]!
    const state = summarizeLogicalFileState(group, states)
    const selectable = group.files.filter((file) => file.downloadUrl && states.get(file.id)?.status !== 'completed')
    const selected = selectable.filter((file) => selectedFileIds.has(file.id)).length
    const checked = selected === selectable.length && selectable.length > 0
      ? true
      : selected > 0 ? 'indeterminate' as const : false
    const partLabel = group.expectedParts && group.files.length !== group.expectedParts
      ? `${group.files.length}/${group.expectedParts} 个分片`
      : `${group.expectedParts ?? group.files.length} 个分片`
    return { group, representative, state, selectable, checked, partLabel }
  })

  function shardDetails (group: LogicalFileGroup<ModelInfoFile>) {
    return (
      <div className='max-h-64 space-y-1 overflow-auto rounded-md border bg-background p-2'>
        {group.files.map((file) => (
          <div key={file.id} className='flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-muted/50'>
            <span className='min-w-0 flex-1 truncate' title={file.path}>{file.name}</span>
            <span className='shrink-0 text-muted-foreground'>{formatBytes(file.sizeBytes)}</span>
            <ManagedFileStateBadge state={states.get(file.id)?.status ?? 'not_downloaded'} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <>
      <div className='hidden sm:block'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className='w-10' />
              <TableHead>文件</TableHead>
              <TableHead>类型</TableHead>
              <TableHead className='text-right'>大小</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className='w-28 text-right'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(({ group, representative, state, selectable, checked, partLabel }) => {
              const expanded = expandedGroups.has(group.key)
              return (
                <Fragment key={group.key}>
                  <TableRow>
                    <TableCell>
                      <Checkbox
                        checked={checked}
                        disabled={selectable.length === 0}
                        onCheckedChange={(nextChecked) => onToggleFiles(selectable, nextChecked === true)}
                        aria-label={`选择 ${group.name}`}
                      />
                    </TableCell>
                    <TableCell>
                      <div className='flex min-w-0 flex-col gap-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='truncate font-medium'>{group.name}</span>
                          {group.sharded ? <Badge variant='outline'>{partLabel}</Badge> : null}
                        </div>
                        {hasDistinctSecondaryText(group.name, group.path)
                          ? <span className='truncate text-xs text-muted-foreground'>{group.path}</span>
                          : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-wrap gap-1'>
                        {representative.primary ? <Badge variant='secondary'>primary</Badge> : null}
                        {representative.type ? <Badge variant='outline'>{representative.type}</Badge> : null}
                        {representative.format ? <Badge variant='outline'>{representative.format}</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className='text-right'>{formatBytes(totalLogicalFileBytes(group, (file) => file))}</TableCell>
                    <TableCell className='min-w-40'>
                      <div className='flex flex-col gap-2'>
                        <ManagedFileStateBadge state={state.status} />
                        {state.status === 'downloading' || state.status === 'queued' || state.status === 'partial'
                          ? <FileDownloadProgress file={state} />
                          : null}
                      </div>
                    </TableCell>
                    <TableCell className='text-right'>
                      {group.sharded
                        ? (
                          <Button type='button' variant='ghost' size='sm' onClick={() => toggleGroup(group.key)}>
                            {expanded ? <ChevronDown className='h-4 w-4' /> : <ChevronRight className='h-4 w-4' />}
                            分片
                          </Button>
                          )
                        : representative.downloadUrl
                          ? (
                            <div className='flex justify-end gap-1'>
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon'
                                title='复制链接'
                                onClick={() => {
                                  navigator.clipboard.writeText(representative.downloadUrl ?? '').catch(() => undefined)
                                }}
                              >
                                <Copy className='h-4 w-4' />
                              </Button>
                              <Button asChild variant='ghost' size='icon' title='打开链接'>
                                <a href={representative.downloadUrl} target='_blank' rel='noreferrer'>
                                  <ExternalLink className='h-4 w-4' />
                                </a>
                              </Button>
                            </div>
                            )
                          : <span className='text-muted-foreground'>-</span>}
                    </TableCell>
                  </TableRow>
                  {group.sharded && expanded
                    ? (
                      <TableRow className='bg-muted/20 hover:bg-muted/20'>
                        <TableCell colSpan={6} className='p-3'>{shardDetails(group)}</TableCell>
                      </TableRow>
                      )
                    : null}
                </Fragment>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <div className='grid gap-3 sm:hidden'>
        {items.map(({ group, representative, state, selectable, checked, partLabel }) => {
          const expanded = expandedGroups.has(group.key)
          return (
            <div key={group.key} className='rounded-md border p-3'>
              <div className='flex items-start gap-3'>
                <Checkbox
                  checked={checked}
                  disabled={selectable.length === 0}
                  onCheckedChange={(nextChecked) => onToggleFiles(selectable, nextChecked === true)}
                  aria-label={`选择 ${group.name}`}
                />
                <div className='min-w-0 flex-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='max-w-full truncate font-medium'>{group.name}</span>
                    {group.sharded ? <Badge variant='outline'>{partLabel}</Badge> : null}
                  </div>
                  <div className='mt-1 flex flex-wrap gap-1'>
                    {representative.primary ? <Badge variant='secondary'>primary</Badge> : null}
                    {representative.type ? <Badge variant='outline'>{representative.type}</Badge> : null}
                    {representative.format ? <Badge variant='outline'>{representative.format}</Badge> : null}
                  </div>
                </div>
              </div>
              <div className='mt-3 flex items-center justify-between gap-3'>
                <span className='text-sm text-muted-foreground'>{formatBytes(totalLogicalFileBytes(group, (file) => file))}</span>
                <ManagedFileStateBadge state={state.status} />
              </div>
              {state.status === 'downloading' || state.status === 'queued' || state.status === 'partial'
                ? <div className='mt-3'><FileDownloadProgress file={state} /></div>
                : null}
              {group.sharded
                ? (
                  <div className='mt-2'>
                    <Button type='button' variant='ghost' size='sm' onClick={() => toggleGroup(group.key)}>
                      {expanded ? <ChevronDown className='h-4 w-4' /> : <ChevronRight className='h-4 w-4' />}
                      查看分片
                    </Button>
                  </div>
                  )
                : null}
              {group.sharded && expanded ? <div className='mt-2'>{shardDetails(group)}</div> : null}
            </div>
          )
        })}
      </div>
    </>
  )
}

function FileDownloadProgress ({
  file,
}: {
  file: { completedBytes: number; totalBytes?: number; status?: string }
}) {
  const percent = file.totalBytes && file.totalBytes > 0
    ? Math.min(100, Math.round((file.completedBytes / file.totalBytes) * 100))
    : undefined
  return (
    <div className='min-w-32'>
      <div className='mb-1 flex justify-between gap-2 text-xs text-muted-foreground'>
        <span>{formatBytes(file.completedBytes)}</span>
        <span>{percent !== undefined ? `${percent}%` : '-'}</span>
      </div>
      <div className='h-2 overflow-hidden rounded-full bg-muted'>
        <div
          className='h-full bg-primary transition-[width] duration-200'
          style={{ width: `${percent ?? (file.status === 'completed' ? 100 : 0)}%` }}
        />
      </div>
    </div>
  )
}

function TaskStateBadge ({ state }: { state: DownloadTaskState }) {
  const label: Record<DownloadTaskState, string> = {
    queued: '排队中',
    running: '下载中',
    completed: '已完成',
    failed: '失败',
  }
  return (
    <Badge variant={state === 'completed' ? 'secondary' : state === 'failed' ? 'destructive' : 'outline'}>
      {state === 'running' ? <Loader2 className='h-3 w-3 animate-spin' /> : null}
      {label[state]}
    </Badge>
  )
}

interface BindableModelFile {
  key: string
  hub: ManagedModel['hub']
  modelId: string
  versionId: string
  filePath: string
  name: string
  modelType?: string
}

export const webuiModelTypeOptions: Array<{ value: WebuiModelType; label: string; folder: string }> = [
  { value: 'checkpoint', label: 'Checkpoint', folder: 'Stable-diffusion' },
  { value: 'lora', label: 'LoRA', folder: 'Lora' },
  { value: 'controlnet', label: 'ControlNet', folder: 'ControlNet' },
  { value: 'embedding', label: 'Embedding', folder: 'embeddings' },
]

function isWebuiModelFile (filePath: string): boolean {
  return /\.(safetensors|ckpt|pt|pth|bin)$/i.test(filePath)
}

function inferWebuiModelType (file?: BindableModelFile, versionType?: WebuiModelType): WebuiModelType {
  const candidate = versionType ?? file?.modelType
  return webuiModelTypeOptions.some((option) => option.value === candidate)
    ? candidate as WebuiModelType
    : 'checkpoint'
}

export function WebuiLinkDialog ({
  target,
  readonly,
  onClose,
}: {
  target: LinkDialogTarget
  readonly: boolean
  onClose: () => void
}) {
  const files = useMemo<BindableModelFile[]>(() => target.version.manifestFiles
    .filter((manifest) => manifest.localExists && isWebuiModelFile(manifest.file.path))
    .map((manifest) => ({
      key: manifest.file.path,
      hub: target.model.hub,
      modelId: target.model.modelId,
      versionId: target.version.id,
      filePath: manifest.file.path,
      name: manifest.file.name,
      modelType: manifest.file.type,
    })), [target])
  const [selectedFileKey, setSelectedFileKey] = useState(files[0]?.key ?? '')
  const selectedFile = files.find((file) => file.key === selectedFileKey)
  const [modelType, setModelType] = useState<WebuiModelType>(() => inferWebuiModelType(files[0], target.version.modelType))
  const [kind, setKind] = useState<WebuiLinkKind>('relative-symlink')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    setModelType(inferWebuiModelType(selectedFile, target.version.modelType))
  }, [selectedFile, target.version.modelType])

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  async function createLink () {
    if (!selectedFile) return
    setSaving(true)
    setMessage(null)
    try {
      await loadJson<{ link: WebuiLink }>('/api/links/webui', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hub: selectedFile.hub,
          modelId: selectedFile.modelId,
          versionId: selectedFile.versionId,
          filePath: selectedFile.filePath,
          modelType,
          kind,
        }),
      })
      window.dispatchEvent(new Event('modomo:links-changed'))
      onClose()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className='fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4'
      role='presentation'
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className='w-full max-w-xl rounded-lg border bg-card shadow-xl' role='dialog' aria-modal='true' aria-labelledby='webui-link-dialog-title'>
        <div className='border-b p-4'>
          <h2 id='webui-link-dialog-title' className='text-lg font-semibold'>绑定到 WebUI</h2>
          <p className='mt-1 break-all text-sm text-muted-foreground'>{target.model.name} · {target.version.name}</p>
        </div>
        <div className='grid gap-4 p-4'>
          {files.length > 0
            ? (
              <>
                <label className='grid gap-1.5 text-sm'>
                  <span className='font-medium'>模型文件</span>
                  <Select value={selectedFileKey} onValueChange={setSelectedFileKey}>
                    <SelectTrigger className='h-10 w-full bg-background' aria-label='模型文件'><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {files.map((file) => <SelectItem key={file.key} value={file.key}>{file.filePath}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </label>
                <div className='grid gap-3 sm:grid-cols-2'>
                  <label className='grid gap-1.5 text-sm'>
                    <span className='font-medium'>WebUI 类型</span>
                    <Select value={modelType} onValueChange={(value) => setModelType(value as WebuiModelType)}>
                      <SelectTrigger className='h-10 w-full bg-background' aria-label='WebUI 类型'><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {webuiModelTypeOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label} · {option.folder}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <span className='text-xs text-muted-foreground'>根据所选模型文件自动切换，可手动调整。</span>
                  </label>
                  <label className='grid gap-1.5 text-sm'>
                    <span className='font-medium'>绑定方式</span>
                    <Select value={kind} onValueChange={(value) => setKind(value as WebuiLinkKind)}>
                      <SelectTrigger className='h-10 w-full bg-background' aria-label='绑定方式'><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value='relative-symlink'>相对软链接（推荐）</SelectItem>
                        <SelectItem value='hardlink'>硬链接</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                </div>
              </>
              )
            : <div className='rounded-md border border-dashed p-5 text-sm text-muted-foreground'>这个版本还没有可绑定的本地权重文件。</div>}
          {message ? <div className='rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive'>{message}</div> : null}
        </div>
        <div className='flex justify-end gap-2 border-t p-4'>
          <Button type='button' variant='ghost' onClick={onClose}>取消</Button>
          <Button type='button' disabled={!selectedFile || readonly || saving} onClick={() => createLink().catch(() => undefined)}>
            {saving ? <Loader2 className='h-4 w-4 animate-spin' /> : <Link2 className='h-4 w-4' />}
            创建绑定
          </Button>
        </div>
      </div>
    </div>
  )
}

export function ConfirmDialog ({
  title,
  description,
  confirmLabel,
  busy = false,
  onCancel,
  onConfirm,
}: {
  title: string
  description: ReactNode
  confirmLabel: string
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [busy, onCancel])

  return (
    <div
      className='fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4'
      role='presentation'
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
    >
      <div className='w-full max-w-md rounded-lg border bg-card shadow-xl' role='alertdialog' aria-modal='true' aria-labelledby='confirm-dialog-title'>
        <div className='p-5'>
          <h2 id='confirm-dialog-title' className='text-lg font-semibold'>{title}</h2>
          <div className='mt-2 text-sm text-muted-foreground'>{description}</div>
        </div>
        <div className='flex justify-end gap-2 border-t p-4'>
          <Button type='button' variant='ghost' disabled={busy} onClick={onCancel}>取消</Button>
          <Button type='button' variant='destructive' disabled={busy} onClick={onConfirm}>
            {busy ? <Loader2 className='h-4 w-4 animate-spin' /> : <Trash2 className='h-4 w-4' />}
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function LinkStatusBadge ({ status }: { status: WebuiLink['status'] }) {
  const labels: Record<WebuiLink['status'], string> = {
    active: '正常',
    broken: '源文件缺失',
    missing: '目标缺失',
    'source-missing': '源已删除，硬链接仍有效',
    conflict: '目标被修改',
  }
  return <Badge variant={status === 'active' ? 'secondary' : status === 'conflict' ? 'destructive' : 'outline'}>{labels[status]}</Badge>
}

function CompactMetric ({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  return (
    <div className='inline-flex items-center gap-1.5 text-muted-foreground' title={`${label}：${value}`} aria-label={`${label}：${value}`}>
      {icon}
      <span className='font-medium text-foreground'>{value}</span>
    </div>
  )
}
