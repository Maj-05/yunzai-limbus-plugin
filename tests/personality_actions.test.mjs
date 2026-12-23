import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { comparisonTargets, resolvePersonality, favorites } from '../lib/personality_actions.mjs'
import { peekSelect, selectionKey } from '../lib/selection.mjs'

globalThis.plugin = class {
  constructor({ rule }) { this.rule = rule }
  reply(text) { this.text = text }
}
const { LimbusTool } = await import('../apps/tool.js')
const { LimbusQuery } = await import('../apps/personality.js')
const { LimbusQuery2 } = await import('../apps/query.js')
delete globalThis.plugin

test('comparison preserves spaces, rejects ambiguous targets and never drops arguments', async () => {
  const plugin = new LimbusQuery()
  let cards
  plugin.e = {
    msg: '#人格对比 李箱 剑契组杀手，李箱 W公司3级清扫人员',
    runtime: { render: (_, __, data) => { cards = data.pair.map(x => x.card.id) } }
  }
  await plugin.comparePersonality()
  assert.deepEqual(cards, [10103, 10106])
  assert.deepEqual(comparisonTargets('10103 与 10106'), ['10103', '10106'])
  assert.deepEqual(comparisonTargets('10103 10106'), ['10103', '10106'])
  assert.deepEqual(comparisonTargets('10103 10106 10107'), [])
  assert.match(resolvePersonality('W公司').error, /多个人格/)
})

test('skill matches group by personality, turn pages and select relative to page', async () => {
  const tool = new LimbusTool()
  const query = new LimbusQuery2()
  const cards = new LimbusQuery()
  let rendered
  const e = { msg: '#技能 破裂', user_id: 29, group_id: 33, runtime: {
    render: (_, __, data) => { rendered = data.card.id }
  } }
  tool.e = query.e = cards.e = e
  await tool.skillSearch()
  const key = selectionKey(e)
  const { ids, textNames } = peekSelect(key)
  assert.ok(ids.length > 15)
  assert.equal(ids.length, new Set(ids).size)
  assert.match(tool.text, /下一页/)
  e.msg = '下一页'
  await query.turnPage()
  assert.ok(query.text.includes('1. ' + textNames[ids[8]]))
  e.msg = '1'
  await cards.selectNumber()
  assert.equal(rendered, ids[8])
  assert.equal(peekSelect(key), null)
})

test('favorites persist across groups but remain isolated by bot and user', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limbus-favorites-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const e = { group_id: 1, self_id: 8, user_id: '../test' }
  const list = event => favorites(event, 'list', undefined, dir)
  assert.equal(favorites(e, 'add', 10103, dir), true)
  assert.equal(favorites(e, 'add', 10103, dir), false)
  assert.deepEqual(list({ ...e, group_id: 2 }), [10103])
  assert.deepEqual(list({ ...e, self_id: 9 }), [])
  assert.deepEqual(list({ ...e, user_id: 52 }), [])
  assert.throws(() => list({}), /missing user/)
  assert.equal(favorites(e, 'remove', 10103, dir), true)
  assert.deepEqual(list(e), [])
  const file = path.join(dir, fs.readdirSync(dir)[0])
  fs.writeFileSync(file, '{')
  assert.throws(() => favorites(e, 'add', 10103, dir))
  assert.equal(fs.readFileSync(file, 'utf8'), '{')
})

test('specialized commands bypass generic personality and skill handlers', () => {
  const rules = [...new LimbusTool().rule, ...new LimbusQuery().rule]
  const handlers = msg => rules.filter(r => new RegExp(r.reg).test(msg)).map(r => r.fnc)
  assert.deepEqual(handlers('#人格收藏 10103'), ['favoritePersonality'])
  assert.deepEqual(handlers('#取消收藏 10103'), ['favoritePersonality'])
  assert.deepEqual(handlers('#人格排行 速度'), [])
  assert.deepEqual(handlers('#人格筛选 破裂 000'), [])
  assert.deepEqual(handlers('#技能计算 10103'), [])
})
