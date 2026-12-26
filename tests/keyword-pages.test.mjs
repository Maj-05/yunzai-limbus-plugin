import test from 'node:test'
import assert from 'node:assert/strict'
import db from '../lib/db.mjs'

globalThis.logger = { info() {}, error() {} }
globalThis.plugin = class { constructor(options) { Object.assign(this, options) } }
const { LimbusQuery } = await import('../apps/personality.js')
const { LimbusQuery2 } = await import('../apps/query.js')

for (const [kind, prefix, term] of [['Personality', '人格', '公司'], ['Ego', 'ego', '之'], ['Enemy', '敌人', '罪种'], ['Gift', '饰品', '之']]) {
  test(kind + ' keyword query reaches every page and selects relative to the last page', async () => {
    const ids = db['search' + kind](term, Infinity)
    assert.ok(ids.length > 8)
    const pages = Math.ceil(ids.length / 8)
    let data
    const query = new LimbusQuery2()
    const source = kind === 'Personality' ? new LimbusQuery() : query
    source.e = query.e = {
      user_id: kind, msg: '#' + prefix + ' ' + term,
      runtime: { render: (_, __, payload) => { data = payload; return true } }
    }
    await source['query' + kind]()
    assert.deepEqual(data.results.map(row => row.id), ids.slice(0, 8))
    assert.deepEqual(data.page, { cur: 1, total: pages })
    for (let page = 1; page < pages; page++) {
      query.e.msg = '下一页'
      await query.turnPage()
      assert.deepEqual(data.results.map(row => row.id), ids.slice(page * 8, page * 8 + 8))
    }
    source.e.msg = String(data.results.length)
    await source.selectNumber()
    assert.equal(data.card.id, ids.at(-1))
  })
}

test('an exact enemy ID takes precedence over longer matching part IDs', async () => {
  const query = new LimbusQuery2()
  let data
  query.e = { user_id: 5, msg: '#敌人 8001', runtime: { render: (_, __, payload) => { data = payload; return true } } }
  await query.queryEnemy()
  assert.equal(data.card?.id, 8001)
})

test('prefixed navigation works alongside other plugins and keeps page-relative selection', async () => {
  const browser = new LimbusQuery2()
  const source = new LimbusQuery()
  let data
  source.e = browser.e = { user_id: 'two-guides', msg: '#limbus人格 公司',
    runtime: { render: (_, __, payload) => { data = payload; return true } } }
  await source.queryPersonality()
  for (const [msg, page] of [['#limbus下一页', 2], ['#边狱 上一页', 1], ['#巴士第3页', 3]]) {
    assert.ok(browser.rule.some(r => r.fnc === 'turnPage' && new RegExp(r.reg).test(msg)))
    browser.e.msg = msg
    await browser.turnPage()
    assert.equal(data.page.cur, page)
  }
  const id = data.results[0].id
  source.e.msg = '#limbus 1'
  assert.ok(source.rule.some(r => r.fnc === 'selectNumber' && new RegExp(r.reg).test(source.e.msg)))
  await source.selectNumber()
  assert.equal(data.card.id, id)
})
