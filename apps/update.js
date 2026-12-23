import { rulePrefix } from '../utils/common.js'
import db, { DB } from '../lib/db.mjs'
import { artLocal } from '../lib/cards.mjs'
import { checkDataAge } from '../lib/version_check.mjs'
import { PLUGIN_ROOT } from '../lib/constants.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
const execAsync = promisify(execFile)

/**
 * 数据更新 + 插件自更新
 *  #limbus更新        → 插件自更新（git pull 仅更新本插件目录，安全；失败只提示不覆盖）+ 重建图鉴数据
 *  #limbus更新数据    → 仅重建图鉴数据（需要 data/upstream 已存在）
 *  #图鉴状态          → 数据统计
 */
const REPO_URL = 'https://github.com/Maj-05/yunzai-limbus-plugin.git'
// 上游数据源（可在 config/system/update.json 覆盖 url / 设置 ghMirror 走 GitHub 代理）
const DEFAULT_UPSTREAMS = [
  { name: 'LimbusStaticData', url: 'https://git.neonteam.dev/yuvlian/LimbusStaticData.git', gh: false },
  { name: 'LocalizeLimbusCompany', url: 'https://github.com/LocalizeLimbusCompany/LocalizeLimbusCompany.git', gh: true }
]

function loadUpdateConfig () {
  try {
    const p = path.join(PLUGIN_ROOT, 'config', 'system', 'update.json')
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch (e) { logger.error('[limbus-plugin] 读取 update.json 失败: ' + e.message) }
  return {}
}

function ghMirrorOf (url) {
  const cfg = loadUpdateConfig()
  const mirror = (cfg.ghMirror || '').replace(/\/$/, '') + '/'
  return (mirror && mirror !== '/') ? mirror + url : url
}

function getUpstreams () {
  const cfg = loadUpdateConfig()
  const mirror = (cfg.ghMirror || '').replace(/\/$/, '') + '/'
  return DEFAULT_UPSTREAMS.map(u => {
    let url = u.url
    if (u.gh && mirror && mirror !== '/') url = mirror + url
    // 允许在配置里单独覆盖某个源
    const over = (cfg.upstreams || {})[u.name]
    if (over) url = over
    return { name: u.name, url }
  })
}

export function gitProxyArgs (cfg = loadUpdateConfig()) {
  const args = ['-c', 'http.sslVerify=true', '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=60']
  const proxy = (cfg.httpProxy || '').trim()
  if (proxy) {
    const parsed = new URL(proxy)
    if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(parsed.protocol)) throw new Error('不支持的代理协议')
    args.push('-c', 'http.proxy=' + proxy)
  }
  return args
}

export function validateGitUrl (value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Git 源必须使用无凭据的 HTTPS URL')
  return url.href
}

let updating = false
let lastCheck
const categories = { personalities: '人格', egos: 'E.G.O', enemies: '敌人', egogifts: '饰品' }

export function additionsReport (data, page = 1) {
  const changes = data.meta?.additions
  if (!changes) return '暂无可对比的更新记录。下次重建图鉴后可查看新增内容。'
  const rows = []
  for (const [key, label] of Object.entries(categories)) {
    const ids = new Set(changes[key] || [])
    for (const item of data[key]) {
      if (ids.has(item.id)) rows.push(`${label} ${item.id} · ${item.name || '未命名'}`)
    }
  }
  if (!rows.length) return '最近一次图鉴更新没有新增条目。'
  const pages = Math.ceil(rows.length / 10)
  const current = Math.min(pages, Math.max(1, page))
  const start = (current - 1) * 10
  const lines = [`【最近新增】共 ${rows.length} 条 · ${current}/${pages}`, ...rows.slice(start, start + 10)]
  if (current < pages) lines.push(`下一页：#limbus新增 ${current + 1}`)
  return lines.join('\n')
}

