import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import db from './db.mjs'

const validName = name => typeof name === 'string' && /^[\p{L}\p{N}_-]{1,16}$/u.test(name)
const validIds = ids => Array.isArray(ids) && ids.length >= 1 && ids.length <= 6 &&
  ids.every(id => Number.isSafeInteger(id) && id > 0)
const usage = '用法：#保存配队 名称 10101 10201（1～6 位不同罪人，同名覆盖）'

function storage(event, dir) {
  const uid = String(event.user_id ?? '').trim()
  if (!uid) throw new Error('missing sender')
  const bot = String(event.self_id ?? event.bot_id ?? event.bot?.uin ?? 'default')
  const hash = createHash('sha256').update(JSON.stringify([bot, uid])).digest('hex')
  const file = path.join(dir, hash + '.json')
  let rows = []
  try {
    rows = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (!Array.isArray(rows) || rows.length > 20 || rows.some(row => !validName(row?.name) || !validIds(row.ids))) {
    throw new Error('invalid formation data')
  }
  function persist() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const temp = file + '.' + randomUUID() + '.tmp'
    try {
      fs.writeFileSync(temp, JSON.stringify(rows), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, file)
    } finally {
      fs.rmSync(temp, { force: true })
    }
  }
  return { rows, persist }
}

// Keep the read-modify-write operation synchronous. Only store IDs so updates take effect on the next lookup.
export function formation(event, command, input, dir = path.resolve('data/limbus-plugin/formations')) {
  const [name, ...args] = input.trim().split(/\s+/)
  if (command !== '我的配队' && !validName(name)) return '队名限 1～16 个字母、汉字、数字、下划线或短横线。例：#保存配队 破裂 10101 10201'
  const { rows, persist } = storage(event, dir)
  if (command === '我的配队') {
    if (!rows.length) return '还没有配队。' + usage
    return ['【我的配队】', ...rows.map(r => r.name + ' · ' + r.ids.join(' ')), '查看：#查看配队 队名'].join('\n')
  }
  if (command !== '保存配队' && args.length) return '用法：#' + command + ' 队名'
  const index = rows.findIndex(row => row.name === name)
  if (command !== '保存配队' && index < 0) return '未找到该队伍，请用 #我的配队 查看。'
  if (command === '删除配队') {
    rows.splice(index, 1)
    persist()
    return '已删除配队：' + name
  }
  if (!db.load()) return '图鉴数据未就绪'
  const ids = command === '保存配队'
    ? args.join(' ').split(/[、，,\s]+/).map(s => /^\d+$/.test(s) ? Number(s) : NaN)
    : rows[index].ids
  if (!validIds(ids)) return usage
  const personalities = ids.map(id => db.getPersonality(id))
  if (personalities.some(p => !p)) return '未找到指定人格，请检查 ID 或重新保存配队。'
  const chars = new Set(personalities.map(p => p.charId))
  if (chars.size !== ids.length) return '同一罪人只能选一个人格。'
  if (command === '保存配队') {
    if (index === -1 && rows.length >= 20) return '最多保存 20 组，请先用 #删除配队 队名 释放位置。'
    rows[index === -1 ? rows.length : index] = { name, ids }
    persist()
    return (index === -1 ? '已保存' : '已更新') + '配队：' + name + ' · ' + ids.join(' ') + '\n查看：#查看配队 ' + name
  }
  const egos = db.egos.filter(e => chars.has(e.charId) && /^2(?:0[1-9]|1[0-2])01$/.test(String(e.id)))
  return { name, ids, personalities, egos }
}
