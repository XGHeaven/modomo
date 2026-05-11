import type { ModelInfoFile, ModelInfoResult, ModelInfoVersion } from '@modomo/core'

const DESC_MAX = 480
const TOP_LARGEST_WEIGHTS = 8
const OTHER_FILES_SAMPLE = 8

const WEIGHT_EXT_RE =
  /\.(safetensors|bin|pt|pth|ckpt|gguf|onnx|msgpack|pkl|pb|tflite|h5|npz)(\.gz)?$/i

const SHARD_NAME_RE = /^(.+?)(\d{1,6})-of-(\d{1,6})(\.[^.]+)$/i

function hubTitle (hub: ModelInfoResult['hub']): string {
  return hub === 'hf' ? 'Hugging Face' : 'Civitai'
}

function formatBytes (n: number | undefined): string {
  if (n === undefined || Number.isNaN(n)) {
    return '—'
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i += 1
  }
  const digits = i === 0 ? 0 : v >= 100 ? 0 : v >= 10 ? 1 : 2
  return `${v.toFixed(digits)} ${units[i]}`
}

function summarizeDescription (text: string | null | undefined): string | undefined {
  if (text == null) {
    return undefined
  }
  const t = text.replace(/\r\n/g, '\n').trim()
  if (!t) {
    return undefined
  }
  if (t.length <= DESC_MAX) {
    return t
  }
  return `${t.slice(0, DESC_MAX - 1)}…`
}

function pushKV (lines: string[], label: string, value: string | number | undefined | null): void {
  if (value === undefined || value === null || value === '') {
    return
  }
  lines.push(`  ${label.padEnd(14)} ${String(value)}`)
}

function sumKnownBytes (files: readonly ModelInfoFile[]): number | undefined {
  let t = 0
  let any = false
  for (const f of files) {
    if (typeof f.sizeBytes === 'number') {
      t += f.sizeBytes
      any = true
    }
  }
  return any ? t : undefined
}

function isLikelyWeightFile (f: ModelInfoFile): boolean {
  const base = f.name || f.path.split('/').pop() || ''
  if (/\.index\.json$/i.test(base)) {
    return false
  }
  if (WEIGHT_EXT_RE.test(base)) {
    return true
  }
  if (/\d+-of-\d+/i.test(base) && /\.(safetensors|bin|pt|pth|ckpt|gguf)/i.test(base)) {
    return true
  }
  return false
}

type ShardGroup = {
  key: string
  prefix: string
  suffix: string
  totalParts: number
  partToFile: Map<number, ModelInfoFile>
}

function shardKeyFromMatch (prefix: string, suffix: string, total: number): string {
  return `${prefix}\0${suffix}\0${total}`
}

function tryParseShard (basename: string): { prefix: string; index: number; total: number; suffix: string } | null {
  const m = basename.match(SHARD_NAME_RE)
  if (!m?.[1] || m[2] === undefined || m[3] === undefined) {
    return null
  }
  const prefix = m[1]
  const index = parseInt(m[2], 10)
  const total = parseInt(m[3], 10)
  const suffix = m[4] ?? ''
  if (!Number.isFinite(index) || !Number.isFinite(total) || total < 1 || index < 1 || index > total) {
    return null
  }
  return { prefix, index, total, suffix }
}

function analyzeShardGroups (weightFiles: ModelInfoFile[]): ShardGroup[] {
  const byKey = new Map<string, ShardGroup>()
  for (const f of weightFiles) {
    const base = f.name || f.path.split('/').pop() || ''
    const parsed = tryParseShard(base)
    if (!parsed) {
      continue
    }
    const key = shardKeyFromMatch(parsed.prefix, parsed.suffix, parsed.total)
    let g = byKey.get(key)
    if (!g) {
      g = {
        key,
        prefix: parsed.prefix,
        suffix: parsed.suffix,
        totalParts: parsed.total,
        partToFile: new Map(),
      }
      byKey.set(key, g)
    }
    g.partToFile.set(parsed.index, f)
  }
  return [...byKey.values()].sort((a, b) => {
    const sa = sumKnownBytes([...a.partToFile.values()]) ?? 0
    const sb = sumKnownBytes([...b.partToFile.values()]) ?? 0
    return sb - sa
  })
}

function padIndex (n: number, width: number): string {
  return String(n).padStart(width, '0')
}

function formatShardLines (groups: ShardGroup[]): string[] {
  if (groups.length === 0) {
    return []
  }
  const lines: string[] = []
  for (const g of groups) {
    const indices = [...g.partToFile.keys()].sort((a, b) => a - b)
    const sample = g.partToFile.values().next().value
    const base = sample?.name ?? ''
    const m = base.match(SHARD_NAME_RE)
    const w = m
      ? Math.max(m[2]!.length, m[3]!.length, 1)
      : Math.max(...indices.map((i) => String(i).length), String(g.totalParts).length, 1)
    const pattern = `${g.prefix}<n>-of-${padIndex(g.totalParts, w)}${g.suffix}  (n is ${w}-digit index)`
    const present = indices.length
    const minI = indices[0]!
    const maxI = indices[indices.length - 1]!
    const range =
      minI === maxI
        ? padIndex(minI, w)
        : `${padIndex(minI, w)}–${padIndex(maxI, w)}`
    const consecutive =
      indices.length === g.totalParts &&
      indices[0] === 1 &&
      indices[indices.length - 1] === g.totalParts &&
      indices.every((ix, j) => ix === j + 1)
    const status = consecutive ? 'complete set' : `${present}/${g.totalParts} parts on disk`
    lines.push(`${present} shard file(s) · ${pattern} · parts ${range} · ${status}`)
  }
  return lines
}