export function checkReport (data, local = artLocal) {
  const issues = []
  for (const [key, label] of Object.entries(categories)) {
    const rows = data[key]
    if (!rows.length) issues.push(label + '为空')
    if (new Set(rows.map(r => r.id)).size !== rows.length) issues.push(label + ' ID 重复')
    if (rows.some(r => r.id < 0)) issues.push(label + ' ID 为负数')
  }
  if (!Object.keys(data.skills).length || !Object.keys(data.passives).length) issues.push('技能或被动文本为空')
  const missing = new Set()
  for (const p of data.personalities) {
    if (!Array.isArray(p.skills)) { issues.push('人格技能格式异常'); break }
    for (const skill of p.skills) {
      if (skill?.skillId > 0 && !data.skills[skill.skillId]?.name) missing.add(skill.skillId)
    }
  }
  const coverage = (rows, kind) => `${rows.filter(row => local(row.id, kind)).length}/${rows.length}`
  return [
    `【图鉴自检】Node ${process.version}${Number(process.versions.node.split('.')[0]) < 20 ? '（需升级至 20+）' : ''}`,
    issues.length ? issues.join('；') : '核心数据表及条目 ID 正常',
    `人格攻击技能缺名：${missing.size} 条`,
    `本地立绘：普通 ${coverage(data.personalities, 'normal')} · 同步 ${coverage(data.personalities, 'gacksung')} · E.G.O ${coverage(data.egos, 'awaken_profile')}`,
    '仅统计本地缓存，未检测远程图床。'
  ].join('\n')
}

export async function updateArt (run = execAsync) {
  try {
    const { stdout } = await run(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'fetch_art.mjs'), '--allow-network'], {
      cwd: PLUGIN_ROOT, timeout: 600000, maxBuffer: 1024 * 1024, windowsHide: true
    }).catch(error => {
      if (error.code === 2) return error
      throw error
    })
    const { downloaded, existed, failed } = JSON.parse(stdout)
    return `\n立绘缓存：已下载 ${downloaded} · 已有 ${existed} · 失败 ${failed}` +
      (failed ? '\n可再次执行 #limbus更新 重试缺失立绘。' : '')
  } catch (error) {
    globalThis.logger?.error?.('[limbus-plugin] 立绘缓存失败: ' + error.message)
    return '\n立绘缓存未完成，请查看日志；图鉴数据已保存。'
  }
}

export class LimbusUpdate extends plugin {
  constructor() {
    super({
      name: '[limbus-plugin]更新',
      dsc: '插件自更新与数据重建',
      event: 'message',
      priority: 500,
      rule: [
        { reg: `^${rulePrefix}limbus(?:强制)?更新(数据)?$`, fnc: 'update', permission: 'master' },
        { reg: `^${rulePrefix}limbus强制更新$`, fnc: 'update', permission: 'master' },
        { reg: `^${rulePrefix}limbus版本$`, fnc: 'version' },
        { reg: `^${rulePrefix}limbus更新记录$`, fnc: 'changelog' },
        { reg: `^${rulePrefix}limbus新增(?:\\s*第?\\d+页?)?$`, fnc: 'additions' },
        { reg: `^${rulePrefix}limbus自检$`, fnc: 'diagnose' },
        { reg: `^${rulePrefix}图鉴状态$`, fnc: 'status' }
      ]
    })
    this._running = false
  }

  async additions() {
    const page = Number(this.e.msg.match(/(\d+)页?$/)?.[1] || 1)
    await this.reply(db.load() ? additionsReport(db, page) : '图鉴数据未就绪')
    return true
  }

  async diagnose() {
    // 重新检查磁盘文件，不把已加载的内存快照误判为磁盘完好。
    if (!lastCheck || Date.now() - lastCheck.time > 60000) {
      const current = new DB()
      const text = current.load() ? checkReport(current) : '核心数据读取失败，请检查 resources/data 文件和日志。'
      lastCheck = { time: Date.now(), text }
    }
    await this.reply(lastCheck.text)
    return true
  }

  async status() {
    if (!db.load()) {
      await this.reply('图鉴数据未就绪')
      return true
    }
    const s = db.stats()
    const age = checkDataAge()
    const body = [
      `【边狱图鉴数据】`,
      `人格: ${s.personalities}`,
      `E.G.O: ${s.egos}`,
      `敌人: ${s.enemies}`,
      `饰品: ${s.egogifts}`
    ]
    if (s.builtAt) body.push(`构建时间: ${s.builtAt}`)
    if (age.sourceVersion) {
      body.push(`数据版本: ${age.sourceVersion}（${age.label}）`)
      if (age.stale) body.push(`⚠ 数据已 ${age.days} 天未更新，请管理员更新数据源后执行 #limbus更新。离线重建不会刷新上游日期。`)
    } else body.push('数据版本: 未知（缺少上游提交日期）')
    if (db.meta.translationVersion) body.push('中文文本版本: ' + db.meta.translationVersion)
    await this.reply(body.join('\n'))
    return true
  }

  async version() {
    const info = this._gitInfo()
    await this.reply(`limbus-plugin 当前版本: ${info}`)
    return true
  }

