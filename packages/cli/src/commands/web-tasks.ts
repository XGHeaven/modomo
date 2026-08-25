import { randomUUID } from 'node:crypto'
import type { DownloadJobRequest, DownloadJobResult } from './web-download.js'

export type WebTaskState = 'queued' | 'running' | 'completed' | 'failed'

export interface DownloadTaskFileProgress {
  fileId: string
  name: string
  dest?: string
  status: 'queued' | 'downloading' | 'completed' | 'failed' | 'skipped'
  completedBytes: number
  totalBytes?: number
  message?: string
}

export interface DownloadTaskProgress {
  filesCompleted: number
  filesTotal: number
  completedBytes: number
  totalBytes?: number
  files: DownloadTaskFileProgress[]
  currentFile?: {
    fileId: string
    name: string
    completedBytes: number
    totalBytes?: number
  }
}

export interface DownloadWebTask {
  id: string
  type: 'download'
  group: string
  state: WebTaskState
  createdAt: string
  updatedAt: string
  request: DownloadJobRequest
  progress: DownloadTaskProgress
  result?: DownloadJobResult
  error?: { message: string; code?: string }
}

export type WebTaskEvent =
  | { type: 'connected'; tasks: DownloadWebTask[] }
  | { type: 'task'; task: DownloadWebTask }
  | { type: 'heartbeat'; timestamp: string }

type TaskListener = (event: WebTaskEvent) => void

export class WebTaskManager {
  private readonly tasks = new Map<string, DownloadWebTask>()
  private readonly listeners = new Set<TaskListener>()
  private readonly pending: Array<{ taskId: string; run: () => Promise<void> }> = []
  private runningCount = 0

  constructor (private readonly concurrency = 2) {}

  createDownload (request: DownloadJobRequest): DownloadWebTask {
    const now = new Date().toISOString()
    const task: DownloadWebTask = {
      id: randomUUID(),
      type: 'download',
      group: request.group ?? `${request.source}#${request.versionId}`,
      state: 'queued',
      createdAt: now,
      updatedAt: now,
      request,
      progress: {
        filesCompleted: 0,
        filesTotal: request.fileIds.length,
        completedBytes: 0,
        files: request.fileIds.map((fileId) => ({
          fileId,
          name: fileId,
          status: 'queued',
          completedBytes: 0,
        })),
      },
    }
    this.tasks.set(task.id, task)
    this.trimCompletedTasks()
    this.emit({ type: 'task', task })
    return task
  }

  get (id: string): DownloadWebTask | undefined {
    return this.tasks.get(id)
  }

  list (): DownloadWebTask[] {
    return [...this.tasks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  getActiveDownloadByGroup (group: string): DownloadWebTask | undefined {
    return this.list().find((task) =>
      task.group === group && (task.state === 'queued' || task.state === 'running')
    )
  }

  schedule (taskId: string, run: () => Promise<void>): void {
    this.pending.push({ taskId, run })
    this.drain()
  }

  update (
    id: string,
    patch: Partial<Omit<DownloadWebTask, 'id' | 'type' | 'group' | 'createdAt' | 'request'>>
  ): DownloadWebTask | undefined {
    const current = this.tasks.get(id)
    if (!current) return undefined
    const next: DownloadWebTask = {
      ...current,
      ...patch,
      progress: patch.progress ?? current.progress,
      updatedAt: new Date().toISOString(),
    }
    this.tasks.set(id, next)
    this.emit({ type: 'task', task: next })
    if (next.state === 'completed' || next.state === 'failed') {
      this.trimCompletedTasks()
    }
    return next
  }

  subscribe (listener: TaskListener): () => void {
    this.listeners.add(listener)
    listener({ type: 'connected', tasks: this.list() })
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit (event: WebTaskEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        this.listeners.delete(listener)
      }
    }
  }

  private trimCompletedTasks (): void {
    const terminal = this.list().filter((task) => task.state === 'completed' || task.state === 'failed')
    for (const task of terminal.slice(100)) {
      this.tasks.delete(task.id)
    }
  }

  private drain (): void {
    while (this.runningCount < this.concurrency) {
      const job = this.pending.shift()
      if (!job) return
      if (this.tasks.get(job.taskId)?.state !== 'queued') continue
      this.runningCount += 1
      job.run().catch(() => undefined).finally(() => {
        this.runningCount -= 1
        this.drain()
      })
    }
  }
}
