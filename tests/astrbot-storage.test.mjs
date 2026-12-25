import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('AstrBot identifies inaccessible favorite storage and recovers after correction', t => {
  const cwd = fileURLToPath(new URL('../', import.meta.url))
  const win = process.platform === 'win32'
  const python = win ? 'py' : 'python3'
  const args = win ? ['-3'] : []
  if (spawnSync(python, [...args, '--version']).status !== 0) return t.skip('Python unavailable')
  const code = `
import asyncio, pathlib, runpy, sys, tempfile, types
for name in ['astrbot', 'astrbot.api', 'astrbot.api.event', 'astrbot.api.star']:
    sys.modules[name] = types.ModuleType(name)
sys.modules['astrbot.api'].logger = types.SimpleNamespace(error=print)
sys.modules['astrbot.api.event'].filter = types.SimpleNamespace(command=lambda name: lambda fn: fn)
sys.modules['astrbot.api.event'].AstrMessageEvent = object
star = sys.modules['astrbot.api.star']
star.Star = type('Star', (), {'__init__': lambda self, ctx: None})
star.Context = object
main = pathlib.Path('adapters/astrbot/main.py')
Plugin = runpy.run_path(str(main if main.exists() else 'main.py'))['LimbusPlugin']
class Event:
    unified_msg_origin = 'room'
    def get_sender_id(self): return 'user'
    def get_message_str(self): return '/limbus 人格收藏'
    def plain_result(self, message): return message

async def run(root):
    plugin = Plugin(None)
    plugin._root = pathlib.Path.cwd()
    async def query():
        return [text async for text in plugin.limbus(Event())][0]
    try:
        folder = root / 'blocked'
        folder.touch()
        star.StarTools = types.SimpleNamespace(get_data_dir=lambda name: folder)
        reply = await query()
        assert '收藏读写失败' in reply and str(folder) not in reply, reply
        star.StarTools = types.SimpleNamespace(get_data_dir=lambda name: root / name)
        assert '暂无收藏' in await query()
    finally:
        await plugin.terminate()
with tempfile.TemporaryDirectory() as tmp:
    asyncio.run(run(pathlib.Path(tmp)))
`
  const run = spawnSync(python, [...args, '-B', '-X', 'utf8', '-c', code], { cwd, encoding: 'utf8', timeout: 30000 })
  assert.equal(run.status, 0, run.stderr + run.stdout)
})