  /** #limbus更新记录：读取 CHANGELOG.md 返回更新日志 */
  async changelog() {
    try {
      const p = path.join(PLUGIN_ROOT, 'CHANGELOG.md')
      if (!fs.existsSync(p)) {
        await this.reply('暂无更新记录（CHANGELOG.md 缺失）')
        return true
      }
      const text = fs.readFileSync(p, 'utf8')
      await this.reply(`【limbus-plugin 更新记录】\n${text.trim()}`)
    } catch (e) {
      logger.error(`[limbus-plugin] 读取 CHANGELOG 失败: ${e.message}`)
      await this.reply('读取更新记录失败')
    }
    return true
  }

  _gitInfo() {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'))
      return 'v' + (pkg.version || '?')
    } catch {
      return 'v?'
    }
  }

  /** 插件目录是否是 git 仓库 */
  _isGitRepo() {
    return fs.existsSync(path.join(PLUGIN_ROOT, '.git'))
  }

  async update() {
    if (!this.e?.isMaster) return false
    if (updating) { await this.reply('更新任务进行中，请稍候'); return true }
    updating = true
    const cfg = loadUpdateConfig()
    const onlyData = this.e.msg.includes('数据')
    const online = cfg.allowNetworkUpdates === true
    try {
      if (online && !onlyData && this._isGitRepo()) {
        await this.reply('正在更新插件代码…')
        const git = args => this._execGit(args, PLUGIN_ROOT, cfg)
        try {
          if (this.e.msg.includes('强制')) {
            await git(['fetch', '--all'])
            await git(['reset', '--hard', '@{upstream}'])
          } else await git(['pull', '--ff-only'])
        } catch (error) {
          const mirror = ghMirrorOf(REPO_URL)
          if (mirror === REPO_URL || !/unable to access|failed to connect|timed? out|could not resolve/i.test(String(error.stderr || error.message))) throw error
          await git(['pull', '--ff-only', validateGitUrl(mirror), 'HEAD'])
        }
      }
      const upstreamDir = path.join(PLUGIN_ROOT, 'data', 'upstream')
      if (online) {
        fs.mkdirSync(upstreamDir, { recursive: true })
        for (const upstream of getUpstreams()) {
          const dest = path.join(upstreamDir, upstream.name)
          const url = validateGitUrl(upstream.url)
          if (fs.existsSync(path.join(dest, '.git'))) await this._execGit(['pull', '--ff-only'], dest, cfg)
          else if (!fs.existsSync(dest)) await this._execGit(['clone', '--depth', '1', '--', url, dest], upstreamDir, cfg)
          else throw new Error('本地上游目录存在但不是 Git 仓库，已保留文件：' + upstream.name)
        }
      }
      const args = [path.join(PLUGIN_ROOT, 'scripts', 'build_data.mjs'), upstreamDir, path.join(PLUGIN_ROOT, 'resources', 'data')]
      const env = { ...process.env }
      if (!env.LIMBUS_REF_DIR && cfg.localRefDir) env.LIMBUS_REF_DIR = cfg.localRefDir
      const built = await execAsync(process.execPath, args, { env, cwd: PLUGIN_ROOT, timeout: 180000, maxBuffer: 1024 * 1024, windowsHide: true }).catch(error => {
        const detail = String(error.stderr || '').trim().split(/\r?\n/).find(line => line.startsWith('build failed:'))
        if (detail) throw new Error(detail.slice('build failed:'.length).trim())
        throw error
      })
      const result = JSON.parse(built.stdout.trim())
      db.ready = false
      if (!db.load()) throw new Error('更新后的数据无法载入')
      let artLine = ''
      if (online && !onlyData && cfg.downloadArt === true) {
        artLine = await updateArt()
      }
      await this.reply(`图鉴本地数据更新完成\n人格: ${result.personalities} · E.G.O: ${result.egos} · 敌人: ${result.enemies} · 饰品: ${result.egogifts}` + artLine + (!online ? '\n离线模式：未访问网络。' : ''))
    } catch (error) {
      globalThis.logger?.error('[limbus-plugin] 更新失败: ' + error.message)
      await this.reply('更新失败，已停止：' + error.message)
    } finally { updating = false; lastCheck = null }
    return true
  }

  _execGit(args, cwd = PLUGIN_ROOT, cfg = loadUpdateConfig()) {
    return execAsync('git', [...gitProxyArgs(cfg), ...args], { cwd, timeout: 180000, maxBuffer: 1024 * 1024, windowsHide: true })
      .then(result => result.stdout.trim())
  }
}
