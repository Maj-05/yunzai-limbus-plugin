import { weakness } from './weakness.mjs'
import { atkName, sinName, translateStatus, SINNER_NAMES } from '../lib/constants.mjs'

const flows = ['烧伤', '流血', '破裂', '沉沦', '震颤', '呼吸', '充能']
const note = '按快照首枚硬币威力估算，不计条件效果。'
const compact = s => s.replace(/\s+/g, '').toLowerCase()
const names = records => records.map(r => r.name + ' ' + r.id).join('、')
const index = new WeakMap()

// DB.load publishes new arrays on refresh, so cached text never survives a reload.
function searchIndex(db) {
  if (index.has(db.personalities)) return index.get(db.personalities)
  function describe(t) {
    return translateStatus([t?.name, t?.desc].join(' '))
  }
  const rows = db.personalities.map(p => {
    const skills = (p.skills || []).map(s => describe(db.skillText(s.skillId)))
    const passives = (p.passives || []).map(s => describe(db.passiveText(s.id)))
    const attributes = (p.skills || []).map(s => [sinName(s.sin), atkName(s.atkType)].join(' '))
    const effects = [...skills, ...passives]
    return { p, effects, search: compact([p.name, ...attributes, ...effects].join('|')) }
  })
  index.set(db.personalities, rows)
  return rows
}

function bounds({ base, coin, coinPower }) {
  if (![base, coin, coinPower].every(Number.isFinite)) return null
  const total = base + coin * coinPower
  return [Math.max(0, Math.min(base, total)), Math.max(0, base, total)]
}

const stats = {
  速度: p => p.speedMax?.at(-1),
  血量: p => Math.round(p.hp?.base + 49 * p.hp?.inc),
  威力: p => Math.max(...(p.skills || []).map(s => bounds(s)?.[1] ?? -Infinity))
}
const labels = { 速度: '最高同步速度上限', 血量: 'Lv.50 血量估算', 威力: '攻击技能威力上限' }

function list(arg, db, ranking) {
  const pageArg = arg.match(/第(\d+)页$/)
  const query = pageArg ? arg.slice(0, pageArg.index).trim() : arg
  const terms = query ? query.split(/\s+/) : []
  const stat = ranking ? (terms.shift() || '速度').replace(/^技能威力$/, '威力') : null
  if (ranking && !Object.hasOwn(stats, stat)) return '用法：人格排行 速度/血量/威力，可附筛选条件及第2页'
  if (!ranking && !terms.length) return '用法：人格筛选 破裂 000（可加罪人、赛季3、斩击、第2页等条件）'
  let rows = searchIndex(db)
  for (const term of terms) {
    const stars = term.match(/^([123])灯$/)
    const rank = stars ? Number(stars[1]) : /^0{1,3}$/.test(term) ? term.length : null
    const season = term.match(/^(?:赛季|S)(\d+)$/i)
    const sinner = db.resolveSinner(term)
    rows = rows.filter(({ p, search }) => {
      if (rank) return p.rank === rank
      if (season) return p.season === Number(season[1])
      if (sinner) return p.charId === sinner
      if (term === '瓦夜') return p.season >= 9000
      return search.includes(term.toLowerCase())
    })
  }
  if (ranking) {
    rows = rows.map(({ p }) => ({ p, score: stats[stat](p) }))
      .filter(r => Number.isFinite(r.score)).sort((a, b) => b.score - a.score || a.p.id - b.p.id)
  }
  if (!rows.length) return '没有符合条件的人格'
  const pages = Math.ceil(rows.length / 10)
  const page = Math.min(pages, Math.max(1, Number(pageArg?.[1] || 1)))
  const start = (page - 1) * 10
  const lines = rows.slice(start, start + 10).map(({ p, score }, i) =>
    `${start + i + 1}. ${p.id} ${p.name} · ${p.rank}灯${ranking ? ' · ' + score : ''}`)
  const header = `【${ranking ? labels[stat] : '人格筛选'}】共${rows.length}条 · 第${page}/${pages}页`
  if (stat === '威力') lines.push(note)
  if (page < pages) lines.push(`指令末尾加“第${page + 1}页”继续`)
  return [header, ...lines].join('\n')
}

