import test from 'node:test'
import assert from 'node:assert/strict'
import { LimbusService } from '../core/service.mjs'

const service = new LimbusService()
const query = q => service.command(q).text
const ids = text => [...text.matchAll(/^(\d+) · /gm)].map(m => +m[1])

test('gift filters combine translated effects, one-based level and non-overlapping pages', () => {
  const first = query('#饰品筛选 烧伤 3级')
  const second = query('/limbus 饰品筛选 级别3 烧伤 第2页')
  assert.match(second, /第2\//)
  assert.equal(ids(first).length, 8)
  assert.ok(ids(second).length)
  assert.ok(ids(second).every(id => !ids(first).includes(id) && service.db.getGift(id).rarity === 2))
  assert.match(query('饰品筛选 6级'), /用法/)
  assert.match(query('饰品筛选 烧伤 不存在的描述XYZ'), /没有符合/)
})

test('EGO filters intersect localized skills, grade, sinner, exact costs and explicit skill side', () => {
  assert.ok(ids(query('EGO筛选 浮士德 he 烧伤')).includes(20210))
  assert.ok(ids(query('E.G.O筛选 浮士德 觉醒:充能 侵蚀：束缚 费用:嫉妒2')).includes(20204))
  assert.ok(!ids(query('ego筛选 浮士德 觉醒:束缚')).includes(20204))
  assert.ok(!ids(query('ego筛选 浮士德 费用:嫉妒3')).includes(20204))
  assert.match(query('ego筛选 费用:嫉妒'), /嫉妒\d/)
  assert.match(query('ego筛选 费用:错误'), /用法/)
  assert.equal(service.command('E.G.O 20204').record.id, 20204)
})
