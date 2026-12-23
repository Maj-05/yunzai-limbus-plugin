import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import db from './db.mjs'

/** 明确标点允许两边带空格；没有标点时只接受两个词，不能默默丢弃余下内容。 */
export function comparisonTargets(raw) {
  const text = raw.trim()
  const separator = [/[、,，]/, /\s+[与和]\s+/, /\s+/, /[与和]/].find(re => re.test(text))
  if (!separator) return []
  const pair = text.split(separator).map(x => x.trim())
  return pair.length === 2 && pair.every(Boolean) ? pair : []
}

/** 对比和收藏都要求唯一目标，避免模糊命中时误选第一项。 */
export function resolvePersonality(name) {
  const key = name.replace(/\s+/g, '')
  const hits = db.searchPersonality(key, 8).map(id => db.getPersonality(id)).filter(Boolean)
  const exact = hits.filter(p => String(p.id) === key || p.name.replace(/\s+/g, '') === key)
  if (exact.length === 1) return { person: exact[0] }
  if (!hits.length) return { error: `未找到「${name}」` }
  if (hits.length === 1) return { person: hits[0] }
  return { error: `「${name}」匹配多个人格，请用 ID 重新指定：\n` + hits.map(p => `${p.id} · ${p.name}`).join('\n') }
}

/** 收藏跨群共享，但按 Bot 与用户隔离。使用宿主数据目录，避免插件更新时被覆盖。 */
export function favorites(event, action = 'list', id, dir = path.resolve('data/limbus-plugin/favorites')) {
  const user = String(event.user_id ?? '').trim()
  if (!user) throw new Error('missing user ID')
  const bot = String(event.self_id ?? event.bot_id ?? event.bot?.uin ?? 'default')
  const key = createHash('sha256').update(JSON.stringify([bot, user])).digest('hex')
  const file = path.join(dir, key + '.json')
  let ids = []
  try {
    ids = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw new Error('invalid favorites')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (action === 'list') return ids
  if (!['add', 'remove'].includes(action) || !Number.isSafeInteger(id)) throw new Error('invalid action or ID')
  if (ids.includes(id) === (action === 'add')) return false
  if (action === 'add') ids.unshift(id)
  else ids = ids.filter(x => x !== id)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(ids), { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
  return true
}
