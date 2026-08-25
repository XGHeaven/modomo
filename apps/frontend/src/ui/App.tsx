import { useEffect, useMemo, useState } from 'react'
import { FileDown } from 'lucide-react'
import { Tabs } from '../components/ui/tabs'
import {
  defaultSelectedFileIds,
  groupDownloadTasks,
  loadJson,
  managedModelToInfo,
  modelDownloadGroup,
  modelPath,
  readAppRoute,
  sectionPath,
  sections,
  shardFileInfo,
  type AppRoute,
  type DownloadWebTask,
  type HealthPayload,
  type InstalledModel,
  type LinkDialogTarget,
  type LinkPlatform,
  type ManagedModel,
  type ManagedModelsPayload,
  type ModelInfoFile,
  type ModelInfoResult,
  type Section,
  type WebTaskEvent,
} from './app-shared'
import { ConfirmDialog, ManagedModelsSection, ModelSection, RuntimeBadge, WebuiLinkDialog } from './model-sections'
import { LinksSection } from './links-section'
import { StatusSection } from './status-section'

export { shardFileInfo }

export function App () {
  const [route, setRoute] = useState<AppRoute>(() => readAppRoute())
  const [source, setSource] = useState('')
  const [health, setHealth] = useState<HealthPayload | null>(null)
  const [config, setConfig] = useState<unknown>(null)
  const [platforms, setPlatforms] = useState<LinkPlatform[]>([])
  const [managedModels, setManagedModels] = useState<ManagedModel[]>([])
  const [info, setInfo] = useState<ModelInfoResult | null>(null)
  const [versionId, setVersionId] = useState('')
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set())
  const [events, setEvents] = useState<string[]>([])
  const [downloadTasks, setDownloadTasks] = useState<DownloadWebTask[]>([])
  const [loadingInfo, setLoadingInfo] = useState(false)
  const [loadingManagedModels, setLoadingManagedModels] = useState(false)
  const [managedModelsLoaded, setManagedModelsLoaded] = useState(false)
  const [removingModelKey, setRemovingModelKey] = useState<string | null>(null)
  const [pendingModelRemoval, setPendingModelRemoval] = useState<InstalledModel | null>(null)
  const [submittingDownload, setSubmittingDownload] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [linkDialogTarget, setLinkDialogTarget] = useState<LinkDialogTarget | null>(null)
  const [error, setError] = useState<string | null>(null)
  const activeSection = route.section

  function navigate (path: string, replace = false, state?: Record<string, unknown>) {
    if (`${window.location.pathname}${window.location.search}` !== path) {
      if (replace) window.history.replaceState(state ?? window.history.state, '', path)
      else window.history.pushState(state ?? null, '', path)
    }
    setRoute(readAppRoute())
  }

  function navigateToSection (section: Section) {
    navigate(sectionPath(section))
  }

  function navigateToModel (
    model: Pick<ManagedModel, 'hub' | 'modelId'>,
    preferredVersionId?: string,
    replace = false
  ) {
    navigate(
      modelPath(model, preferredVersionId),
      replace,
      replace
        ? undefined
        : { modomoFromModels: route.section === 'models' && !route.model }
    )
  }

  function openLinkDialog (model: ManagedModel, targetVersionId: string) {
    const version = model.versions.find((candidate) => candidate.id === targetVersionId)
    if (version) setLinkDialogTarget({ model, version })
  }

  function navigateBackToModels () {
    const state = window.history.state as { modomoFromModels?: boolean } | null
    if (state?.modomoFromModels) {
      window.history.back()
      return
    }
    navigate('/models', true)
  }

  const selectedVersion = useMemo(() => {
    return info?.versions.find((version) => version.id === versionId) ?? info?.versions[0]
  }, [info, versionId])

  const selectedFiles = useMemo(() => {
    if (!selectedVersion) {
      return []
    }
    return selectedVersion.files.filter((file) => selectedFileIds.has(file.id))
  }, [selectedFileIds, selectedVersion])

  const selectedDownloadGroup = useMemo(() => {
    if (!info || !selectedVersion) return undefined
    const key = modelDownloadGroup(info, selectedVersion.id)
    return groupDownloadTasks(downloadTasks).find((group) => group.key === key)
  }, [downloadTasks, info, selectedVersion])

  const selectedManagedVersion = useMemo(() => {
    if (!info || !selectedVersion) return undefined
    const hub = info.hub === 'hf' ? 'huggingface' : 'civitai'
    return managedModels
      .find((model) => model.hub === hub && model.modelId === info.id)
      ?.versions.find((version) => version.id === selectedVersion.id)
  }, [info, managedModels, selectedVersion])

  async function loadManagedModels () {
    setLoadingManagedModels(true)
    try {
      const payload = await loadJson<ManagedModelsPayload>('/api/models')
      setManagedModels(payload.models)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingManagedModels(false)
      setManagedModelsLoaded(true)
    }
  }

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

  async function addManagedModel () {
    const trimmed = source.trim()
    if (!trimmed) {
      setError('请输入 Hugging Face 或 Civitai 模型地址')
      return
    }
    setLoadingInfo(true)
    setError(null)
    try {
      const nextInfo = await loadJson<ModelInfoResult>('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: trimmed }),
      })
      const firstVersion = nextInfo.versions[0]
      setInfo(nextInfo)
      setVersionId(firstVersion?.id ?? '')
      setSelectedFileIds(new Set(defaultSelectedFileIds(firstVersion, undefined, nextInfo.hub)))
      navigateToModel({
        hub: nextInfo.hub === 'hf' ? 'huggingface' : 'civitai',
        modelId: nextInfo.id,
      }, firstVersion?.id)
      await loadManagedModels()
      setSource('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoadingInfo(false)
    }
  }

  async function openManagedModel (model: ManagedModel, preferredVersionId?: string) {
    const localInfo = managedModelToInfo(model)
    const targetVersionId = preferredVersionId ?? model.versions[0]?.id
    const localVersion = localInfo.versions.find((version) => version.id === targetVersionId) ?? localInfo.versions[0]
    const managedVersion = model.versions.find((version) => version.id === localVersion?.id)
    setInfo(localInfo)
    setVersionId(localVersion?.id ?? '')
    setSelectedFileIds(new Set(defaultSelectedFileIds(localVersion, managedVersion, localInfo.hub)))
    setLoadingInfo(true)
    setError(null)
    try {
      const nextInfo = await loadJson<ModelInfoResult>(`/api/models/info?source=${encodeURIComponent(model.source)}`)
      const nextVersion = nextInfo.versions.find((version) => version.id === targetVersionId) ?? nextInfo.versions[0]
      const nextManagedVersion = model.versions.find((version) => version.id === nextVersion?.id)
      setInfo(nextInfo)
      setVersionId(nextVersion?.id ?? '')
      setSelectedFileIds(new Set(defaultSelectedFileIds(nextVersion, nextManagedVersion, nextInfo.hub)))
      if (nextVersion) {
        setManagedModels((current) => current.map((candidate) => {
          if (candidate.hub !== model.hub || candidate.modelId !== model.modelId) return candidate
          return {
            ...candidate,
            versions: candidate.versions.map((version) => version.id === nextVersion.id
              ? {
                  ...version,
                  hash: nextVersion.hash ?? version.hash,
                  imageUrl: nextVersion.imageUrl ?? version.imageUrl,
                  baseModel: nextVersion.baseModel ?? version.baseModel,
                }
              : version),
          }
        }))
      }
    } catch (e) {
      setEvents((current) => ['远端不可用，详情继续使用本地清单', ...current].slice(0, 8))
    } finally {
      setLoadingInfo(false)
    }
  }

  async function removeInstalledModel (model: InstalledModel): Promise<boolean> {
    const key = `${model.hub}-${model.modelId}-${model.versionId}`
    setRemovingModelKey(key)
    setError(null)
    try {
      await loadJson<{ ok: boolean }>('/api/models', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hub: model.hub,
          modelId: model.modelId,
          versionId: model.versionId,
        }),
      })
      await loadManagedModels()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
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
      const { task } = await loadJson<{ task: DownloadWebTask }>('/api/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: info.source,
          versionId: selectedVersion.id,
          fileIds: selectedFiles.map((file) => file.id),
          group: modelDownloadGroup(info, selectedVersion.id),
        }),
      })
      setDownloadTasks((current) => [task, ...current.filter((item) => item.id !== task.id)])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSubmittingDownload(false)
    }
  }

  function toggleFiles (files: ModelInfoFile[], checked: boolean) {
    setSelectedFileIds((current) => {
      const next = new Set(current)
      for (const file of files) {
        if (checked) next.add(file.id)
        else next.delete(file.id)
      }
      return next
    })
  }

  function selectRecommended () {
    if (!selectedVersion) {
      return
    }
    setSelectedFileIds(new Set(defaultSelectedFileIds(selectedVersion, selectedManagedVersion, info?.hub)))
  }

  function selectAll () {
    if (!selectedVersion) {
      return
    }
    const completedIds = new Set(
      selectedManagedVersion?.manifestFiles
        .filter((manifest) => manifest.localExists)
        .map((manifest) => manifest.file.id) ?? []
    )
    setSelectedFileIds(new Set(
      selectedVersion.files
        .filter((file) => file.downloadUrl && !completedIds.has(file.id))
        .map((file) => file.id)
    ))
  }

  function handleAsyncError (e: unknown) {
    setError(e instanceof Error ? e.message : String(e))
  }

  useEffect(() => {
    if (window.location.pathname === '/') {
      window.history.replaceState(null, '', '/models')
      setRoute(readAppRoute())
    }
    const onPopState = () => setRoute(readAppRoute())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (route.section !== 'models') return
    if (!route.model) {
      setInfo(null)
      return
    }
    if (!managedModelsLoaded) return
    const model = managedModels.find((candidate) =>
      candidate.hub === route.model?.hub && candidate.modelId === route.model.modelId
    )
    if (!model) {
      setInfo(null)
      setError('未找到该纳管模型')
      return
    }
    const infoHub = info?.hub === 'hf' ? 'huggingface' : info?.hub
    if (info && infoHub === model.hub && info.id === model.modelId) {
      const nextVersion = info.versions.find((version) => version.id === route.model?.versionId) ?? info.versions[0]
      if (nextVersion && nextVersion.id !== versionId) {
        setVersionId(nextVersion.id)
        const managedVersion = model.versions.find((version) => version.id === nextVersion?.id)
        setSelectedFileIds(new Set(defaultSelectedFileIds(nextVersion, managedVersion, info.hub)))
      }
      return
    }
    openManagedModel(model, route.model.versionId).catch(handleAsyncError)
  }, [info, managedModels, managedModelsLoaded, route, versionId])

  useEffect(() => {
    refreshRuntime().catch(handleAsyncError)
    loadManagedModels().catch(handleAsyncError)
    const eventSource = new EventSource('/api/events')
    eventSource.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as WebTaskEvent
        if (payload.type === 'connected') {
          setDownloadTasks(payload.tasks)
          setEvents((current) => ['任务事件流已连接', ...current].slice(0, 8))
        } else if (payload.type === 'task') {
          setDownloadTasks((current) => [
            payload.task,
            ...current.filter((task) => task.id !== payload.task.id),
          ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
          setEvents((current) => [
            `下载 ${payload.task.id.slice(0, 8)}: ${payload.task.state}`,
            ...current,
          ].slice(0, 8))
          if (payload.task.state === 'completed' || payload.task.state === 'failed') {
            loadManagedModels().catch(handleAsyncError)
          }
        }
      } catch {
        setEvents((current) => [event.data, ...current].slice(0, 8))
      }
    }
    eventSource.onerror = () => {
      setEvents((current) => ['任务事件流断开，正在自动重连', ...current].slice(0, 8))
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
          <RuntimeBadge health={health} />
        </header>

        <Tabs value={activeSection} onValueChange={(value) => navigateToSection(value as Section)} items={sections} />

        {error
          ? (
            <div className='rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive'>
              {error}
            </div>
            )
          : null}

        {activeSection === 'models'
          ? (
              info
                ? (
                  <ModelSection
                    info={info}
                    selectedVersion={selectedVersion}
                    selectedFileIds={selectedFileIds}
                    onVersionChange={(nextVersionId) => {
                      const nextVersion = info.versions.find((version) => version.id === nextVersionId)
                      setVersionId(nextVersionId)
                      const managedVersion = managedModels
                        .find((model) => model.modelId === info.id && model.hub === (info.hub === 'hf' ? 'huggingface' : 'civitai'))
                        ?.versions.find((version) => version.id === nextVersionId)
                      setSelectedFileIds(new Set(defaultSelectedFileIds(nextVersion, managedVersion, info.hub)))
                      navigateToModel({
                        hub: info.hub === 'hf' ? 'huggingface' : 'civitai',
                        modelId: info.id,
                      }, nextVersionId, true)
                    }}
                    onToggleFiles={toggleFiles}
                    onSelectAll={selectAll}
                    onSelectRecommended={selectRecommended}
                    onDownload={() => {
                      submitDownload().catch(handleAsyncError)
                    }}
                    onBack={navigateBackToModels}
                    onManageLinks={() => {
                      const hub = info.hub === 'hf' ? 'huggingface' : 'civitai'
                      const model = managedModels.find((candidate) => candidate.hub === hub && candidate.modelId === info.id)
                      if (model && selectedVersion) openLinkDialog(model, selectedVersion.id)
                    }}
                    onRemove={selectedManagedVersion?.installed
                      ? () => setPendingModelRemoval(selectedManagedVersion.installed!)
                      : undefined}
                    submitting={submittingDownload}
                    removing={selectedManagedVersion?.installed
                      ? removingModelKey === `${selectedManagedVersion.installed.hub}-${selectedManagedVersion.installed.modelId}-${selectedManagedVersion.installed.versionId}`
                      : false}
                    readonly={health?.readonly ?? false}
                    downloadGroup={selectedDownloadGroup}
                    managedVersion={selectedManagedVersion}
                    loadingRemote={loadingInfo}
                  />
                  )
                : (
                  <ManagedModelsSection
                    models={managedModels}
                    source={source}
                    loading={loadingManagedModels || loadingInfo}
                    readonly={health?.readonly ?? false}
                    downloadTasks={downloadTasks}
                    platforms={platforms}
                    storageRoot={health?.storageRoot ?? ''}
                    removingModelKey={removingModelKey}
                    onSourceChange={setSource}
                    onAdd={() => {
                      addManagedModel().catch(handleAsyncError)
                    }}
                    onOpen={(model, selectedVersionId) => {
                      navigateToModel(model, selectedVersionId)
                    }}
                    onRefresh={() => {
                      loadManagedModels().catch(handleAsyncError)
                    }}
                    onRemove={setPendingModelRemoval}
                    onManageLinks={openLinkDialog}
                  />
                  )
            )
          : null}

        {activeSection === 'links'
          ? <LinksSection platforms={platforms} readonly={health?.readonly ?? false} />
          : null}

        {activeSection === 'status'
          ? (
            <StatusSection
              health={health}
              config={config}
              events={events}
              refreshing={refreshing}
              onRefresh={() => refreshRuntime().catch(handleAsyncError)}
            />
            )
          : null}

        {linkDialogTarget
          ? (
            <WebuiLinkDialog
              key={`${linkDialogTarget.model.hub}:${linkDialogTarget.model.modelId}:${linkDialogTarget.version.id}`}
              target={linkDialogTarget}
              readonly={health?.readonly ?? false}
              onClose={() => setLinkDialogTarget(null)}
            />
            )
          : null}

        {pendingModelRemoval
          ? (
            <ConfirmDialog
              title='删除本地模型文件？'
              description={(
                <>
                  <p>将删除该版本已下载的模型文件，但保留模型记录。</p>
                  <p className='mt-2 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs'>
                    {pendingModelRemoval.hub} / {pendingModelRemoval.modelId} @ {pendingModelRemoval.versionId}
                  </p>
                </>
              )}
              confirmLabel='删除本地文件'
              busy={removingModelKey !== null}
              onCancel={() => setPendingModelRemoval(null)}
              onConfirm={() => {
                removeInstalledModel(pendingModelRemoval)
                  .then((removed) => {
                    if (removed) setPendingModelRemoval(null)
                  })
                  .catch(handleAsyncError)
              }}
            />
            )
          : null}
      </div>
    </main>
  )
}
