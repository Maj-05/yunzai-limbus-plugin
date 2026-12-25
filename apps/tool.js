import { rulePrefix } from '../utils/common.js'
import runtimeRender from '../utils/runtimeRender.js'
import db from '../lib/db.mjs'
import { favorites, resolvePersonality } from '../lib/personality_actions.mjs'
import { extraCommand, recommendTeam, resourceBalance } from '../core/extras.mjs'
import { buildTeamCard, buildPersonalityCard, buildEgoCard, buildEnemyCard, normalPortraitUrl, artLocal, artUrl } from '../lib/cards.mjs'
import { readData, SINNER_NAMES, sinColor, translateStatus } from '../lib/constants.mjs'
import { rememberSelect, clearSelect, selectionKey } from '../lib/selection.mjs'
import { buildGalleryPage, buildGalleryRandom } from '../lib/gallery.mjs'

let poolCache = null

/**
 * 工具类命令：状态速查 / 随机查询 / 罪人总览
 */
export class LimbusTool extends plugin {
  constructor() {
    super({
      name: '[limbus-plugin]工具',
      dsc: '状态速查/随机查询/罪人总览',
      event: 'message',
      priority: 500,
      rule: [
        { reg: `^${rulePrefix}(?:状态|机制|效果)\\s*(.+)$`, fnc: 'queryStatus' },
        { reg: `^${rulePrefix}技能(?!计算)\\s*(.+)$`, fnc: 'skillSearch' },
        { reg: `^${rulePrefix}(?:人格收藏|取消收藏)\\s*(.*)$`, fnc: 'favoritePersonality' },
        { reg: `^${rulePrefix}(?:抗性)\\s*(.+)$`, fnc: 'resistQuery' },
        { reg: `^${rulePrefix}随机(?:人格|身份)\\s*$`, fnc: 'randomPersonality' },
        { reg: `^${rulePrefix}随机(?:ego|EGO)\\s*$`, fnc: 'randomEgo' },
        { reg: `^${rulePrefix}(?:罪人总览|罪人)\\s*(.*)$`, fnc: 'sinnerOverview' },
        { reg: `^${rulePrefix}(?:流派)\\s*(.*)$`, fnc: 'flowInfo' },
        { reg: `^${rulePrefix}(?:配队|队伍)\\s*(.*)$`, fnc: 'teamInfo' },
        { reg: `^${rulePrefix}(?:抽卡预算|预算)\\s*(.*)$`, fnc: 'gachaBudget' },
        { reg: `^${rulePrefix}(?:探索事件|事件)\\s*(.*)$`, fnc: 'exploreEvent' },
        { reg: `^${rulePrefix}图鉴(?!状态)\\s*(.*)$`, fnc: 'catalogBrowse' },
        { reg: `^${rulePrefix}(?:ego图鉴|EGO图鉴)\\s*(.*)$`, fnc: 'catalogEgo' },
        { reg: `^${rulePrefix}(?:敌图鉴)\\s*(.*)$`, fnc: 'catalogEnemy' },
        { reg: `^${rulePrefix}(?:画廊)\\s*(.*)$`, fnc: 'gallery' },
        { reg: `^${rulePrefix}抽卡(?:\\s+(.*))?$`, fnc: 'gacha' }
      ]
    })
  }

  _stripKw(msg, kw) {
    let q = msg.replace(new RegExp(`^${rulePrefix}`, 'i'), '').trim()
    q = q.replace(new RegExp(`^(?:${kw})\\s*`, 'i'), '').trim()
    return q
  }

