import test from 'node:test'
import assert from 'node:assert/strict'
import { LimbusService, formatResult } from '../core/service.mjs'
const service = new LimbusService()
const run = q => formatResult(service.command(q))

test('weakness by ID and name agrees with enemy details and excludes missing data', () => {
  assert.match(run('弱点 黑檀女王的苹果'), /8001 · 黑檀女王的苹果/)
  assert.match(run('/limbus 弱点 8001'), /优先使用：打击 ×2/)
  assert.match(run('敌人 8001'), /打击 ×2/)
  assert.match(run('弱点 8002'), /未收录/)
  assert.match(run('弱点 800'), /没有匹配/)
  assert.match(run('ego 20101'), /消耗：暴怒 ×1 · 怠惰 ×3/)
})
test('homonymous parts require an ID and reverse lookup paginates', () => {
  assert.match(run('弱点 果实'), /共 3 条/)
  assert.match(run('弱点 800101'), /部位/)
  assert.match(run('弱点 打击 第2页'), /第 2\//)
  assert.equal(run('弱点 穿刺').replaceAll('穿刺','突刺'), run('弱点 突刺'))
  for (const line of run('弱点 打击').split('\n').slice(1,-1)) {
    assert.ok(service.db.getEnemy(line.split(' ')[0]).resist.some(r => r.type === 'HIT' && r.value > 1))
  }
})
