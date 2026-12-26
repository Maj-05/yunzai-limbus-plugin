import test from 'node:test'
import assert from 'node:assert/strict'
import { LimbusService } from '../core/service.mjs'

const service = new LimbusService()
const query = q => service.command(q).text

test('E.G.O comparison reports signed costs and distinguishes absent corrosion', () => {
  const text = query('#EGO对比 20101 20201')
  assert.equal(text, query('/limbus e.g.o对比 乌瞰刀，表象放射器'))
  assert.match(text, /暴怒 -1.*怠惰 -3.*暴食 \+2.*傲慢 \+4/)
  assert.match(text, /觉醒：.*虚弱/)
  assert.match(text, /侵蚀：无/)
  const next = query('EGO对比 20101 20102')
  assert.match(next, /暴怒 \+4.*怠惰 -2.*暴食 \+1/)
  assert.match(next, /侵蚀：第四根火柴之焰/)
  assert.doesNotMatch(next, /<style/)
})

test('gift comparison translates status effects, uses one-based levels and deduplicates text', () => {
  const text = query('#饰品对比 9701 9702')
  assert.match(text, /火热多汁琵琶腿.*3级/)
  assert.match(text, /干巴柴涩鸡胸肉.*3级/)
  assert.match(text, /烧伤/)
  assert.equal(text.match(/每回合最多3次/g).length, 2)
})

test('comparison handles ambiguous names, malformed pairs and unknown IDs', () => {
  assert.match(query('EGO对比 液囊 20101'), /20202.*20302/)
  assert.match(query('饰品对比 9701 9701'), /相同/)
  assert.match(query('饰品对比 9701 9702 9703'), /用法/)
  assert.match(query('EGO对比 201 20201'), /未找到/)
})
