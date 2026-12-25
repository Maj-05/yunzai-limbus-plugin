import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { LimbusService, formatResult } from './service.mjs'

// One request at a time over private pipes; no socket or bot identifiers.
// Return only the display text and the cursor needed by the AstrBot bridge.
const service = new LimbusService()
function favorites(ids, requested = 1) {
  if (!Array.isArray(ids) || ids.length > 500 || !ids.every(Number.isSafeInteger) ||
      !Number.isSafeInteger(requested) || requested < 1) throw new Error('收藏参数无效')
  service.ready()
  const pages = Math.max(1, Math.ceil(ids.length / 8))
  const page = Math.min(requested, pages)
  const items = ids.slice((page - 1) * 8, page * 8).map(id => {
    const p = service.db.getPersonality(id)
    return { id, name: p?.name || '已不在图鉴，可按 ID 取消收藏', available: !!p }
  })
  return { type: 'list', kind: 'personality', query: '', page, pages, items, total: ids.length }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of lines) {
  let reply
  try {
    if (Buffer.byteLength(line) > 8192) throw new Error('请求过大')
    const request = JSON.parse(line)
    const saved = Object.hasOwn(request, 'favorites')
    let result
    if (saved) result = favorites(request.favorites, request.page)
    else if (Object.hasOwn(request, 'favoriteDetail')) {
      result = { type: 'detail', kind: 'personality', record: service.detail('personality', request.favoriteDetail) }
    } else if (Object.hasOwn(request, 'command')) result = service.command(request.command)
    else result = service.query(request)
    reply = { ok: true, text: formatResult(result).slice(0, 16000) }
    if (result.type === 'list') {
      const { kind, query, page, pages, items } = result
      reply.cursor = { kind, query, page, pages, ids: items.map(item => item.id) }
      if (saved) {
        reply.cursor.favorites = true
        if (items.length === 1 && items[0].available) reply.name = items[0].name
        reply.text = result.total
          ? [`【人格收藏】共 ${result.total} 条 · 第 ${page}/${pages} 页`,
              ...items.map((p, i) => `${i + 1}. ${p.name}（ID ${p.id}）`)].join('\n')
          : '暂无收藏，发送 /limbus 人格收藏 10101 添加。'
      }
    }
  } catch (error) {
    reply = { ok: false, error: error.message }
  }
  if (!process.stdout.write(JSON.stringify(reply) + '\n')) await once(process.stdout, 'drain')
}
