import test from 'node:test'
import assert from 'node:assert/strict'
import { DB } from '../lib/db.mjs'
import { extraCommand, resourceBalance, recommendTeam } from '../core/extras.mjs'

const db = new DB({ logger: null })
const run = s => extraCommand(s, db)

test('ranking, keyword and rarity filters preserve source order', () => {
  assert.equal(run('人格 10101'), null)
  assert.ok(db.load())
  const before = db.personalities.map(p => p.id)
  assert.match(run('人格排行 血量 第2页'), /第2\/\d+页\n11\./)
  assert.match(run('人格排行 威力'), /技能威力上限/)
  assert.match(run('人格排行'), /速度上限/)
  assert.match(run('人格排行 constructor'), /用法/)
  const matches = run('人格筛选 破裂 000').split('\n').filter(s => /^\d+\./.test(s))
  assert.ok(matches.length)
  assert.ok(matches.every(s => s.endsWith('3灯')))
  assert.deepEqual(db.personalities.map(p => p.id), before)
})

test('signed coin ranges, comparison and ambiguity handling', () => {
  assert.match(run('技能计算 30 3 -12'), /0～30/)
  assert.match(run('技能计算 4 3 -1'), /1～4/)
  assert.match(run('技能计算 4 3 +2'), /4～10/)
  assert.match(run('技能计算 4 0 2'), /用法/)
  assert.match(run('技能计算 10101'), /偏折/)
  assert.match(run('人格对比 10101 10102'), /血量估算/)
  assert.match(run('人格对比 李箱，10102'), /指定 ID/)
  assert.match(run('人格对比 李箱 Seven协会南部6科，李箱 W公司3级清扫人员'), /Seven协会南部6科 → 李箱 W公司/)
})

test('resource math uses skill slots, excludes variant slots, maps both sin enums', () => {
  const [wrath] = resourceBalance([{ skills: [{ slot: 3, sin: 'WRATH' }, { slot: 0, sin: 'CRIMSON' }] }],
    [{ cost: [{ num: 4, sin: 'CRIMSON' }] }])
  assert.deepEqual(wrath, { name: '暴怒', supply: 3, demand: 4 })
  const [legacy] = resourceBalance([{ skills: [{ slot: 1, tier: 1, sin: 'WRATH' }, { slot: 2, tier: 2, sin: 'LUST' }] }], [])
  assert.equal(legacy.supply, 3)
  assert.match(run('罪孽资源 10101 ego 20101'), /暴怒 0\/1 缺1/)
  assert.match(run('罪孽资源 10101 10102'), /同一罪人/)
  assert.match(run('罪孽资源 10101 ego 20201'), /检查 E.G.O/)
  assert.match(run('罪孽资源 10101'), /乌瞰刀/)
})

test('mirror teams use unique sinners and compatible E.G.O; draw is bounded', () => {
  const { personalities, egos } = recommendTeam('烧伤', db)
  const ids = new Set(personalities.map(p => p.charId))
  assert.equal(ids.size, 6)
  assert.equal(personalities.length, 6)
  assert.ok(egos.length && egos.every(e => ids.has(e.charId)))
  assert.match(run('镜牢推荐 烧伤'), /相关饰品（按品级）：(?!暂无).+/)
  assert.match(run('配队 破裂'), /罪孽供给/)
  assert.equal(run('抽卡 10').split('\n').length, 11)
  assert.match(run('抽卡 500'), /用法/)
})

test('Yunzai dispatches tactical tools before generic queries', async () => {
  globalThis.plugin = class { constructor(config) { Object.assign(this, config) } }
  try {
    const { LimbusExtras } = await import('../apps/extras.js')
    const app = new LimbusExtras()
    app.e = { msg: '#limbus技能计算 4 3 -1' }
    assert.match(app.e.msg, new RegExp(app.rule[0].reg))
    app.reply = text => assert.match(text, /1～4/)
    assert.equal(await app.tactics(), true)
  } finally { delete globalThis.plugin }
})
