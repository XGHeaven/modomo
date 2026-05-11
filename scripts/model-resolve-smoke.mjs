#!/usr/bin/env node
/**
 * 对 HF / Civitai 公开 API 拉取数据，按 spec/model-resolve-design.md 的简化规则做解析自检。
 * 运行：node scripts/model-resolve-smoke.mjs
 * 需网络；失败时 exit 1。
 */

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg)
}

async function fetchJson (url) {
  const r = await fetch(url, { redirect: 'follow' })
  assert(r.ok, `${url} -> ${r.status}`)
  return r.json()
}

/** Civitai API type -> 归一化 modelType */
function civitaiTypeToModelType (t) {
  const map = {
    Checkpoint: 'checkpoint',
    LORA: 'lora',
    Controlnet: 'controlnet',
    TextualInversion: 'embedding',
    Hypernetwork: 'embedding',
    AestheticGradient: 'embedding',
    Poses: 'embedding',
  }
  return map[t] ?? 'unknown'
}

/** Civitai model-versions 响应 -> 默认下载计划（primary Model 文件） */
function planCivitaiDefault (version) {
  const modelType = civitaiTypeToModelType(version.model?.type)
  const primaries = (version.files ?? []).filter((f) => f.primary === true)
  assert(primaries.length >= 1, `Civitai v${version.id}: 至少应有一个 primary 文件`)
  const entries = primaries.map((f) => ({
    id: String(f.id),
    name: f.name,
    sizeBytes: Math.round(f.sizeKB * 1024),
    downloadUrl: f.downloadUrl,
  }))
  const totalBytes = entries.reduce((s, e) => s + e.sizeBytes, 0)
  return { modelType, shardCount: entries.length === 1 ? 1 : entries.length, totalBytes, entries }
}

const SHARD_RE = /(^|\/)model-(\d+)-of-(\d+)\.safetensors$/i

function listHfShardsSafetensors (files) {
  const shards = files.filter((f) => f.type === 'file' && SHARD_RE.test(f.path))
  if (shards.length === 0) return { shardCount: 0, shards: [], totalParts: 0 }
  let totalParts = 0
  for (const f of shards) {
    const m = f.path.match(/-of-(\d+)\.safetensors$/i)
    if (m) totalParts = Math.max(totalParts, parseInt(m[1], 10))
  }
  assert(totalParts > 0 && shards.length === totalParts, `分片数量不一致: 期望 ${totalParts} 个 shard，实际 ${shards.length}`)
  return { shardCount: totalParts, shards, totalParts }
}

function planHfShardedSafetensors (files) {
  const { shardCount, shards } = listHfShardsSafetensors(files)
  if (shardCount === 0) return null
  const index = files.find((f) => f.path === 'model.safetensors.index.json' && f.type === 'file')
  assert(index, '存在 safetensors 分片时应有 model.safetensors.index.json')
  const entries = [
    { path: index.path, sizeBytes: index.size ?? 0 },
    ...shards.map((f) => ({ path: f.path, sizeBytes: f.lfs?.size ?? f.size ?? 0 })),
  ]
  const totalBytes = entries.reduce((s, e) => s + (e.sizeBytes || 0), 0)
  return { shardCount, entries, totalBytes }
}

function classifyHfRepo (repoId, files) {
  const paths = new Set(files.map((f) => f.path))
  if (paths.has('adapter_config.json')) return 'lora'
  if (repoId.toLowerCase().includes('lora')) return 'lora'
  const names = [...paths].join('\n').toLowerCase()
  if (names.includes('lora') || names.includes('pytorch_lora_weights')) return 'lora'
  if (listHfShardsSafetensors(files).shardCount > 0) return 'llm-or-transformer-sharded'
  if (paths.has('unet/config.json') || [...paths].some((p) => p.startsWith('unet/'))) return 'diffusion-repo'
  return 'unknown'
}

