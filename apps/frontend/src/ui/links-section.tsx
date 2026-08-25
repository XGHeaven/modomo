import { useEffect, useState } from 'react'
import { Link2, RefreshCw, Trash2 } from 'lucide-react'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { cn } from '../lib/utils'
import { loadJson, type LinkPlatform, type WebuiLink } from './app-shared'
import { ConfirmDialog, LinkStatusBadge, webuiModelTypeOptions } from './model-sections'

export function LinksSection ({ platforms, readonly }: { platforms: LinkPlatform[]; readonly: boolean }) {
  const [links, setLinks] = useState<WebuiLink[]>([])
  const [root, setRoot] = useState('')
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [pendingUnlink, setPendingUnlink] = useState<WebuiLink | null>(null)
  const [unlinking, setUnlinking] = useState(false)
  const focusedLinkId = new URLSearchParams(window.location.search).get('link')

  async function loadLinks () {
    setLoading(true)
    try {
      const payload = await loadJson<{ root: string; links: WebuiLink[] }>('/api/links/webui')
      setRoot(payload.root)
      setLinks(payload.links)
      setMessage(null)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadLinks().catch(() => undefined)
  }, [])

  useEffect(() => {
    if (loading || !focusedLinkId) return
    const target = document.getElementById(`webui-link-${focusedLinkId}`)
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [focusedLinkId, loading, links])

  async function removeLink (link: WebuiLink) {
    setUnlinking(true)
    try {
      await loadJson('/api/links/webui', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: link.id }),
      })
      await loadLinks()
      setPendingUnlink(null)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setUnlinking(false)
    }
  }

  const planned = platforms.filter((platform) => !platform.implemented)
  return (
    <div className='grid gap-4'>
      <Card>
        <CardHeader>
          <div className='flex flex-wrap items-start justify-between gap-3'>
            <div>
              <CardTitle className='flex items-center gap-2'><Link2 className='h-4 w-4' />应用绑定状态</CardTitle>
              <CardDescription className='mt-1 break-all'>WebUI 目录：{root || 'prelude/webui'}</CardDescription>
            </div>
            <Button type='button' variant='outline' size='sm' onClick={() => loadLinks().catch(() => undefined)} disabled={loading}>
              <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />刷新
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {message ? <div className='mb-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive'>{message}</div> : null}
          {links.length === 0 && !loading
            ? <div className='rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground'>当前没有 WebUI 绑定。请从模型管理中的“绑定”入口创建。</div>
            : (
              <div className='overflow-x-auto'>
                <Table>
                  <TableHeader><TableRow><TableHead>来源模型</TableHead><TableHead>WebUI 目标</TableHead><TableHead>方式</TableHead><TableHead>状态</TableHead><TableHead className='text-right'>操作</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {links.map((link) => (
                      <TableRow
                        key={link.id}
                        id={`webui-link-${link.id}`}
                        data-testid={`webui-link-${link.id}`}
                        className={link.id === focusedLinkId ? 'bg-primary/10 outline outline-1 outline-primary/30 hover:bg-primary/10' : undefined}
                      >
                        <TableCell><div className='font-medium'>{link.modelId} <span className='text-muted-foreground'>@ {link.versionId}</span></div><div className='max-w-80 break-all text-xs text-muted-foreground'>{link.filePath}</div></TableCell>
                        <TableCell><div className='font-mono text-xs'>{link.targetRelativePath}</div><div className='text-xs text-muted-foreground'>{webuiModelTypeOptions.find((option) => option.value === link.modelType)?.label}</div></TableCell>
                        <TableCell><Badge variant='outline'>{link.kind === 'relative-symlink' ? '相对软链接' : '硬链接'}</Badge></TableCell>
                        <TableCell><LinkStatusBadge status={link.status} /></TableCell>
                        <TableCell className='text-right'><Button type='button' variant='ghost' size='sm' disabled={readonly} onClick={() => setPendingUnlink(link)}><Trash2 className='h-4 w-4' />解绑</Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              )}
        </CardContent>
      </Card>
      {planned.length > 0
        ? <div className='flex flex-wrap gap-2 text-xs text-muted-foreground'>规划中：{planned.map((platform) => <Badge key={platform.id} variant='outline'>{platform.id}</Badge>)}</div>
        : null}
      {pendingUnlink
        ? (
          <ConfirmDialog
            title='解除应用绑定？'
            description={(
              <>
                <p>只会删除这个应用绑定，不会删除原始模型文件。</p>
                <p className='mt-2 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs'>{pendingUnlink.targetRelativePath}</p>
              </>
            )}
            confirmLabel='确认解绑'
            busy={unlinking}
            onCancel={() => setPendingUnlink(null)}
            onConfirm={() => removeLink(pendingUnlink).catch(() => undefined)}
          />
          )
        : null}
    </div>
  )
}
