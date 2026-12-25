import { rulePrefix } from '../utils/common.js'
import runtimeRender from '../utils/runtimeRender.js'
import { formation } from '../lib/formation.mjs'
import { buildTeamCard } from '../lib/cards.mjs'
import { extraCommand, resourceBalance } from '../core/extras.mjs'
import db from '../lib/db.mjs'

const route = '^' + rulePrefix + '(保存配队|我的配队|查看配队|删除配队)\\s*(.*)$'

export class LimbusFormation extends plugin {
  constructor() {
    super({
      name: '[limbus-plugin]个人配队',
      dsc: '保存、查看和删除自定义配队',
      event: 'message', priority: 450,
      rule: [{ reg: route, fnc: 'handleFormation' }]
    })
  }

  async handleFormation() {
    const match = this.e.msg.match(new RegExp(route, 'i'))
    if (!match) return false
    let result
    try {
      result = formation(this.e, match[1], match[2], this.formationDirectory)
    } catch (error) {
      globalThis.logger?.error?.('[limbus-plugin] 配队存储异常：' + error.message)
      result = '配队存储不可用，请联系管理员检查存档与读写权限。'
    }
    if (typeof result === 'string') await this.reply(result)
    else if (!this.e.runtime?.render) {
      await this.reply('【' + result.name + '】\n' + extraCommand('罪孽资源 ' + result.ids.join(' '), db))
    } else {
      const { name, personalities, egos } = result
      const data = buildTeamCard(name, personalities, egos, resourceBalance(personalities, egos))
      await runtimeRender(this.e, 'team/team', { ...data, saved: true }, { scale: 1.4 })
    }
    return true
  }
}