async function main () {
  console.log('--- Civitai: DreamShaper Checkpoint (version 128713) ---')
  const civCkpt = await fetchJson('https://civitai.com/api/v1/model-versions/128713')
  assert(civCkpt.model?.type === 'Checkpoint', 'DreamShaper 应为 Checkpoint')
  const p1 = planCivitaiDefault(civCkpt)
  assert(p1.modelType === 'checkpoint', '归一化类型应为 checkpoint')
  assert(p1.entries.length === 1, '默认应只选 primary')
  assert(p1.entries[0].name.endsWith('.safetensors'), '主文件应为 safetensors')
  assert(p1.totalBytes > 1e9, '总大小应约 2GB 量级')
  console.log('OK', { modelType: p1.modelType, files: p1.entries.length, totalGiB: (p1.totalBytes / 2 ** 30).toFixed(2) })

  console.log('\n--- Civitai: LORA (Detail Tweaker XL, version 135867) ---')
  const civLora = await fetchJson('https://civitai.com/api/v1/model-versions/135867')
  assert(civLora.model?.type === 'LORA', '应为 LORA')
  const p2 = planCivitaiDefault(civLora)
  assert(p2.modelType === 'lora', '归一化类型应为 lora')
  assert(p2.entries.length === 1 && p2.shardCount === 1, 'LoRA 单文件')
  console.log('OK', { modelType: p2.modelType, name: p2.entries[0].name, totalMiB: (p2.totalBytes / 2 ** 20).toFixed(1) })

  console.log('\n--- HF: tiiuae/falcon-7b（safetensors 分片 + index）---')
  const falconFiles = await fetchJson(
    'https://huggingface.co/api/models/tiiuae/falcon-7b/tree/main?recursive=true'
  )
  assert(Array.isArray(falconFiles), 'HF tree 应为数组')
  const fp = planHfShardedSafetensors(falconFiles)
  assert(fp, '应解析到分片计划')
  assert(fp.shardCount === 2, 'falcon-7b 应为 2 分片')
  assert(fp.entries.length === 3, 'index + 2 shards = 3 个文件')
  assert(fp.totalBytes > 12e9, '两_shard safetensors 总大小应 >12GB')
  console.log('OK', { shardCount: fp.shardCount, plannedFiles: fp.entries.map((e) => e.path) })

  console.log('\n--- HF: latent-consistency/lcm-lora-sdxl（LoRA 单权重）---')
  const lcmFiles = await fetchJson(
    'https://huggingface.co/api/models/latent-consistency/lcm-lora-sdxl/tree/main?recursive=true'
  )
  const cls = classifyHfRepo('latent-consistency/lcm-lora-sdxl', lcmFiles)
  assert(cls === 'lora', `应归类为 lora，实际 ${cls}`)
  const weight = lcmFiles.find((f) => f.path === 'pytorch_lora_weights.safetensors')
  assert(weight, '应有 pytorch_lora_weights.safetensors')
  console.log('OK', { classify: cls, weight: weight.path, sizeBytes: weight.lfs?.size ?? weight.size })

  console.log('\n--- HF: stable-diffusion-v1-5（整库，含 pruned 单文件权重）---')
  const sdFiles = await fetchJson(
    'https://huggingface.co/api/models/stable-diffusion-v1-5/stable-diffusion-v1-5/tree/main?recursive=true'
  )
  const pruned = sdFiles.find((f) => f.path === 'v1-5-pruned-emaonly.safetensors')
  assert(pruned, '应存在 v1-5-pruned-emaonly.safetensors')
  const clsSd = classifyHfRepo('stable-diffusion-v1-5/stable-diffusion-v1-5', sdFiles)
  assert(clsSd === 'diffusion-repo', `SD1.5 应为 diffusion-repo，实际 ${clsSd}`)
  console.log('OK', { classify: clsSd, pruned: pruned.path, sizeBytes: pruned.lfs?.size ?? pruned.size })

  console.log('\n全部冒烟用例通过。')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
