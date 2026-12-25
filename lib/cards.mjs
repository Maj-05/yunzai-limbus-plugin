import db from './db.mjs'
import {
  SINS, sinName, sinColor, ATK_TYPES, atkName,
  RARITY, rarityName, rarityColor, SINNER_NAMES, pad,
  translateStatus, seasonLabel
} from './constants.mjs'

/**
 * 组装渲染数据。
 * personality 记录结构（build 脚本产出）：
 * {
 *   id, name, charName, charId, rank(1-5), season,
 *   hp:{base,inc}, def, speedMin:[..4], speedMax:[..4],
 *   resist: [{type:'SLASH',value:2}...],   // 攻击抗性
 *   skills: [{ skillId, tier(1-3), slot(3/2/1), sin, atkType, coinPower, coinCount, base }...],
 *   defense: { skillId, type },
 *   passives: [{ id, name, desc, on }...]
 * }
 */

/**
 * 组装渲染数据。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const _cardsDir = path.dirname(fileURLToPath(import.meta.url))
const ART_DIR = path.resolve(_cardsDir, '..', 'resources', 'art')

/**
 * 本地立绘：resources/art/{id}_{kind}.png 存在则返回相对引用（供 {{pluResPath}} 拼接），否则返回空
 */
export function artLocal (id, kind = 'normal') {
  for (const ext of kind === 'normal' ? ['png', 'webp'] : ['png']) {
    const fn = `${id}_${kind}.${ext}`
    const stat = fs.statSync(path.join(ART_DIR, fn), { throwIfNoEntry: false })
    if (stat?.isFile() && stat.size > 5000) return fn
  }
  return ''
}

/**
 * 灰机wiki图床（MediaWiki 规则）：
 *   原图: https://huiji-public.huijistatic.com/limbuscompany/uploads/{md5[0]}/{md5[0..2]}/{fn}
 * 立绘文件名 = 人格ID：{id}_normal.png（初始）/ {id}_gacksung.png（Ⅲ阶）
 * 注意：huiji-thumb 缩放服务对大部分文件返回 404，故直接热链原图。
 */
export function artUrl (id, kind = 'normal') {
  const fn = `${id}_${kind}.png`
  const md5 = crypto.createHash('md5').update(fn, 'utf8').digest('hex')
  const base = getArtBase()
  return `${base}/limbuscompany/uploads/${md5[0]}/${md5.slice(0, 2)}/${fn}`
}

/** 读取可配置的立绘图床前缀(config/system/update.json 的 artMirror)，默认灰机wiki图床。
 *  模块级缓存：artMirror 配置进程内不变，避免列表/画廊渲染时每个条目重复读盘+解析。 */
let _artBaseCache = null
function getArtBase () {
  if (_artBaseCache) return _artBaseCache
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(_cardsDir, '..', 'config', 'system', 'update.json'), 'utf8'))
    _artBaseCache = (cfg.artMirror ? cfg.artMirror.replace(/\/$/, '') : '') || 'https://huiji-public.huijistatic.com'
  } catch {
    _artBaseCache = 'https://huiji-public.huijistatic.com'
  }
  return _artBaseCache
}

/** 默认使用按罪人编号分目录的人格普通立绘，保留自定义图床。 */
export function normalPortraitUrl (id) {
  if (getArtBase() !== 'https://huiji-public.huijistatic.com') return artUrl(id, 'normal')
  const sinner = String(id).slice(1, 3)
  return `https://yeon-sim.github.io/images/personality/${sinner}/${id}_normal.webp`
}