function resolve(q, db) {
  if (/^\d+$/.test(q)) return db.getPersonality(q) || '未找到人格 ' + q
  const matches = db.searchPersonality(q, 5).map(id => db.getPersonality(id)).filter(Boolean)
  if (!matches.length) return '未找到人格 ' + q
  if (matches.length === 1) return matches[0]
  const exact = matches.filter(p => compact(p.name) === compact(q))
  if (exact.length === 1 && !db.resolveSinner(q)) return exact[0]
  return '匹配多个人格，请指定 ID：' + names(matches)
}

function formula(s) {
  const range = bounds(s)
  if (!range) return '数值缺失'
  return `${s.base} + ${s.coin} × (${s.coinPower}) → ${range.join('～')}`
}

function calculate(arg, db) {
  const manual = arg.match(/^(-?\d{1,4})\s+(\d{1,2})\s+([+-]?\d{1,4})$/)
  if (manual && Number(manual[2]) > 0) {
    return '【理论威力范围】' + formula({ base: +manual[1], coin: +manual[2], coinPower: +manual[3] })
  }
  if (!arg || /^[-+\d\s]+$/.test(arg) && !/^\d+$/.test(arg)) {
    return '用法：技能计算 10101 或 技能计算 4 3 -1（基础威力 硬币数 硬币威力）'
  }
  const p = resolve(arg, db)
  if (typeof p === 'string') return p
  const lines = (p.skills || []).map(s => (db.skillText(s.skillId)?.name || '技能' + s.tier) + '：' + formula(s))
  return [p.name, ...lines, note].join('\n')
}

function compare(arg, db) {
  const parts = /[,，、]/.test(arg) ? arg.split(/[,，、]/) : arg.split(/\s+/)
  if (parts.length !== 2 || parts.some(s => !s.trim())) return '用法：人格对比 10101 10102，完整名称用逗号分开'
  const pair = parts.map(s => resolve(s.trim(), db))
  const error = pair.find(p => typeof p === 'string')
  if (error) return error
  const lines = Object.entries(stats).map(([key, fn]) => {
    const [a, b] = pair.map(fn)
    if (![a, b].every(Number.isFinite)) return labels[key] + '：数据缺失'
    return `${labels[key]}：${a} → ${b}（${b > a ? '+' : ''}${b - a}）`
  })
  return [pair.map(p => p.name).join(' → '), ...lines, note].join('\n')
}

// Count actual attack slots, not the number of distinct skills: variants can have zero slots.
export function resourceBalance(personalities, egos) {
  const rows = ['暴怒', '色欲', '怠惰', '暴食', '忧郁', '傲慢', '嫉妒']
    .map(name => ({ name, supply: 0, demand: 0 }))
  for (const p of personalities) {
    const skills = p.skills || []
    // Legacy supplement records store ordinal slots (1, 2, 3), not counts.
    const ordinal = skills.length >= 2 && skills.length <= 3 && skills.every((s, i) => s.slot === i + 1 && s.tier === s.slot)
    for (const s of skills) {
      const row = rows.find(r => r.name === sinName(s.sin))
      if (row && Number.isFinite(s.slot) && s.slot > 0) row.supply += ordinal ? 4 - s.tier : s.slot
    }
  }
  for (const e of egos) {
    for (const cost of e.cost || []) {
      const row = rows.find(r => r.name === sinName(cost.sin))
      if (row && Number.isFinite(cost.num)) row.demand += cost.num
    }
  }
  return rows
}

function initial(e) { return /^2(?:0[1-9]|1[0-2])01$/.test(String(e.id)) }

