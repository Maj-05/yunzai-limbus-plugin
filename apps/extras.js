import { extraCommand } from '../core/extras.mjs'
import db from '../lib/db.mjs'
import { rulePrefix } from '../utils/common.js'
import { clearSelect, selectionKey } from '../lib/selection.mjs'

export class LimbusExtras extends plugin {
  constructor() {
    super({
      name: '[limbus-plugin]战术工具',
      dsc: '饰品与 E.G.O 筛选与对比、人格排行/筛选、技能计算、罪孽资源、镜牢推荐',
      event: 'message',
      priority: 450,
      rule: [{ reg: `^${rulePrefix}\\s*(?:(?:饰品|[Ee]\\.?[Gg]\\.?[Oo])(?:筛选|对比)|弱点|人格排行|人格筛选|技能计算|罪孽资源|镜牢推荐).*$`, fnc: 'tactics' }]
    })
  }

  async tactics() {
    const query = this.e.msg.replace(new RegExp('^' + rulePrefix, 'i'), '').trim()
    const result = extraCommand(query, db)
    if (!result) return false
    if (/^(?:人格排行|人格筛选|饰品筛选|e\.?g\.?o筛选)/i.test(query)) clearSelect(selectionKey(this.e))
    await this.reply(result)
    return true
  }
}