/** 把技能描述按换行拆成行，标出硬币/时机特效行（便于渲染时高亮） */
function splitDescLines (text) {
  const s = String(text || '')
  if (!s) return []
  return s.split('\n').map(line => {
    const l = line.trim()
    if (!l) return null
    const isCoin = /^\[/.test(l) || /硬币/.test(l)
    return { text: l, coin: isCoin }
  }).filter(Boolean)
}

export function buildPersonalityCard(id) {
  const p = db.getPersonality(id)
  if (!p) return null
  const normalLocal = artLocal(p.id, 'normal')
  const gacksungLocal = artLocal(p.id, 'gacksung')
  const card = {
    id: p.id,
    name: p.name || `人格${p.id}`,
    charName: p.charName || SINNER_NAMES[p.charId] || `罪人${p.charId}`,
    charId: p.charId,
    rank: p.rank ?? 1,
    rankName: rarityName(p.rank ?? 1),
    rankColor: rarityColor(p.rank ?? 1),
    season: p.season ?? 0,
    seasonLabel: seasonLabel(p.season),
    hp: p.hp ? `${p.hp.base ?? '?'}` : '?',
    hpInc: p.hp?.inc ?? '?',
    // 等级预览：生命成长 = base + inc*(lv-1)，展示 L1/L40/L50 参考值
    hpLevels: (p.hp && p.hp.base != null && p.hp.inc != null)
      ? [1, 40, 50].map(lv => ({ lv, value: Math.round(p.hp.base + p.hp.inc * (lv - 1)) }))
      : [],

    speed: p.speedMin && p.speedMax
      ? `${Math.min(...p.speedMin)}~${Math.max(...p.speedMax)}`
      : '?',
    speedCeiling: p.speedMax?.length ? Math.max(...p.speedMax) : null,
    def: p.def ?? '?',
    // 立绘：优先本地缓存（resources/art），缺失才热链灰机wiki原图
    // 初始立绘 {id}_normal.png / Ⅲ阶 {id}_gacksung.png
    art: {
      normal: normalLocal || normalPortraitUrl(p.id),
      gacksung: gacksungLocal || artUrl(p.id, 'gacksung'),
      normalLocal: !!normalLocal,
      gacksungLocal: !!gacksungLocal
    },
    skills: [],
    defense: null,
    passives: []
  }
  // 技能
  for (const s of p.skills || []) {
    const text = db.skillText(s.skillId) || {}
    const desc = translateStatus((text.desc || '').trim())
    // 仅计算基础面板，不把条件加成当作必定触发；负硬币也按大小排序。
    const end = [s.base, s.coinPower, s.coin].every(Number.isFinite)
      ? s.base + s.coinPower * s.coin : null
    card.skills.push({
      slot: s.slot,
      tier: s.tier,
      tierLabel: ['一', '二', '三'][s.tier - 1] || s.tier,
      name: text.name || '技能文本暂未收录',
      desc,
      descLines: splitDescLines(desc),
      range: end == null ? '—' : `${Math.max(0, Math.min(s.base, end))}–${Math.max(0, s.base, end)}`,
      coins: '●'.repeat(Math.min(10, Math.max(0, Number(s.coin) || 0))),
      sin: s.sin,
      sinName: sinName(s.sin),
      sinColor: sinColor(s.sin),
      atkType: s.atkType,
      atkName: atkName(s.atkType),
      base: s.base ?? '?',
      coin: s.coin ?? '?',
      power: s.coinPower ?? '?'
    })
  }
  // 排序：1/2/3技能按编号（3最强排后），追撃(0)置后
  card.skills.sort((a, b) => Number(a.slot === 0) - Number(b.slot === 0) || a.tier - b.tier)
  // 守备技能
  if (p.defense) {
    const text = db.skillText(p.defense.skillId) || {}
    card.defense = {
      name: text.name || '守备',
      desc: translateStatus((text.desc || '').trim()),
      descLines: splitDescLines(translateStatus((text.desc || '').trim())),
      type: atkName(p.defense.type),
      sin: sinName(p.defense.sin),
      sinColor: sinColor(p.defense.sin)
    }
  }
  // 抗性
  card.resist = (p.resist || []).map(r => ({
    type: atkName(r.type),
    value: r.value,
    cls: r.value >= 2 ? 'weak' : r.value <= 0.5 ? 'resist' : 'normal',
    label: r.value >= 2 ? '弱点' : r.value <= 0.5 ? '抵抗' : ''
  }))
  // 被动（去重：同一被动 ID 只显示一次，避免上游数据重复导致相同被动连排）
  const seenPv = new Set()
  for (const pv of p.passives || []) {
    const text = db.passiveText(pv.id) || {}
    const pName = text.name || pv.name || `被动${pv.id}`
    const pOn = pv.on ? '战斗中' : '登场时'
    // 去重键 = 名称+登场时机（同一被动 ID 或回退到同名文本的重复变体都只显示一次）
    const key = `${pName}|${pOn}`
    if (seenPv.has(key)) continue
    seenPv.add(key)
    card.passives.push({
      name: pName,
      desc: translateStatus((text.desc || '').trim()),
      on: pOn,
      res: pv.res ?? 0
    })
  }
  return card
}

/** 罪人全部人格 → 列表渲染数据（立绘缩略图 + 星级 + 赛季 + 名称） */
export function buildSinnerPersonalityList(cid, season, rank) {
  let list = db.personalitiesOfSinner(cid)
  const charName = SINNER_NAMES[cid] || `罪人${cid}`
  // 赛季过滤：赛季号正常 0-8；瓦夜/间章用 >=1000 的 91xx（前端按 seasonLabel 展示），这里按原始 season 过滤
  if (season !== undefined && season !== null) {
    const s = Number(season)
    if (Number.isInteger(s)) list = list.filter(p => (p.season ?? 0) === s)
  }
  // 稀有度过滤：#人格 良秀 3灯 → 只留 rank=3 的（灯数即 rank）
  if (rank !== undefined && rank !== null) {
    const r = Number(rank)
    if (Number.isInteger(r) && r >= 1) list = list.filter(p => (p.rank ?? 1) === r)
  }
  return {
    charId: cid,
    charName,
    kind: '人格',
    total: list.length,
    items: list.map(p => {
      const local = artLocal(p.id, 'normal')
      const art = local || normalPortraitUrl(p.id)
      return {
      id: p.id,
      name: p.name || `人格${p.id}`,
      rank: p.rank ?? 1,
      rankName: rarityName(p.rank ?? 1),
      rankColor: rarityColor(p.rank ?? 1),
      season: p.season ?? 0,
      seasonLabel: seasonLabel(p.season),
      art,
      artSrc: art,
      artLocal: !!local
      }
    })
  }
}

/** 罪人全部 EGO → 列表渲染数据；grade 可选过滤（ZAYIN/TETH/HE/WAW/ALEPH） */
export function buildSinnerEgoList(cid, grade) {
  let list = db.egosOfSinner(cid)
  const charName = SINNER_NAMES[cid] || `罪人${cid}`
  if (grade) {
    const g = String(grade).trim().toUpperCase()
    list = list.filter(x => (x.grade || '').toUpperCase() === g)
  }
  return {
    charId: cid,
    charName,
    kind: 'E.G.O',
    total: list.length,
    items: list.map(g => {
      const local = artLocal(g.id, 'awaken_profile')
      const art = local || artUrl(g.id, 'awaken_profile')
      return {
        id: g.id,
        name: g.name || `E.G.O ${g.id}`,
        grade: g.grade || '—',
        gradeName: g.gradeName || g.grade || '—',
        gradeColor: g.gradeColor || '#888',
        season: g.season ?? 0,
        seasonLabel: seasonLabel(g.season),
        art,
        artSrc: art,
        artLocal: !!local
      }
    })
  }
}

export function buildEgoCard(id) {
  const g = db.getEgo(id)
  if (!g) return null
  const card = {
    id: g.id,
    name: g.name || `E.G.O ${g.id}`,
    charName: g.charName || SINNER_NAMES[g.charId] || `罪人${g.charId}`,
    grade: g.grade || '—',
    gradeName: g.gradeName || g.grade,
    gradeColor: g.gradeColor || '#888',
    season: g.season ?? 0,
    seasonLabel: seasonLabel(g.season),
    awaken: null,
    corrode: null,
    resist: (g.resist || []).map(r => ({
      sin: sinName(r.sin),
      sinColor: sinColor(r.sin),
      value: r.value,
      cls: r.value >= 2 ? 'weak' : r.value <= 0.5 ? 'resist' : 'normal'
    })),
    cost: (g.cost || []).map(c => ({ sin: sinName(c.sin), sinColor: sinColor(c.sin), num: c.num }))
  }
  if (g.awakenSkillId) {
    const t = db.skillText(g.awakenSkillId) || {}
    card.awaken = { name: t.name || '觉醒', desc: translateStatus((t.desc || '').trim()) }
  }
  if (g.corrodeSkillId) {
    const t = db.skillText(g.corrodeSkillId) || {}
    card.corrode = { name: t.name || '侵蚀', desc: translateStatus((t.desc || '').trim()) }
  }
  return card
}

export function buildEnemyCard(id) {
  const e = db.getEnemy(id)
  if (!e) return null
  // 类型徽章（异常体/部位/人类·单位/人类·头目）
  const typeColor = { abno: '#7c5cbf', part: '#7a7a86', human: '#4a8f5c', human_boss: '#c05a3a' }
  const type = db._enemyType(e)
  const skills = (e.skills || []).filter(s => s.skillId > 0)
  return {
    id: e.id,
    name: e.name || `敌人${e.id}`,
    type,
    typeName: db.enemyTypeLabel(type),
    typeColor: typeColor[type] || '#888',
    desc: (e.desc || '').trim(),
    // 抗性/技能数据缺失时给出提示（上游 abnormality-unit 数值源可能缺失）
    noResist: !(e.resist || []).length,
    noSkills: !skills.length,
    skills: skills.slice(0, 8).map(s => {
      const t = db.skillText(s.skillId) || {}
      return {
        name: t.name || '技能文本暂未收录',
        desc: translateStatus((t.desc || '').trim()),
        sin: sinName(s.sin),
        sinColor: sinColor(s.sin)
      }
    }),
    resist: (e.resist || []).map(r => ({
      type: atkName(r.type), value: r.value,
      cls: r.value >= 2 ? 'weak' : r.value <= 0.5 ? 'resist' : 'normal'
    }))
  }
}

// 饰品级别配色（级别I-V）
const GIFT_LEVEL_COLORS = ['#a8a8a8', '#7ec27e', '#6aa8e8', '#c88ae0', '#e8b93c']

/** 饰品列表：level 为空返回各级别计数概览；level=1..5 返回该级别全部饰品 */
export function buildGiftList (level) {
  db.load()
  const list = db.egogifts.slice()
  list.sort((a, b) => (a.rarity ?? 0) - (b.rarity ?? 0) || a.id - b.id)
  const counts = {}
  for (const g of list) {
    const lv = `级别${(g.rarity ?? 0) + 1}`
    counts[lv] = (counts[lv] || 0) + 1
  }
  const want = Number(level)
  if (Number.isInteger(want) && want >= 1 && want <= 5) {
    const lv = `级别${want}`
    const items = list.filter(g => (g.rarity ?? 0) + 1 === want).map(g => {
      const local = artLocal(g.id, 'normal')
      return { id: g.id, name: g.name || `饰品${g.id}`, levelName: lv, rarityColor: GIFT_LEVEL_COLORS[g.rarity ?? 0] || '#a8a8a8', artSrc: local, artLocal: !!local }
    })
    return { total: items.length, level: lv, counts, groups: [{ lv, items }] }
  }
  // 概览：返回各级别数量，不展开全部
  return {
    total: list.length,
    counts,
    groups: Object.entries(counts).map(([lv, num]) => ({ lv, items: [{ name: `${num} 件`, id: '' }] }))
  }
}

export function buildGiftCard(id) {
  const g = db.getGift(id)
  if (!g) return null
  const local = artLocal(g.id, 'normal')
  const art = local
  return {
    id: g.id,
    name: g.name || `饰品${g.id}`,
    desc: (g.desc || '').trim(),
    rarity: g.rarity ?? 0,
    // 饰品稀有度按"级别"分档（I-V，非人格的灯）
    levelName: `级别${((g.rarity ?? 0) + 1)}`,
    rarityName: `级别${((g.rarity ?? 0) + 1)}`,
    rarityColor: GIFT_LEVEL_COLORS[(g.rarity ?? 0)] || '#a8a8a8',
    rarityTier: (g.rarity ?? 0) + 1,
    art,
    artSrc: art,
    artLocal: !!local,
    effects: (g.effects || []).map(x => ({ text: translateStatus((x.text || '').trim()) }))
  }
}

/** 队伍面板：供需柱使用同一尺度，按罪人关联 E.G.O，缺少条目时不串位。 */
export function buildTeamCard(flow, personalities, egos, balance) {
  const max = Math.max(1, ...balance.flatMap(row => [row.supply, row.demand]))
  const members = suggestions(personalities.map(p => p.id), 'personality')
  return {
    flow,
    members: members.map((member, i) => ({
      ...member,
      ego: egos.find(e => e.charId === personalities[i].charId)?.name || '未收录'
    })),
    balance: balance.map(row => ({
      ...row,
      color: Object.values(SINS).find(s => s.name === row.name)?.color || '#888',
      supplyPct: Math.round(100 * row.supply / max),
      demandPct: Math.round(100 * row.demand / max)
    }))
  }
}

/** 多结果搜索列表 */
export function suggestions(list, kind) {
  return list.map(id => {
    let name = `#${id}`
    if (kind === 'personality') {
      const p = db.getPersonality(id)
      if (p) {
        const local = artLocal(p.id)
        return {
          id, name: p.name || name, artSrc: local || normalPortraitUrl(p.id), artLocal: !!local,
          rankName: rarityName(p.rank), rankColor: rarityColor(p.rank), seasonLabel: seasonLabel(p.season)
        }
      }
    }
    if (kind === 'ego') name = db.getEgo(id)?.name || name
    if (kind === 'enemy') name = db.getEnemy(id)?.name || name
    if (kind === 'gift') name = db.getGift(id)?.name || name
    return { id, name }
  })
}
