import test from 'node:test'
import assert from 'node:assert/strict'

test('Yunzai filters do not trigger ordinary query handlers', async t => {
  globalThis.plugin = class { constructor(config) { Object.assign(this, config) } }
  t.after(() => { delete globalThis.plugin })
  const { LimbusExtras } = await import('../apps/extras.js')
  const { LimbusQuery2 } = await import('../apps/query.js')
  const rules = [...new LimbusExtras().rule, ...new LimbusQuery2().rule]
  const matches = msg => rules.filter(r => new RegExp(r.reg).test(msg)).map(r => r.fnc)
  for (const msg of ['#饰品筛选 烧伤', '#EGO筛选 浮士德', '#limbusE.G.O筛选 HE', '#ego筛选 HE']) {
    assert.deepEqual(matches(msg), ['tactics'])
  }
  assert.deepEqual(matches('#饰品 蜂王浆'), ['queryGift'])
  assert.deepEqual(matches('#EGO 液囊'), ['queryEgo'])
})
