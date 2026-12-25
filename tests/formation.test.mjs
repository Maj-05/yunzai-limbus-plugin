import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { formation } from '../lib/formation.mjs'

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limbus-formation-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const run = (cmd, arg = '', event = {}) => formation({ user_id: 1, self_id: 2, ...event }, cmd, arg, dir)
  return { dir, run }
}

test('saved formations reload and isolate users and bots', t => {
  const { run } = setup(t)
  assert.match(run('保存配队', '测试 10101 10201'), /已保存/)
  assert.match(run('我的配队'), /测试 · 10101 10201/)
  assert.match(run('我的配队', '', { user_id: 2 }), /还没有/)
  assert.match(run('我的配队', '', { self_id: 3 }), /还没有/)
  assert.deepEqual(run('查看配队', '测试').egos.map(e => e.id).sort(), [20101, 20201])
  assert.match(run('保存配队', '测试 10101 10102'), /同一罪人/)
  assert.match(run('保存配队', '测试 999999'), /未找到/)
  assert.match(run('保存配队', '../测试 10101'), /队名限/)
  assert.match(run('保存配队', '测试 1 2 3 4 5 6 7'), /1～6/)
  assert.deepEqual(run('查看配队', '测试').ids, [10101,10201])
  assert.match(run('保存配队', '测试 10102'), /已更新/)
  assert.deepEqual(run('查看配队', '测试').ids, [10102])
  assert.match(run('删除配队', '测试'), /已删除/)
  assert.match(run('查看配队', '测试'), /未找到/)
})

test('bounded storage rejects corrupted records without overwriting them', t => {
  const { dir, run } = setup(t)
  for (let i = 0; i < 20; i++) run('保存配队', i + ' 10101')
  assert.match(run('保存配队', '新队 10101'), /最多保存/)
  assert.match(run('保存配队', '1 10201'), /已更新/)
  const file = path.join(dir, fs.readdirSync(dir)[0])
  fs.writeFileSync(file, '[{}]')
  assert.throws(() => run('保存配队', 'A 10101'), /invalid/)
  assert.equal(fs.readFileSync(file, 'utf8'), '[{}]')
})

test('saved team renders a card or offline resource summary', async t => {
  globalThis.plugin = class { async reply(msg) { this.result = msg } }
  t.after(() => { delete globalThis.plugin })
  const { LimbusFormation } = await import('../apps/formation.js')
  const app = new LimbusFormation()
  app.formationDirectory = setup(t).dir
  app.e = { user_id: 3, msg: '#limbus保存配队 日常 10101 10201' }
  await app.handleFormation()
  assert.match(app.result, /已保存/)
  app.e.msg = '#查看配队 日常'
  await app.handleFormation()
  assert.match(app.result, /罪孽供给/)
  let card
  app.e.runtime = { render: (_, tpl, data) => { card = { tpl, ...data } } }
  await app.handleFormation()
  assert.equal(card.tpl, 'team/team')
  assert.equal(card.saved, true)
  assert.equal(card.members.length, 2)
  assert.equal(card.balance.length, 7)
})