export function recommendTeam(flow, db) {
  const personalities = [], egos = []
  if (!flows.includes(flow) || !db.load()) return { personalities, egos }
  const rows = searchIndex(db).map(({ p, effects }) => ({
    p, score: effects.filter(t => t.includes(flow)).length
  })).filter(r => r.score).sort((a, b) => b.score - a.score || b.p.rank - a.p.rank || a.p.id - b.p.id)
  for (const { p } of rows) {
    if (personalities.some(other => other.charId === p.charId)) continue
    personalities.push(p)
    const options = db.egos.filter(e => e.charId === p.charId)
    const linked = options.find(e => [e.awakenSkillId, e.corrodeSkillId].some(id =>
      id && translateStatus(db.skillText(id)?.desc || '').includes(flow)))
    const ego = linked || options.find(initial)
    if (ego) egos.push(ego)
    if (personalities.length === 6) break
  }
  return { personalities, egos }
}

function team(command, arg, db) {
  let personalities, egos
  if (flows.includes(arg)) {
    const recommended = recommendTeam(arg, db)
    personalities = recommended.personalities
    egos = recommended.egos
    if (!personalities.length) return '未找到该流派人格'
  } else if (command === '罪孽资源' && /^\d/.test(arg)) {
    const parts = arg.split(/\s+e\.?g\.?o\s+/i)
    const ids = parts.map(part => part.split(/[，,、\s]+/))
    if (parts.length > 2 || ids.some(list => list.length > 12 || list.some(id => !/^\d+$/.test(id)))) {
      return '请提供至多12个人格及12个 E.G.O 的数字 ID'
    }
    personalities = ids[0].map(id => db.getPersonality(id))
    if (personalities.includes(undefined)) return '未找到指定人格，请检查 ID'
    const chars = new Set(personalities.map(p => p.charId))
    if (chars.size !== personalities.length) return '同一罪人只能选一个人格'
    egos = ids[1] ? ids[1].map(id => db.getEgo(id)) : db.egos.filter(e => chars.has(e.charId) && initial(e))
    if (egos.some(e => !e || !chars.has(e.charId))) return '请检查 E.G.O ID 及对应罪人是否在队中'
    if (new Set(egos).size !== egos.length) return '请勿重复输入 E.G.O ID'
  } else {
    return command + ' 后输入流派：' + flows.join('、') +
      (command === '罪孽资源' ? '\n或：罪孽资源 10101 10201 ego 20101（省略 ego 默认初始 E.G.O）' : '')
  }
  const lines = ['人格：' + names(personalities), 'E.G.O：' + (names(egos) || '无')]
  if (flows.includes(arg)) lines.unshift(`【${arg}队】按技能与被动关键词匹配，E.G.O 无匹配时选初始`)
  if (command === '镜牢推荐') {
    const gifts = db.egogifts.filter(g => translateStatus(g.desc || '').includes(arg))
      .sort((a, b) => b.rarity - a.rarity || a.id - b.id).slice(0, 5)
    lines.push('相关饰品（按品级）：' + (names(gifts) || '暂无'))
  }
  if (personalities.some(p => (p.skills || []).length < 3)) lines.push('部分人格技能不全，仅统计已知供给')
  lines.push('罪孽供给/需求（整副攻击牌各用一次，所列 E.G.O 各用一次）')
  for (const { name, supply, demand } of resourceBalance(personalities, egos)) {
    lines.push(`${name} ${supply}/${demand}${demand > supply ? ' 缺' + (demand - supply) : ''}`)
  }
  return lines.join('\n')
}

function draw(arg, db) {
  if (arg && !/^(?:1|10|十连|单抽)$/.test(arg)) return '用法：抽卡 1 或 抽卡 10'
  const count = arg === '1' || arg === '单抽' ? 1 : 10
  const lines = ['【模拟抽卡】仅供娱乐，非真实卡池']
  const pick = pool => pool[Math.floor(Math.random() * pool.length)]
  for (let i = 1; i <= count; i++) {
    const roll = Math.random() * 100
    let result
    if (roll < 13.7) {
      const p = pick(db.personalities.filter(p => p.rank === (roll < 1.7 ? 3 : 2)))
      if (p) result = p.rank + '灯 ' + p.name
    } else if (roll >= 93) {
      const grade = roll < 93.3 ? 'WAW' : roll < 94.3 ? 'HE' : roll < 97.3 ? 'TETH' : 'ZAYIN'
      const e = pick(db.egos.filter(e => e.grade === grade && !initial(e)))
      if (e) result = grade + ' ' + e.charName + '·' + e.name
    }
    lines.push(i + '. ' + (result || pick(Object.values(SINNER_NAMES)) + '人格碎片 ×' + (1 + Math.floor(Math.random() * 15))))
  }
  return lines.join('\n')
}


