import test from 'node:test'
import assert from 'node:assert/strict'
import { LimbusService, formatResult } from '../core/service.mjs'
import { sinName } from '../lib/constants.mjs'
import { maxSkillStats, resolveSkillTexts, coinPower } from '../scripts/build_data.mjs'

const svc = new LimbusService()
test('legacy attribute colors and subtractive coins use source enums', () => {
  assert.deepEqual(maxSkillStats([{gaksungLevel: 3, defaultValue: 5}, {gaksungLevel: 1, defaultValue: 2, coinList: [1]}]),
    {gaksungLevel: 3, defaultValue: 5, coinList: [1]})
  assert.equal(sinName('AMBER'), '怠惰')
  assert.equal(sinName('SCARLET'), '色欲')
  assert.equal(coinPower({ operatorType: 'SUB', scale: 12 }), -12)
  assert.equal(svc.detail('personality', 11005).skills.find(s => s.skillId === 1100503).coinPower, -12)
})
test('explicit localization references fill gaps without overwriting dedicated text', () => {
  const skills = { 1: { name: '原名' }, 2: { name: '专名' } }
  resolveSkillTexts(skills, [{id: 2, textID: 1}, {id: 3, textID: 1}])
  assert.equal(skills[2].name, '专名')
  assert.equal(skills[3].name, '原名')
  assert.ok(svc.detail('personality', 10715).skills.every(s => s.text?.name))
})
test('detail output omits invalid skills, preserves missing-text stats and handles empty-query pages', () => {
  const enemy = formatResult(svc.command('敌人 90004'))
  assert.doesNotMatch(enemy, /技能：-1|基础 \?/)
  assert.match(enemy, /拙劣斩击/)
  const text = formatResult(svc.command('人格 10315'))
  assert.doesNotMatch(text, /技能：1031501/)
  assert.match(text, /硬币/)
  assert.equal(svc.command('人格 第2页').page, 2)
})
