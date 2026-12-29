import test from 'node:test'
import assert from 'node:assert/strict'
import { peekSelect, selectionKey } from '../lib/selection.mjs'
import db from '../lib/db.mjs'

test('new catalog results supersede only the current Yunzai selection', async () => {
  globalThis.plugin = class {
    constructor({ rule }) { this.rule = rule }
    async reply() {}
  }
  const { LimbusQuery } = await import('../apps/personality.js')
  const { LimbusQuery2 } = await import('../apps/query.js')
  const { LimbusExtras } = await import('../apps/extras.js')
  const handlers = [new LimbusExtras(), new LimbusQuery(), new LimbusQuery2()]
  const a = { self_id: 1, group_id: 2, user_id: 3, runtime: { render: async () => true } }
  const b = { ...a, user_id: 4 }
  async function send(msg, event = a) {
    for (const handler of handlers) {
      handler.e = { ...event, msg }
      for (const { reg, fnc } of handler.rule) {
        if (new RegExp(reg).test(msg) && await handler[fnc]()) return true
      }
    }
    return false
  }
  await send('#人格 公司', b)
  await send('下一页', b)
  assert.equal(peekSelect(selectionKey(b)).page, 1)
  for (const cmd of ['人格排行 速度', '人格筛选 破裂', 'E.G.O筛选 HE', '饰品筛选 烧伤', '人格 10101']) {
    await send('#人格 公司')
    assert.ok(peekSelect(selectionKey(a)))
    assert.ok(await send('#' + cmd))
    assert.equal(await send('下一页'), false, cmd)
    assert.equal(await send('1'), false, cmd)
  }
  assert.ok(await send('1', b))
  await send('#人格 公司')
  db.ready = false
  assert.ok(db.load())
  assert.equal(await send('下一页'), false)
})