// Cache normalized localization text against DB arrays; a DB refresh replaces these arrays.
const catalogIndexes = new WeakMap()
function catalogIndex(db, ego) {
  const records = ego ? db.egos : db.egogifts
  if (catalogIndexes.has(records)) return catalogIndexes.get(records)
  const skill = id => {
    const t = id && db.skillText(id)
    return compact(translateStatus([t?.name, t?.desc].join(' ')))
  }
  const rows = records.map(item => {
    const name = compact(item.name || '')
    if (!ego) {
      const effect = compact(translateStatus([item.desc, ...(item.effects || []).map(e => e.text)].join(' ')))
      return { item, search: name + '|' + effect }
    }
    const awaken = skill(item.awakenSkillId)
    const corrode = skill(item.corrodeSkillId)
    const costs = (item.cost || []).filter(c => c.num > 0).map(c => [sinName(c.sin), c.num])
    return { item, awaken, corrode, costs, search: [name, awaken, corrode].join('|') }
  })
  catalogIndexes.set(records, rows)
  return rows
}

function catalogFilter(arg, db, ego) {
  const pageArg = arg.match(/第(\d+)页$/)
  const query = pageArg ? arg.slice(0, pageArg.index).trim() : arg
  const usage = ego
    ? '用法：EGO筛选 浮士德 HE 烧伤；可加 觉醒:充能 侵蚀:束缚 费用:嫉妒2 第2页'
    : '用法：饰品筛选 烧伤 3级 第2页（1–5级，可多关键词）'
  if (!query) return usage
  let rows = catalogIndex(db, ego)
  for (const part of query.split(/\s+/)) {
    const term = compact(part)
    const level = !ego && term.match(/^(?:级别(\d+)|(\d+)级)$/)
    const sinner = ego && db.resolveSinner(part)
    const field = ego && term.match(/^(觉醒|侵蚀|费用|消耗)[:：](.*)$/)
    if (level) {
      const n = Number(level[1] || level[2])
      if (!(n >= 1 && n <= 5)) return usage
      rows = rows.filter(({item}) => item.rarity + 1 === n)
    } else if (sinner) {
      rows = rows.filter(({item}) => item.charId === sinner)
    } else if (ego && /^(zayin|teth|he|waw|aleph)$/.test(term)) {
      rows = rows.filter(({item}) => item.grade === term.toUpperCase())
    } else if (field) {
      const [, key, value] = field
      if (!value) return usage
      if (key === '费用' || key === '消耗') {
        const cost = value.match(/^(暴怒|色欲|怠惰|暴食|忧郁|傲慢|嫉妒)(\d*)$/)
        if (!cost) return usage
        rows = rows.filter(({costs}) => costs.some(([name,n]) =>
          name === cost[1] && (!cost[2] || n === Number(cost[2]))))
      } else {
        rows = rows.filter(row => row[key === '觉醒' ? 'awaken' : 'corrode'].includes(value))
      }
    } else {
      rows = rows.filter(row => row.search.includes(term) || String(row.item.id) === term)
    }
  }
  const label = ego ? 'E.G.O' : '饰品'
  if (!rows.length) return '没有符合条件的' + label + '，请减少筛选条件。'
  const pages = Math.ceil(rows.length / 8)
  const page = Math.max(1, Math.min(pages, Number(pageArg?.[1] || 1)))
  const start = (page - 1) * 8
  const lines = rows.slice(start, start + 8).map(({item, costs}) => {
    if (!ego) return item.id + ' · ' + item.name + ' · ' + (item.rarity + 1) + '级'
    const cost = costs.map(([name,n]) => name + n).join(' ')
    return [item.id, item.charName, item.name, item.grade, cost].filter(Boolean).join(' · ')
  })
  if (page < pages) lines.push('指令末尾加“第' + (page + 1) + '页”继续')
  return ['【' + label + '筛选】共' + rows.length + '条 · 第' + page + '/' + pages + '页', ...lines,
    '详情：' + label + ' ' + rows[start].item.id].join('\n')
}