function sortWeightFilesForDisplay (files: ModelInfoFile[]): ModelInfoFile[] {
  return [...files].sort((a, b) => {
    if (a.primary && !b.primary) {
      return -1
    }
    if (!a.primary && b.primary) {
      return 1
    }
    return (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1)
  })
}

function formatFileLine (f: ModelInfoFile, rank: number): string {
  const size = formatBytes(f.sizeBytes)
  const flags = [f.primary ? 'primary' : '', f.type, f.format].filter(Boolean).join(' · ')
  const suffix = flags ? `  (${flags})` : ''
  return `    ${String(rank).padStart(2)}.  ${size.padEnd(10)}  ${f.name}${suffix}`
}

function formatVersionCore (
  v: ModelInfoVersion,
  versionIndex: number,
  multi: boolean,
  omitTreeCounts: boolean
): string[] {
  const out: string[] = []
  const head = multi ? `Version ${versionIndex + 1}: ${v.name}  (id ${v.id})` : `Version: ${v.name}  (id ${v.id})`
  out.push(`  ${head}`)

  const files = v.files
  const repoKnown = v.totalBytes ?? sumKnownBytes(files)
  const weights = files.filter(isLikelyWeightFile)
  const others = files.filter((f) => !isLikelyWeightFile(f))
  const weightBytes = sumKnownBytes(weights)
  const otherBytes = sumKnownBytes(others)

  if (!omitTreeCounts) {
    pushKV(out, 'Tree files', files.length)
    pushKV(out, 'Tree (known)', formatBytes(repoKnown))
  }
  pushKV(out, 'Weights (known)', weightBytes !== undefined ? `${formatBytes(weightBytes)}  (${weights.length} files)` : `—  (${weights.length} files)`)

  const shardGroups = analyzeShardGroups(weights)
  const shardLines = formatShardLines(shardGroups)
  if (shardLines.length > 0) {
    out.push(`  ${'Shards'.padEnd(14)} ${shardLines[0]}`)
    for (let s = 1; s < shardLines.length; s += 1) {
      out.push(`  ${''.padEnd(14)} ${shardLines[s]}`)
    }
  } else if (weights.some((w) => /\d+-of-\d+/i.test(w.name))) {
    out.push(`  ${'Shards'.padEnd(14)} (pattern not recognized; see file list)`)
  }

  const displayWeights = sortWeightFilesForDisplay(weights)
  const top = displayWeights.slice(0, TOP_LARGEST_WEIGHTS)
  if (top.length > 0) {
    out.push(`  ${'Main / largest'.padEnd(14)} (weight-like, up to ${TOP_LARGEST_WEIGHTS})`)
    top.forEach((f, i) => {
      out.push(formatFileLine(f, i + 1))
    })
    if (weights.length > top.length) {
      out.push(`    … ${weights.length - top.length} more weight-like files (see --json)`)
    }
  }

  if (others.length > 0) {
    const oSum = otherBytes !== undefined ? formatBytes(otherBytes) : '—'
    out.push(`  ${'Other files'.padEnd(14)} ${others.length} files · known total ${oSum}`)
    const sample = [...others].sort((a, b) => (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1)).slice(0, OTHER_FILES_SAMPLE)
    for (const f of sample) {
      out.push(`      · ${formatBytes(f.sizeBytes).padEnd(10)}  ${f.name}`)
    }
    if (others.length > sample.length) {
      out.push(`      … ${others.length - sample.length} more`)
    }
  }

  pushKV(out, 'Base model', v.baseModel)
  pushKV(out, 'Created', v.createdAt)
  pushKV(out, 'Updated', v.updatedAt)
  return out
}

/** Human-readable multi-line summary for terminal output. */
export function formatModelInfoHuman (info: ModelInfoResult): string {
  const lines: string[] = []
  lines.push(`Model  ${info.name}`)
  lines.push(`${'─'.repeat(Math.min(78, 14 + info.name.length))}`)

  lines.push('')
  lines.push('Core (weights & tree)')
  const allFiles = info.versions.flatMap((v) => v.files)
  pushKV(lines, 'All files', allFiles.length)
  pushKV(lines, 'Repo (known)', formatBytes(info.totalBytes ?? sumKnownBytes(allFiles)))

  const multi = info.versions.length > 1
  const omitTree = info.versions.length === 1
  info.versions.forEach((v, i) => {
    lines.push('')
    lines.push(...formatVersionCore(v, i, multi, omitTree))
  })

  lines.push('')
  lines.push('Metadata')
  pushKV(lines, 'Hub', hubTitle(info.hub))
  pushKV(lines, 'ID', info.id)
  pushKV(lines, 'URL', info.url)
  pushKV(lines, 'Input', info.source)
  pushKV(lines, 'Downloads', info.downloads)
  pushKV(lines, 'Likes', info.likes)
  pushKV(lines, 'Updated', info.updatedAt)
  if (info.tags?.length) {
    pushKV(lines, 'Tags', info.tags.join(', '))
  }

  const desc = summarizeDescription(info.description)
  if (desc) {
    lines.push('  Description')
    for (const para of desc.split(/\n{2,}/)) {
      const chunk = para.trim()
      if (chunk) {
        lines.push(`    ${chunk.replace(/\n/g, '\n    ')}`)
      }
    }
  }

  lines.push('')
  lines.push('Tip: use --json for machine-readable output with every field.')
  return lines.join('\n')
}
