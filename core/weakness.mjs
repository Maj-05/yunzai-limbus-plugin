import { atkName, sinName } from '../lib/constants.mjs'

const physical = ['SLASH', 'PENETRATE', 'HIT']

export function resistanceLine(record) {
  return (record.resist || []).filter(r =>
    Number.isFinite(r.value) && (physical.includes(r.type) || (r.sin && !['WHITE', 'BLACK'].includes(r.sin)))
  ).map(r => (r.sin ? sinName(r.sin) : atkName(r.type)) + ' ×' + r.value).join(' · ')
}

export function weakness(input, db) {
  const pageArg = input.match(/\s+第(\d+)页$/)
  const q = pageArg ? input.slice(0, pageArg.index).trim() : input.trim()
  if (!q) return '用法：弱点 8001 或 弱点 黑檀女王的苹果；按攻击类型查：弱点 打击 第2页'
  const type = physical.find(t => atkName(t) === q || (q === '穿刺' && t === 'PENETRATE'))
  const value = e => e.resist?.find(r => r.type === type)?.value
  let rows
  if (type) {
    rows = db.enemies.filter(e => value(e) > 1).sort((a,b) => value(b) - value(a) || a.id - b.id)
  } else if (/^\d+$/.test(q)) {
    rows = [db.getEnemy(q)].filter(Boolean)
  } else {
    const key = q.replace(/\s/g, '')
    rows = db.enemies.filter(e => e.name?.replace(/\s/g, '') === key)
    if (!rows.length) rows = db.searchEnemy(q, db.enemies.length).map(id => db.getEnemy(id)).filter(Boolean)
  }
  if (!rows.length) return '没有匹配的敌人或部位，请检查名称或 ID。'
  if (type || rows.length > 1) {
    const pages = Math.ceil(rows.length / 8)
    const page = Math.max(1, Math.min(pages, Number(pageArg?.[1] || 1)))
    const items = rows.slice((page-1)*8, page*8).map(e =>
      e.id + ' · ' + e.name + (e.type === 'part' ? '（部位）' : '') + (type ? ' ×' + value(e) : ''))
    return ['【' + q + '】共 ' + rows.length + ' 条 · 第 ' + page + '/' + pages + ' 页', ...items,
      '输入“弱点 ID”看详情' + (page < pages ? '；翻页：弱点 ' + q + ' 第' + (page+1) + '页' : '')].join('\n')
  }
  const e = rows[0]
  const title = '【' + e.name + '】ID ' + e.id + (e.type === 'part' ? ' · 部位' : '')
  const stats = resistanceLine(e)
  if (!stats) return title + '\n未收录物理抗性，不能推断弱点。可尝试查询部位 ID。'
  const weak = e.resist.filter(r => physical.includes(r.type) && r.value > 1).sort((a,b) => b.value-a.value)
  const lines = [title, stats]
  if (!weak.length) return [...lines, '已知物理抗性中没有大于 1 的倍率。'].join('\n')
  const best = weak.filter(r => r.value === weak[0].value).map(r => r.type)
  lines.push('优先使用：' + best.map(atkName).join(' / ') + ' ×' + weak[0].value)
  const picks = db.personalities.map(p => {
    const tiers = new Set(p.skills.filter(s => s.slot > 0 && best.includes(s.atkType)).map(s => s.tier))
    return { p, count: tiers.size }
  }).filter(x => x.count).sort((a,b) => b.count-a.count || a.p.id-b.p.id)
  const seen = new Set()
  for (const {p,count} of picks) {
    if (seen.has(p.charId)) continue
    seen.add(p.charId)
    if (seen.size === 1) lines.push('可选人格（按匹配技能阶数，非强度排名）')
    lines.push(p.id + ' ' + p.name + ' · ' + count + ' 阶匹配')
    if (seen.size === 3) break
  }
  return lines.join('\n')
}
