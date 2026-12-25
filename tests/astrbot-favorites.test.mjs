import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('AstrBot favorites persist by sender + room and support list cursors', t => {
  const cwd = fileURLToPath(new URL('../', import.meta.url))
  const win = process.platform === 'win32'
  const python = win ? 'py' : 'python3'
  const prefix = win ? ['-3'] : []
  if (spawnSync(python, [...prefix, '--version']).status !== 0) return t.skip('Python unavailable')
  const code = `
import asyncio, pathlib, runpy, sys, tempfile, types
for name in ['astrbot', 'astrbot.api', 'astrbot.api.event', 'astrbot.api.star']:
    sys.modules[name] = types.ModuleType(name)
sys.modules['astrbot.api'].logger = types.SimpleNamespace(error=print)
sys.modules['astrbot.api.event'].filter = types.SimpleNamespace(command=lambda name: lambda fn: fn)
sys.modules['astrbot.api.event'].AstrMessageEvent = object
class Star:
    def __init__(self, context): pass
star = sys.modules['astrbot.api.star']
star.Star = Star
star.Context = object
main = pathlib.Path('adapters/astrbot/main.py')
Plugin = runpy.run_path(str(main if main.exists() else 'main.py'))['LimbusPlugin']
async def run():
    key = ('origin', 'room', 'A')
    p = Plugin(None)
    p._root = pathlib.Path.cwd()
    try:
        assert '无法确认' in await p._query('人格收藏', None)
        assert '未找到' in await p._query('人格收藏 101', key)
        for n in range(10101, 10110):
            assert '已收藏' in await p._query('人格收藏 ' + str(n), key)
        assert '已在收藏中' in await p._query('人格收藏 10101', key)
        assert '暂无收藏' in await p._query('人格收藏', ('origin', 'room', 'B'))
        assert '暂无收藏' in await p._query('人格收藏', ('origin', 'another', 'A'))
    finally:
        await p.terminate()
    p = Plugin(None)
    p._root = pathlib.Path.cwd()
    try:
        assert '共 9 条' in await p._query('人格收藏', key)
        assert '第 2/2' in await p._query('下一页', key)
        assert 'ID 10101' in await p._query('1', key)
        assert '已取消收藏' in await p._query('取消收藏 10101', key)
        assert '没有有效列表' in await p._query('1', key)
        assert '共 8 条' in await p._query('人格收藏 第2页', key)
    finally:
        await p.terminate()
with tempfile.TemporaryDirectory() as tmp:
    star.StarTools = types.SimpleNamespace(get_data_dir=lambda name: pathlib.Path(tmp) / name)
    asyncio.run(run())
`
  const run = spawnSync(python, [...prefix, '-B', '-X', 'utf8', '-c', code], { cwd, encoding: 'utf8', timeout: 30000 })
  assert.equal(run.status, 0, run.stderr + run.stdout)
})