function compareCatalog(arg, db, ego) {
  const label = ego ? 'E.G.O' : '饰品'
  const parts = arg.split(/[,，、]/.test(arg) ? /[,，、]/ : /\s+/).map(compact)
  if (parts.length !== 2 || !parts.every(Boolean)) {
    return '用法：' + label + '对比 ' + (ego ? '20101 20201' : '9701 9702') + '，完整名称可用逗号分隔'
  }
  const records = ego ? db.egos : db.egogifts
  const pair = []
  for (const part of parts) {
    const hits = records.filter(item => /^\d+$/.test(part)
      ? String(item.id) === part : compact(item.name || '') === part)
    if (!hits.length) return '未找到' + label + '「' + part + '」，请使用准确 ID 或全名。'
    if (hits.length > 1) return '名称重复，请指定 ID：' + hits.slice(0, 8)
      .map(item => [item.id, item.charName, item.name].filter(Boolean).join(' ')).join('、')
    pair.push(hits[0])
  }
  if (pair[0].id === pair[1].id) return '两个目标相同，请选择不同的' + label
  const lines = ['【' + label + '对比】']
  if (ego) {
    const delta = new Map()
    for (const [i, item] of pair.entries()) {
      for (const cost of item.cost || []) {
        const name = sinName(cost.sin)
        delta.set(name, (delta.get(name) || 0) + cost.num * (i ? 1 : -1))
      }
    }
    const diff = [...delta].filter(([, n]) => n).map(([k, n]) => k + ' ' + (n > 0 ? '+' : '') + n)
    lines.push('费用变化（B − A）：' + (diff.join(' · ') || '无变化'))
  }
  for (const [i, item] of pair.entries()) {
    lines.push('', [i ? 'B' : 'A', item.id, item.charName, item.name, ego ? item.grade : (item.rarity + 1) + '级'].filter(Boolean).join(' · '))
    if (!ego) {
      const texts = new Set([item.desc, ...(item.effects || []).map(e => e.text)].filter(Boolean))
      lines.push([...texts].join('\n') || '效果未收录')
      continue
    }
    const costs = (item.cost || []).map(c => sinName(c.sin) + ' ×' + c.num)
    lines.push('消耗：' + (costs.join(' · ') || '无'))
    for (const [name, id] of [['觉醒', item.awakenSkillId], ['侵蚀', item.corrodeSkillId]]) {
      const skill = id && db.skillText(id)
      const text = [skill?.name, skill?.desc].filter(Boolean).join(' · ')
      lines.push(name + '：' + (text || (!id && name === '侵蚀' ? '无' : '未收录')))
    }
  }
  return translateStatus(lines.join('\n'))
}

export function extraCommand(input, db) {
  const match = input.trim().match(/^((?:饰品|e\.?g\.?o)(?:筛选|对比)|弱点|人格排行|人格筛选|技能计算|罪孽资源|镜牢推荐|配队|抽卡|人格对比)(.*)$/i)
  if (!match) return null
  if (input.length > 512) return '指令过长，请限制在512字内'
  if (!db.load()) return '图鉴数据加载失败'
  const [, command, tail] = match
  const arg = tail.trim()
  if (command !== '人格对比' && command.endsWith('对比')) return compareCatalog(arg, db, /^e/i.test(command))
  if (command === '饰品筛选' || /^e/i.test(command)) return catalogFilter(arg, db, command !== '饰品筛选')
  switch (command) {
    case '弱点': return weakness(arg, db)
    case '人格排行':
    case '人格筛选': return list(arg, db, command === '人格排行')
    case '技能计算': return calculate(arg, db)
    case '人格对比': return compare(arg, db)
    case '抽卡': return draw(arg, db)
    default: return team(command, arg, db)
  }
}