  /** #状态 破裂 / #状态 烧伤 等：查异常状态机制说明（静态文案） */
  async queryStatus() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '状态|机制|效果')
    if (!q) { await this.reply('用法：#状态 状态名，例：#状态 破裂 / 烧伤 / 震颤 / 流血 / 沉沦'); return true }
    // 从 resources/data/statuses.json 读状态文案（name 或 key 模糊匹配）
    const list = db.load() && readStatusData()
    if (!list || !list.length) { await this.reply('状态数据未就绪'); return true }
    const key = q.replace(/\s+/g, '')
    // 精确优先，其次模糊
    const hit = list.find(s => s.key === key || s.name === key) ||
      list.find(s => (s.name || '').includes(q) || (key.length >= 2 && (s.key || '').includes(key)))
    if (!hit) {
      const names = list.map(s => s.name).join(' / ')
      await this.reply(`没有「${q}」这个状态。\n可用状态：${names}`)
      return true
    }
    await this.reply(`【${hit.name}】\n${hit.desc || ''}`)
    return true
  }

  /** #技能 <关键词>：按效果关键词搜索人格技能/被动（攻略向） */
  async skillSearch() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '技能').trim()
    if (!q) { await this.reply('用法：#技能 <关键词>，例：#技能 破裂 / 烧伤 / 流血 / 震颤 / 沉沦 / 充能 / 呼吸'); return true }
    const hits = new Map()
    const matches = t => t && (t.desc?.includes(q) || t.name?.includes(q) || translateStatus(t.desc)?.includes(q))
    for (const p of db.personalities) {
      const names = new Set()
      for (const s of p.skills || []) {
        const t = db.skillText(s.skillId)
        if (matches(t)) names.add(t.name || '技能' + s.skillId)
      }
      for (const pv of p.passives || []) {
        const t = db.passiveText(pv.id)
        if (matches(t)) names.add('[被动]' + (t.name || pv.id))
      }
      if (names.size) hits.set(p.id, p.name + ' · ' + [...names].join(' / '))
    }
    if (!hits.size) { await this.reply(`没有找到含「${q}」的技能/被动。\n试试：破裂 / 烧伤 / 流血 / 震颤 / 沉沦 / 充能 / 呼吸 / 迅捷 / 束缚`); return true }
    return this._renderCatalogPage([...hits.keys()], `含「${q}」的技能/被动 · ${hits.size} 个人格`, { label: id => hits.get(id) })
  }

  async favoritePersonality() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const command = this.e.msg.replace(new RegExp(`^${rulePrefix}`, 'i'), '').trim()
    const remove = command.startsWith('取消收藏')
    const q = command.slice(4).trim()
    if (!q && remove) { await this.reply('用法：#取消收藏 人格名或ID'); return true }
    let message
    let ids
    try {
      if (!q) {
        ids = favorites(this.e).filter(id => db.getPersonality(id))
        message = '暂无可用收藏。用 #人格收藏 10103 添加，#取消收藏 10103 移除。'
      } else {
        const { person, error } = resolvePersonality(q)
        if (error) message = error
        else {
          const changed = favorites(this.e, remove ? 'remove' : 'add', person.id)
          const status = remove ? (changed ? '已取消收藏' : '未收藏') : (changed ? '已收藏' : '已在收藏中')
          message = `${status}：${person.name}（${person.id}）`
        }
      }
    } catch (error) {
      globalThis.logger?.error?.('[limbus-plugin] 收藏读写失败: ' + error.message)
      message = '收藏读写失败，请检查用户身份及数据目录。'
    }
    if (ids?.length) return this._renderCatalogPage(ids, '人格收藏 · #取消收藏 ID 移除', {
      label: id => `${db.getPersonality(id).name}（${id}）`
    })
    await this.reply(message)
    return true
  }

  /** #抗性 <人格/敌人>：速查对斩击/突刺/打击的攻击抗性 */
  async resistQuery() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '抗性').trim()
    if (!q) { await this.reply('用法：#抗性 <人格或敌人名>，例：#抗性 李箱 / 黑檀女王的苹果'); return true }
    // 先按人格查
    let target = null, kind = ''
    const pids = db.searchPersonality(q, 1)
    if (pids.length) { target = db.getPersonality(pids[0]); kind = '人格' }
    else {
      const eids = db.searchEnemy(q, 1)
      if (eids.length) { target = db.getEnemy(eids[0]); kind = '敌人' }
    }
    if (!target) { await this.reply(`没有找到「${q}」`); return true }
    const resist = (target.resist || []).map(r => {
      const atkName = { SLASH: '斩击', PENETRATE: '突刺', HIT: '打击' }[r.type] || r.type
      const tag = r.value >= 2 ? '弱点×' + r.value : r.value <= 0.5 ? '抵抗×' + r.value : '普通×' + r.value
      return `${atkName} ${tag}`
    })
    if (!resist.length) { await this.reply(`【${target.name}·${kind}】暂无抗性数据`); return true }
    await this.reply(`【${target.name}·${kind}抗性】
` + resist.join('　') + `

（镜牢选角参考：弱点=受到该伤害增加，抵抗=减少）`)
    return true
  }

  /** #随机人格：随机展示一张人格卡 */
  async randomPersonality() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const list = db.personalities
    if (!list.length) { await this.reply('人格数据为空'); return true }
    const id = list[Math.floor(Math.random() * list.length)].id
    const card = buildPersonalityCard(id)
    if (!card) { await this.reply('数据缺失'); return true }
    await runtimeRender(this.e, 'personality/personality', { card }, { scale: 1.4 })
    return true
  }

  /** #随机ego：随机展示一张 EGO 卡 */
  async randomEgo() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const list = db.egos
    if (!list.length) { await this.reply('EGO 数据为空'); return true }
    const id = list[Math.floor(Math.random() * list.length)].id
    const card = buildEgoCard(id)
    if (!card) { await this.reply('数据缺失'); return true }
    await runtimeRender(this.e, 'ego/ego', { card }, { scale: 1.4 })
    return true
  }

  /** #画廊 [罪人|随机]：人格立绘墙（本地缓存缺失时走在线热链，onerror 隐藏空图） */
  async gallery() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '画廊').trim()
    let data
    let ids
    let kindName = '全部人格立绘'
    if (/^随机$/i.test(q)) {
      data = buildGalleryRandom()
      if (!data) { await this.reply('人格数据为空'); return true }
    } else if (q) {
      const cid = db.resolveSinner(q)
      if (!cid) { await this.reply(`没有「${q}」这个罪人。\n用法：#画廊 或 #画廊 <罪人名> 或 #画廊 随机`); return true }
      ids = db.personalitiesOfSinner(cid).map(p => p.id)
      kindName = `${SINNER_NAMES[cid]}的人格立绘`
    } else {
      ids = db.personalities.map(p => p.id).sort((a, b) => a - b)
    }
    if (ids) {
      data = buildGalleryPage(ids, 0, kindName)
      rememberSelect(selectionKey(this.e), { ids, kindName, mode: 'gallery', pageSize: 12 })
    } else clearSelect(selectionKey(this.e))
    if (!data || !data.groups.length || data.total === 0) { await this.reply('画廊暂无数据'); return true }
    await runtimeRender(this.e, 'gallery/gallery', data, { scale: 1.3 })
    if (ids?.length > 12) await this.reply(`画廊第 1/${Math.ceil(ids.length / 12)} 页 · 下一页/上一页/第N页`)
    return true
  }

  /** #罪人：列出 12 位罪人（文本总览） */
  async sinnerOverview() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '罪人总览|罪人').trim()
    // 无参数 → 十二罪人总览
    if (!q) {
      const lines = []
      for (let cid = 1; cid <= 12; cid++) {
        const n = db.personalitiesOfSinner(cid).length
        const e = db.egosOfSinner(cid).length
        const name = SINNER_NAMES[cid] || `罪人${cid}`
        lines.push(`${name}：人格 ${n} · E.G.O ${e}`)
      }
      await this.reply(`【十二罪人】\n${lines.join('\n')}\n\n用法：#罪人 <罪人名> 看详情，如 #罪人 良秀`)
      return true
    }
    // 有参数 → 罪人详情：该罪人的全部人格 + EGO
    const cid = db.resolveSinner(q)
    if (!cid) { await this.reply(`没有「${q}」这个罪人。\n可用罪人：${Object.values(SINNER_NAMES).join(' / ')}`); return true }
    const pList = db.personalitiesOfSinner(cid)
    const eList = db.egosOfSinner(cid)
    const body = [`【${SINNER_NAMES[cid]}】`]
    body.push(`人格（${pList.length}）：`)
    pList.forEach(p => body.push(`· ${p.name}`))
    body.push(`E.G.O（${eList.length}）：`)
    eList.forEach(g => body.push(`· ${g.name}（${g.grade || '?'}）`))
    body.push(`\n用法：#人格 <名> / #ego <名> 查看详情`)
    await this.reply(body.join('\n'))
    return true
  }

  /** #流派 <流派名>：镜牢饰品流派推荐（按效果文本关键词归类） */
  async flowInfo() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '流派')
    const flows = readFlowData()
    if (!flows || !flows.length) { await this.reply('流派数据未就绪'); return true }
    // 无参数 → 列所有流派
    if (!q) {
      const lines = flows.map(f => `· ${f.name}：${f.desc}`)
      await this.reply(`【镜牢流派】\n${lines.join('\n')}\n\n用法：#流派 <流派名>，如 #流派 烧伤 / 震颤 / 流血`)
      return true
    }
    // 有参数 → 找流派，扫描饰品
    const f = flows.find(x => x.name === q || x.key === q)
    if (!f) {
      const names = flows.map(x => x.name).join(' / ')
      await this.reply(`没有「${q}」这个流派。\n可用流派：${names}`)
      return true
    }
    const kws = f.keywords || [f.name]
    const gifts = db.egogifts.filter(g =>
      (g.effects || []).some(x => kws.some(kw => (x.text || '').includes(kw)))
    )
    const lines = gifts.slice(0, 10).map(g => `· ${g.name}`)
    const more = gifts.length > 10 ? `\n…等 ${gifts.length} 件饰品` : ''
    await this.reply(`【${f.name}流】\n${f.desc}\n\n推荐饰品（前10）：\n${lines.join('\n')}${more}\n\n用法：#饰品 <名称> 查看具体效果`)
    return true
  }

  /** #配队 <流派名>：推荐该流派的配队（人格 + EGO），按流派文本匹配和罪人去重 */
  async teamInfo() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '配队|队伍')
    const flows = readFlowData()
    if (!flows || !flows.length) { await this.reply('流派数据未就绪'); return true }
    if (!q) {
      const lines = flows.map(f => `· ${f.name}`)
      await this.reply(`【可配队流派】\n${lines.join('\n')}\n\n用法：#配队 <流派名>，如 #配队 破裂 / 烧伤 / 流血`)
      return true
    }
    const f = flows.find(x => x.name === q || x.key === q)
    if (!f) {
      const names = flows.map(x => x.name).join(' / ')
      await this.reply(`没有「${q}」这个流派。\n可用流派：${names}`)
      return true
    }
    if (!this.e.runtime?.render) {
      await this.reply(extraCommand('配队 ' + f.name, db))
      return true
    }
    const { personalities, egos } = recommendTeam(f.name, db)
    if (!personalities.length) { await this.reply('未找到该流派人格'); return true }
    const data = buildTeamCard(f.name, personalities, egos, resourceBalance(personalities, egos))
    await runtimeRender(this.e, 'team/team', data, { scale: 1.4 })
    return true
  }

  /** 抽卡模拟：#抽卡 单抽 / #抽卡 十连 */
  /** #敌图鉴：全量敌人图鉴（支持分页）。无参=类型概览；异常体/部位/人类/头目=列该类型 */
  async catalogEnemy() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '敌图鉴').trim()
    if (q) {
      const tkw = db.enemyTypeKeyword(q)
      if (tkw) {
        const ids = db.enemiesOfType(tkw.type)
        if (!ids.length) { await this.reply(`没有「${tkw.label}」类型敌人`); return true }
        return this._renderCatalogPage(ids, `${tkw.label}敌人`, {
          kindName: '敌人', render: buildEnemyCard, tpl: 'enemy/enemy',
          label: (id, i) => { const e = db.getEnemy(id); return `${i + 1}. ${e.name}` }
        })
      }
      await this.reply(`没有「${q}」。\n用法：#敌图鉴 <异常体/部位/人类/头目>`)
      return true
    }
    const c = db.enemyTypeCounts()
    const lines = Object.entries(c).map(([k, v]) => `· ${v.label}：${v.count} 个`)
    await this.reply(`【敌人图鉴概览】\n${lines.join('\n')}\n\n用法：#敌图鉴 异常体 看全部异常体（翻页 #下一页）`)
    return true
  }

  /** #ego图鉴：全量EGO图鉴（支持分页）。无参=等级概览；WAW等=列该等级；罪人名=该罪人EGO */
  async catalogEgo() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, 'ego图鉴|EGO图鉴').trim()
    const GRADE = ['ZAYIN','TETH','HE','WAW','ALEPH']
    if (q) {
      const cid = db.resolveSinner(q)
      if (cid) {
        const list = db.egosOfSinner(cid)
        const ids = list.map(g => g.id)
        if (!ids.length) { await this.reply('该罪人无EGO'); return true }
        return this._renderCatalogPage(ids, SINNER_NAMES[cid] + '·E.G.O', {
          kindName: 'E.G.O', render: buildEgoCard, tpl: 'ego/ego',
          label: (id, i) => { const g = db.getEgo(id); return `${i + 1}. ${g.name}（${g.grade}）` }
        })
      }
      const up = q.toUpperCase()
      if (GRADE.includes(up)) {
        const ids = db.egos.filter(g => g.grade === up).map(g => g.id)
        if (!ids.length) { await this.reply(`没有${up}等级EGO`); return true }
        return this._renderCatalogPage(ids, `${up}·E.G.O`, {
          kindName: 'E.G.O', render: buildEgoCard, tpl: 'ego/ego',
          label: (id, i) => { const g = db.getEgo(id); return `${i + 1}. ${g.name}（${g.charName}）` }
        })
      }
      await this.reply(`没有「${q}」。\n用法：#ego图鉴 WAW 或 #ego图鉴 <罪人名>`)
      return true
    }
    const cnt = {}
    db.egos.forEach(g => { cnt[g.grade] = (cnt[g.grade] || 0) + 1 })
    const lines = GRADE.filter(g => cnt[g]).map(g => `${g}：${cnt[g]} 个`)
    await this.reply(`【E.G.O图鉴概览】\n${lines.join('\n')}\n\n用法：#ego图鉴 WAW 看全部WAW；#ego图鉴 良秀 看该罪人（翻页 #下一页）`)
    return true
  }

  /** #图鉴：全量人格图鉴浏览（支持分页）。无参=稀有度概览；N灯/罪人名=分页列出（#下一页/上一页/第N页/序号） */
  async catalogBrowse() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '图鉴').trim()
    // 1) 罪人名 → 该罪人人格分页
    if (q) {
      const cid = db.resolveSinner(q)
      if (cid) {
        const list = db.personalitiesOfSinner(cid)
        const ids = list.map(p => p.id)
        if (!ids.length) { await this.reply('无人格'); return true }
        return this._renderCatalogPage(ids, SINNER_NAMES[cid] || q)
      }
      // 2) N灯 → 稀有度筛选分页
      const lm = q.match(/^(\d{1,2})灯?$/)
      if (lm) {
        const rank = Number(lm[1])
        const ids = db.personalities.filter(p => (p.rank ?? 0) === rank).map(p => p.id)
        if (!ids.length) { await this.reply(`没有${rank}灯人格`); return true }
        return this._renderCatalogPage(ids, `${rank}灯人格`)
      }
      // 3) 赛季筛选：#图鉴 赛季N / S3 / 瓦夜
      const seasonM = q.match(/^(?:赛季|S)\s*(\d{1,2})$/i) || q.match(/^赛季(\d{1,2})$/i)
      if (/^瓦夜$/i.test(q)) {
        const ids = db.personalities.filter(p => (p.season ?? 0) >= 1000).map(p => p.id)
        if (!ids.length) { await this.reply('无瓦夜人格'); return true }
        return this._renderCatalogPage(ids, '瓦夜人格')
      }
      const seasonNum = seasonM ? Number(seasonM[1] || seasonM[2]) : null
      if (seasonNum !== null) {
        const ids = db.personalities.filter(p => (p.season ?? 0) === seasonNum).map(p => p.id)
        if (!ids.length) { await this.reply(`没有赛季${seasonNum}人格`); return true }
        return this._renderCatalogPage(ids, `赛季${seasonNum}人格`)
      }
      await this.reply(`没有「${q}」。\n用法：#图鉴 <罪人名> 或 #图鉴 N灯`)
      return true
    }
    // 3) 无参 → 稀有度概览
    const cnt = {}
    db.personalities.forEach(p => { const r = p.rank ?? 0; cnt[r] = (cnt[r] || 0) + 1 })
    const lines = Object.entries(cnt).sort((a, b) => a[0] - b[0]).map(([r, n]) => `${r}灯：${n} 个`)
    await this.reply(`【人格图鉴概览】\n${lines.join('\n')}\n\n用法：#图鉴 3灯 看全部3灯人格；#图鉴 良秀 看该罪人人格（翻页 #下一页）`)
    return true
  }

  /** 渲染图鉴人格分页：存 selection，显示当前页前8个，支持翻页/序号选择 */
  /** 渲染图鉴分页（通用）：存 selection，显示当前页前8个，支持翻页/序号选择。opts: {kindName, render, tpl, label} */
  async _renderCatalogPage(ids, title, opts = {}) {
    const PAGE = 8
    const kindName = opts.kindName || '人格'
    const render = opts.render || buildPersonalityCard
    const tpl = opts.tpl || 'personality/personality'
    const label = opts.label || ((id, i) => { const p = db.getPersonality(id); return `${i + 1}. ${p.name}（${p.rank}灯 ${p.season === 0 ? '' : 'S' + p.season}）` })
    const page = 0
    const totalPages = Math.max(1, Math.ceil(ids.length / PAGE))
    const shown = ids.slice(0, PAGE)
    // 文本型 selection：预生成每页 id→行文本 映射，翻页(turnPage)也走文本保持一致
    const textNames = {}
    ids.forEach((id, i) => { textNames[id] = label(id, i).replace(/^\d+\.\s*/, '') })
    rememberSelect(selectionKey(this.e), { ids, kindName, render, tpl, page, pageSize: PAGE, textNames })
    const lines = shown.map((id, i) => `${i + 1}. ${textNames[id]}`)
    const more = ids.length > PAGE ? `\n…等 ${ids.length} 个 · 回复 下一页/上一页/第N页 翻页，序号查看详情` : '\n回复序号查看详情'
    await this.reply(`【${title}】第 ${page + 1}/${totalPages} 页\n` + lines.join('\n') + more)
    return true
  }

  async gacha() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const arg = this._stripKw(this.e.msg, '抽卡').trim()
    const isMulti = /(十连|10|十抽|mult)/i.test(arg)
    const n = isMulti ? 10 : 1
    const results = Array.from({ length: n }, () => this._rollOnce())
    // 单抽/十连统一走 gacha 卡片模板（单抽即 1 张大卡），风格一致
    const cards = results.map(r => {
      if (r.kind === 'shard') {
        // 碎片卡：贴上该罪人初始人格立绘（shardCharId → 该罪人 rank 最低=初始人格），无本地图走热链
        let shardArt = ''
        let local = ''
        if (r.shardCharId) {
          const sins = db.personalitiesOfSinner(r.shardCharId)
          if (sins.length) {
            const base = sins.reduce((a, b) => (b.id < a.id ? b : a))
            local = artLocal(base.id)
            shardArt = local || normalPortraitUrl(base.id)
          }
        }
        return { art: shardArt, artLocal: !!local, name: r.name || '人格碎片', rarityName: '碎片', rarityColor: '#a8a8a8', isRare: false, isShard: true }
      }
      const local = artLocal(r.id, r.kind === 'ego' ? 'awaken_profile' : 'normal')
      const art = local || (r.kind === 'ego' ? artUrl(r.id, 'awaken_profile') : normalPortraitUrl(r.id))
      const rar = r.kind === 'ego' ? (r.grade || '?') : `${r.rank}灯`
      let color
      if (r.kind === 'ego') {
        // EGO 边框按主罪孽属性：取 cost 中数量最多的属性，数量并列取首个（更贴近 EGO 身份色）
        const g = db.getEgo(r.id)
        const cost = (g && g.cost) ? g.cost : []
        let mainSin = ''
        let mainNum = -1
        for (const c of cost) {
          const num = Number(c.num) || 0
          if (num > mainNum) { mainNum = num; mainSin = c.sin }
        }
        color = mainSin ? sinColor(mainSin) : '#9b5bb8'
      } else {
        // 人格边框按灯数（官方：3灯金 #FFD700 / 2灯红 #DC143C / 1灯灰 #A9A9A9）
        color = { 3: '#ffd700', 2: '#dc143c', 1: '#a9a9a9' }[r.rank] || '#a9a9a9'
      }
      return { art, artLocal: !!local, name: r.name, rarityName: rar, rarityColor: color, isRare: r.rarity <= 2 }
    })
    const rare = results.filter(r => r.rarity <= 2).length
    await runtimeRender(this.e, 'search/gacha', { results: cards, rareCount: rare, gachaMulti: n > 1 }, { scale: 1.4 })
    return true
  }

  /** #抽卡预算：攒抽估算。输入现有资源换算总抽数，可选天数估算日常可攒。
   *  规则：单抽=130狂气；单抽券=1抽；十连券=10抽；每日约75狂气（任务），每周约550狂气（镜像+维护+通行证）。
   */
  async gachaBudget() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '抽卡预算|预算').trim()
    if (!q) {
      await this.reply(
        `【攒抽计算器】\n用法：#抽卡预算 <狂气> [单抽券] [十连券] [剩余天数]\n` +
        `例：#抽卡预算 13000 5 2 30\n` +
        `例：#抽卡预算 6500 0 1 7\n\n` +
        `按 单抽=130狂气、十连券=10抽 换算；剩余天数按每日约75狂气+每周约550狂气估算。`
      )
      return true
    }
    const nums = (q.match(/\d+/g) || []).map(Number)
    const lunar = nums[0] ?? 0      // 狂气
    const single = nums[1] ?? 0     // 单抽券
    const ten = nums[2] ?? 0        // 十连券
    const days = nums[3] ?? 0       // 剩余天数（可选）

    const lunarPulls = Math.floor(lunar / 130)
    const singlePulls = single
    const tenPulls = ten * 10
    const currentPulls = lunarPulls + singlePulls + tenPulls

    // 未来可攒估算
    let dailyPulls = 0
    let estLine = ''
    if (days > 0) {
      const lunarEarn = days * 75 + Math.ceil(days / 7) * 550
      dailyPulls = Math.floor(lunarEarn / 130)
      estLine = `\n剩余 ${days} 天可攒约 ${dailyPulls} 抽（每日75+周常550狂气，估算）`
    }

    await this.reply(
      `【攒抽计算器】\n` +
      `现有：狂气 ${lunar} / 单抽券 ${single} / 十连券 ${ten}\n` +
      `→ 狂气折 ${lunarPulls} 抽 + 券折 ${singlePulls + tenPulls} 抽\n` +
      `合计当前可抽 **${currentPulls}** 抽` +
      estLine +
      `\n\n（按 130狂气/抽 换算，仅供参考）`
    )
    return true
  }

  /** #事件 探索事件速查：#事件 随机 / #事件 <名> / #事件 */
  async exploreEvent() {
    if (!db.load()) { await this.reply('图鉴数据未就绪'); return true }
    const q = this._stripKw(this.e.msg, '探索事件|事件').trim()
    const events = readEventData()
    if (!events || !events.length) { await this.reply('探索事件数据未就绪'); return true }
    if (!q || /^(全部|列表|分组)$/i.test(q)) {
      // 按 stage 分组展示（基础 / 活动卡包 / 主线），便于浏览
      const order = ['基础', '活动卡包', '主线']
      const groups = {}
      for (const e of events) {
        const st = order.includes(e.stage) ? e.stage : '基础'
        if (!groups[st]) groups[st] = []
        groups[st].push(e)
      }
      const out = []
      for (const st of order) {
        if (!groups[st] || !groups[st].length) continue
        out.push(`【${st}】`)
        for (const e of groups[st]) {
          const pack = e.pack ? `（${e.pack}）` : ''
          out.push(`· ${e.name}${pack}`)
        }
      }
      await this.reply(`【镜牢探索事件】\n${out.join('\n')}\n\n用法：#事件 随机 或 #事件 <事件名>`)
      return true
    }
    if (/^随机$/i.test(q)) {
      const e = events[Math.floor(Math.random() * events.length)]
      const body = [`【${e.name}】`, e.desc, '', '选项：']
      ;(e.options || []).forEach((o, i) => body.push(`${i + 1}. ${o.text}：${o.result}`))
      await this.reply(body.join('\n'))
      return true
    }
    const key = q.replace(/\s+/g, '')
    const e = events.find(x => (x.name || '').replace(/\s+/g, '') === key || (x.name || '').includes(q))
    if (!e) {
      const names = events.map(x => x.name).join(' / ')
      await this.reply(`没有「${q}」这个事件。\n可用事件：${names}\n或 #事件 随机`)
      return true
    }
    const body = [`【${e.name}】`, e.desc, '', '选项：']
    ;(e.options || []).forEach((o, i) => body.push(`${i + 1}. ${o.text}：${o.result}`))
    await this.reply(body.join('\n'))
    return true
  }

  /** 单次抽取：按稀有度概率抽一个人格或 EGO */
  _rollOnce(depth = 0) {
    // 概率模型(参考游戏标准抽卡)：人格 3灯1.7%/2灯12%/1灯(含碎片)~71% + EGO WAW0.5%/HE1.5%/TETH6%/ZAYIN(非初始)8%
    // 排除每罪人初始ZAYIN EGO(20X01, 如桑丘之血/森罗炎象, 开局自带不可抽)
    // rarity: 数值越小越稀有（1=3灯人格, 2=WAW, 3=2灯/HE, 4=TETH, 5=1灯/ZAYIN）
    const roll = Math.random() * 100
    if (roll < 1.7) { // 人格 3灯（最稀有）
      const pool = this._gachaPools().rank3
      return this._pick(pool, 'personality', 1, depth)
    } else if (roll < 13.7) { // 人格 2灯
      const pool = this._gachaPools().rank2
      return this._pick(pool, 'personality', 3, depth)
    } else if (roll < 93) { // 人格碎片（1灯初始人格不可抽，全部为碎片；碎片只分该罪人人格碎片，不出十连券碎片）
      const shardNames = ['李箱', '浮士德', '堂吉诃德', '良秀', '默尔索', '鸿璐', '希斯克利夫', '以实玛利', '罗佳', '辛克莱', '奥提斯', '格里高尔']
      const si = Math.floor(Math.random() * shardNames.length)
      return { kind: 'shard', id: 0, name: `${shardNames[si]}·人格碎片 ×${1 + Math.floor(Math.random() * 15)}`, rank: 0, rarity: 5, shardCharId: si + 1 }
    } else if (roll < 93.3) { // EGO WAW
      const pool = this._gachaPools().WAW
      return this._pick(pool, 'ego', 2, depth)
    } else if (roll < 94.3) { // EGO HE
      const pool = this._gachaPools().HE
      return this._pick(pool, 'ego', 3, depth)
    } else if (roll < 97.3) { // EGO TETH
      const pool = this._gachaPools().TETH
      return this._pick(pool, 'ego', 4, depth)
    } else { // EGO ZAYIN（排除初始）
      const pool = this._gachaPools().ZAYIN
      return this._pick(pool, 'ego', 5, depth)
    }
  }

  /** 判断是否罪人初始ZAYIN EGO(20X01, 开局自带不可抽) */
  _isInitialEgo(id) {
    return /^2(?:0[1-9]|1[0-2])01$/.test(String(id))
  }

  _gachaPools() {
    if (poolCache?.personalities === db.personalities && poolCache?.egos === db.egos) return poolCache
    const pools = { personalities: db.personalities, egos: db.egos, rank3: [], rank2: [], WAW: [], HE: [], TETH: [], ZAYIN: [] }
    for (const p of db.personalities) {
      if (p.rank >= 3) pools.rank3.push(p)
      else if (p.rank === 2) pools.rank2.push(p)
    }
    for (const g of db.egos) {
      if (['WAW', 'HE', 'TETH', 'ZAYIN'].includes(g.grade) && !this._isInitialEgo(g.id)) pools[g.grade].push(g)
    }
    poolCache = pools
    return pools
  }

  _pick(pool, kind, rarity, depth = 0) {
    // 空池防御：递归重抽设深度上限，超限返回保底人格碎片，避免极端数据下栈溢出
    if (!pool.length) {
      if (depth < 4) return this._rollOnce(depth + 1)
      const shardNames = ['李箱', '浮士德', '堂吉诃德', '良秀', '默尔索', '鸿璐', '希斯克利夫', '以实玛利', '罗佳', '辛克莱', '奥提斯', '格里高尔']
      const si = Math.floor(Math.random() * shardNames.length)
      return { kind: 'shard', id: 0, name: `${shardNames[si]}·人格碎片 ×${1 + Math.floor(Math.random() * 15)}`, rank: 0, rarity: 5, shardCharId: si + 1 }
    }
    const it = pool[Math.floor(Math.random() * pool.length)]
    const isEgo = kind === 'ego'
    return {
      kind,
      id: it.id,
      name: it.name,
      rank: it.rank,           // 人格用
      grade: it.grade,         // EGO用
      rarity,                  // 稀有度等级(越小越稀有)
      label: isEgo ? it.grade : `${it.rank}灯`
    }
  }

  _gachaLabel(r) {
    if (r.kind === 'ego') return `E.G.O·${r.grade}`
    if (r.kind === 'shard') return '人格碎片'
    return `人格·${r.rank}灯`
  }
}

/** 读取状态文案（resources/data/statuses.json，手工维护的静态数据） */
function readStatusData() {
  try {
    return readData('statuses') || []
  } catch {
    return []
  }
}

/** 读取流派数据（resources/data/flows.json，手工维护的静态数据） */
function readFlowData() {
  try {
    return readData('flows') || []
  } catch {
    return []
  }
}

/** 读取探索事件数据（resources/data/events.json，基于灰机wiki整理） */
function readEventData() {
  try {
    return readData('events') || []
  } catch {
    return []
  }
}
