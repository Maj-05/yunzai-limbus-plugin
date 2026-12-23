import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { publishSnapshot, sourceDate, coinPower } from '../scripts/build_data.mjs'

globalThis.plugin ||= class { constructor (config) { this.rule = config.rule } }
const { LimbusUpdate, updateArt, checkReport, additionsReport } = await import('../apps/update.js')

function fixture (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limbus-maintenance-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function sample () {
  return {
    personalities: [{ id: 1, name: '人格甲', skills: [{ skillId: 21 }] }],
    egos: [{ id: 1 }], enemies: [{ id: 2 }], egogifts: [{ id: 3 }],
    skills: { 22: { name: '技能' } }, passives: { 42: {} }, meta: {}
  }
}

test('source date belongs to upstream HEAD, never the checkout or a parent repository', t => {
  const cwd = fixture(t)
  const git = (...args) => execFileSync('git', args, { cwd, env: { ...process.env, GIT_COMMITTER_DATE: '2024-03-01T12:00:00+08:00' } })
  git('init', '-q')
  git('-c', 'user.name=test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture', '--allow-empty')
  assert.equal(sourceDate(cwd), '2024-03-01')
  fs.mkdirSync(path.join(cwd, 'non-git'))
  assert.equal(sourceDate(path.join(cwd, 'non-git')), null)
})

test('new IDs are scoped by category, paginated, and published only with valid snapshots', t => {
  const out = path.join(fixture(t), 'data')
  const read = () => JSON.parse(fs.readFileSync(path.join(out, 'meta.json'), 'utf8'))
  const data = sample()
  publishSnapshot(out, data)
  assert.equal(read().additions, null)
  data.personalities[0].name = '改名'
  for (let id = 2; id <= 12; id++) data.personalities.push({ id, name: '新' + id })
  publishSnapshot(out, data)
  data.meta = read()
  assert.equal(data.meta.additions.personalities.length, 11)
  assert.match(additionsReport(data), /#limbus新增 2/)
  assert.doesNotMatch(additionsReport(data), /改名/)
  assert.match(additionsReport(data, 2), /新12/)
  assert.throws(() => publishSnapshot(out, { ...data, enemies: [] }))
  assert.deepEqual(read(), data.meta)
  publishSnapshot(out, data)
  assert.match(additionsReport({ ...data, meta: read() }), /没有新增/)
})

test('maintenance commands register with normal prefixes and report missing skill names and local coverage', () => {
  const app = new LimbusUpdate()
  for (const msg of ['#limbus新增', '#limbus新增 第2页', '/limbus自检']) {
    assert.ok(app.rule.some(r => new RegExp(r.reg).test(msg)))
  }
  const result = checkReport(sample(), (id, kind) => kind === 'normal')
  assert.match(result, /技能缺名：1 条/)
  assert.match(result, /普通 1\/1 · 同步 0\/1/)
})

test('art partial failure and timeout are distinct from a failed data update', async () => {
  const stdout = JSON.stringify({ downloaded: 12, existed: 20, failed: 4 })
  assert.match(await updateArt(async () => { throw Object.assign(new Error(), { code: 2, stdout }) }), /已下载 12 · 已有 20 · 失败 4/)
  assert.match(await updateArt(async () => { throw new Error('timeout') }), /图鉴数据已保存/)
})

test('minus coin operation normalizes the scale sign once', () => {
  assert.equal(coinPower({ scale: 3, operationType: 'Minus' }), -3)
  assert.equal(coinPower({ scale: -3, operationType: 'MINUS' }), -3)
  assert.equal(coinPower({ scale: 4 }), 4)
  assert.equal(coinPower(undefined), null)
})
