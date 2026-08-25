import { useState } from 'react'
import { Activity, CheckCircle2, RefreshCw, Server, Settings2 } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { cn } from '../lib/utils'
import { type HealthPayload } from './app-shared'
import { DirectoryItem } from './model-sections'

export function StatusSection ({
  health,
  config,
  events,
  refreshing,
  onRefresh,
}: {
  health: HealthPayload | null
  config: unknown
  events: string[]
  refreshing: boolean
  onRefresh: () => void
}) {
  const [copiedDirectory, setCopiedDirectory] = useState<'config' | 'storage' | null>(null)

  function copyDirectory (kind: 'config' | 'storage', value: string) {
    navigator.clipboard.writeText(value)
      .then(() => {
        setCopiedDirectory(kind)
        window.setTimeout(() => setCopiedDirectory((current) => current === kind ? null : current), 1200)
      })
      .catch(() => undefined)
  }

  return (
    <div className='grid gap-4 lg:grid-cols-2'>
      <div className='flex justify-end lg:col-span-2'>
        <Button type='button' variant='outline' size='sm' onClick={onRefresh} disabled={refreshing}>
          <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
          刷新运行状态
        </Button>
      </div>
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
          <Metric label='下载引擎' value={health?.downloadEngine === 'folder-proxy' ? '文件夹代理' : health?.downloadEngine ?? '-'} />
          <Metric label='只读' value={health?.readonly ? '是' : '否'} />
          <div className='grid gap-2 sm:col-span-2'>
            <div className='rounded-md border bg-muted/30 px-3 py-2'>
              <DirectoryItem
                label='配置目录'
                value={health?.configDirectory ?? '-'}
                copied={copiedDirectory === 'config'}
                onCopy={() => copyDirectory('config', health?.configDirectory ?? '')}
              />
            </div>
            <div className='rounded-md border bg-muted/30 px-3 py-2'>
              <DirectoryItem
                label='下载目录'
                value={health?.storageRoot ?? '-'}
                copied={copiedDirectory === 'storage'}
                onCopy={() => copyDirectory('storage', health?.storageRoot ?? '')}
              />
            </div>
          </div>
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
