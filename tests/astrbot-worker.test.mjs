import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))

test('worker reuses a single stream and recovers from invalid input', () => {
  const input = ['invalid', '{"command":"人格 李箱"}', '{"command":"人格 10101"}', ''].join('\n')
  const run = spawnSync(process.execPath, ['core/worker.mjs'], { cwd, input, encoding: 'utf8', timeout: 10000 })
  assert.equal(run.status, 0, run.stderr)
  const [failure, list, detail] = run.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(failure.ok, false)
  assert.ok(list.cursor.ids.length)
  assert.match(detail.text, /ID 10101/)
})

test('AstrBot worker, isolated cursors, crash recovery, parallel replies and card fallback', t => {
  const win = process.platform === 'win32'
  const python = win ? 'py' : 'python3'
  const prefix = win ? ['-3'] : []
  if (spawnSync(python, [...prefix, '--version']).status !== 0) {
    t.skip('Python 3 not installed')
    return
  }
  const code = String.raw`
import asyncio, json, pathlib, re, runpy, shutil, sys, tempfile, types
for name in ['astrbot', 'astrbot.api', 'astrbot.api.event', 'astrbot.api.star']:
    sys.modules[name] = types.ModuleType(name)
sys.modules['astrbot.api'].logger = types.SimpleNamespace(error=print)
sys.modules['astrbot.api.event'].filter = types.SimpleNamespace(command=lambda name: lambda fn: fn)
sys.modules['astrbot.api.event'].AstrMessageEvent = object
class Star:
    def __init__(self, context): pass
sys.modules['astrbot.api.star'].Star = Star
sys.modules['astrbot.api.star'].Context = object
plugin_class = runpy.run_path('adapters/astrbot/main.py')['LimbusPlugin']
class Event:
    def __init__(self, query, user, room):
        self.query, self.user, self.unified_msg_origin = query, user, room
    def get_message_str(self): return '/limbus ' + self.query
    def get_sender_id(self): return self.user
    def plain_result(self, message): return message
    def image_result(self, url): return 'image:' + url
async def run():
    plugin = plugin_class(None)
    plugin._root = pathlib.Path.cwd()
    async def ask(query, user='A', room='a'):
        replies = [item async for item in plugin.limbus(Event(query, user, room))]
        assert len(replies) == 1
        return replies[0]
    try:
        assert '第 1/' in await ask('人格 李箱')
        first = next(iter(plugin._children))
        assert '没有有效列表' in await ask('1', user='B')
        assert '没有有效列表' in await ask('下一页', room='b')
        assert '第一页' in await ask('上一页')
        page = await ask('下一页')
        assert '第 2/' in page
        expected = re.search(r'ID \d+', page).group()
        assert expected in await ask('1')
        assert '当前页' in await ask('0')
        assert next(iter(plugin._children)) is first
        first.kill()
        await first.wait()
        assert '第 1/' in await ask('上一页')
        assert next(iter(plugin._children)) is not first
        ids = ['10101','10103','10104'] * 4
        replies = await asyncio.gather(*(ask('人格 ' + ident) for ident in ids))
        assert all('ID ' + ident in reply for ident, reply in zip(ids, replies))
        async def render(template, data):
            assert 'title | e' in template and '10101' in data['title']
            return 'card.png'
        plugin.html_render = render
        assert await ask('图片 人格 10101') == 'image:card.png'
        async def unavailable(*args): raise RuntimeError('no renderer')
        plugin.html_render = unavailable
        assert 'ID 10101' in await ask('图片 人格 10101')
        for cmd in ['人格排行 速度', '人格筛选 破裂', 'E.G.O筛选 HE', '饰品筛选 烧伤', '#边狱人格排行 速度', '人格 10101']:
            assert '第 1/' in await ask('人格 李箱', user='B')
            assert '第 1/' in await ask('人格 李箱')
            await ask(cmd)
            assert '没有有效列表' in await ask('下一页'), cmd
            assert '没有有效列表' in await ask('1'), cmd
            assert '第 2/' in await ask('下一页', user='B')
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            for folder in ['lib', 'core', 'resources/data']:
                shutil.copytree(plugin._root / folder, root / folder)
            records = root / 'resources/data/personalities.json'
            data = json.loads(records.read_text(encoding='utf8'))
            records.write_text(json.dumps(data[::-1]), encoding='utf8')
            await plugin._close()
            plugin._root = root
            assert '数据已变更' in await ask('1', user='B')
            assert '没有有效列表' in await ask('上一页', user='B')
            await plugin._close()
            plugin._root = pathlib.Path.cwd()
        await ask('人格 李箱')
        key = next(iter(plugin._sessions))
        plugin._sessions[key] = (0, plugin._sessions[key][1])
        assert '没有有效列表' in await ask('1')
    finally:
        await plugin.terminate()
    assert not plugin._children and not plugin._sessions
asyncio.run(run())
`
  const run = spawnSync(python, [...prefix, '-B', '-X', 'utf8', '-c', code], { cwd, encoding: 'utf8', timeout: 30000 })
  assert.equal(run.status, 0, run.stderr + run.stdout)
})
