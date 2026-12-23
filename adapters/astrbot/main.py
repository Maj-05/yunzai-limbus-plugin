"""AstrBot adapter. Install the built ZIP with its offline Node.js 20+ core."""

import asyncio
import json
import re
from collections import OrderedDict
from pathlib import Path
from time import monotonic

from astrbot.api import logger
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.star import Context, Star

# Only an explicit 图片 request uses the host renderer (which may be remote).
_CARD = """
<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
body{margin:0;background:#161615;color:#f2e8cf;font:22px/1.55 sans-serif}
main{width:720px;padding:32px;border-left:8px solid #c55031}
header{font:700 16px monospace;letter-spacing:4px;color:#dfae5e}
h1{font-size:32px;border-bottom:2px solid #80633c;padding-bottom:14px}
section{white-space:pre-wrap;overflow-wrap:anywhere}
footer{margin-top:24px;color:#c9a975;font:15px monospace}
</style><main><header>LIMBUS &nbsp; // &nbsp; ARCHIVE</header>
<h1>{{ title | e }}</h1><section>{{ body | e }}</section>
<footer>LC &nbsp; / &nbsp; LOCAL DATABASE &nbsp; + &nbsp; ASTRBOT</footer></main></html>
"""


class LimbusPlugin(Star):
    def __init__(self, context: Context):
        super().__init__(context)
        # The lock spans one request and its reply, never rendering or delivery.
        self._lock = asyncio.Lock()
        self._renders = asyncio.Semaphore(2)
        self._children = set()
        self._stopping = False
        self._root = Path(__file__).resolve().parent
        self._sessions = OrderedDict()

    async def _close(self):
        for child in tuple(self._children):
            if child.returncode is None:
                try:
                    child.kill()
                except ProcessLookupError:
                    pass
            await child.communicate()
            self._children.discard(child)

    async def _exchange(self, request):
        line = json.dumps(request, ensure_ascii=False).encode("utf-8") + b"\n"
        for attempt in range(2):
            if self._stopping:
                raise ConnectionError("插件正在退出")
            child = next(iter(self._children), None)
            if child is None or child.returncode is not None:
                await self._close()
                child = await asyncio.create_subprocess_exec(
                    "node", str(self._root / "core" / "worker.mjs"),
                    cwd=str(self._root), stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
                    limit=1024 * 1024,
                )
                self._children.add(child)
            try:
                child.stdin.write(line)
                await child.stdin.drain()
                reply = await asyncio.wait_for(child.stdout.readline(), timeout=10)
                if not reply:
                    raise ConnectionError("图鉴进程已退出")
                return json.loads(reply)
            except (ConnectionError, ValueError):
                await self._close()
                if attempt:
                    raise
            except (asyncio.CancelledError, OSError, asyncio.TimeoutError):
                # Never let a late reply leak into the next user's request.
                await self._close()
                raise

    async def _query(self, query, key):
        now = monotonic()
        while self._sessions and next(iter(self._sessions.values()))[0] <= now:
            self._sessions.popitem(last=False)
        request = {"command": query}
        number = re.fullmatch(r"(?:选|序号)?\s*([0-9]{1,4})", query)
        if number or query in ("上一页", "下一页"):
            if key not in self._sessions:
                return "没有有效列表，请先发送 /limbus 人格 李箱 等查询。"
            cursor = self._sessions[key][1]
            if number:
                index = int(number[1]) - 1
                if not 0 <= index < len(cursor["ids"]):
                    return "请输入当前页显示的序号。"
                request = {"kind": cursor["kind"], "query": str(cursor["ids"][index])}
            else:
                page = cursor["page"] + (1 if query == "下一页" else -1)
                if not 1 <= page <= cursor["pages"]:
                    return "已到最后一页。" if page > 1 else "已是第一页。"
                request = {"kind": cursor["kind"], "query": cursor["query"], "page": page}

        payload = await self._exchange(request)
        if not payload.get("ok"):
            return payload.get("error") or "查询失败"
        message = payload.get("text") or "图鉴返回了空结果"
        if "cursor" in payload and key:
            self._sessions.pop(key, None)
            if payload["cursor"]["ids"]:
                self._sessions[key] = (monotonic() + 300, payload["cursor"])
                if len(self._sessions) > 512:
                    self._sessions.popitem(last=False)
                message += "\n5 分钟内：/limbus 下一页、/limbus 上一页、/limbus 1 查看本页第 1 项。"
        if query.lower() in ("帮助", "help"):
            message += "\n图片卡片：/limbus 图片 人格 10101（使用 AstrBot 配置的渲染服务）。"
        return message[:16000]

    async def _render(self, message):
        title, _, body = message.partition("\n")
        async with self._renders:
            return await self.html_render(_CARD, {"title": title, "body": body})

    @filter.command("limbus")
    async def limbus(self, event: AstrMessageEvent):
        """离线图鉴：/limbus 人格 李箱、/limbus 下一页、/limbus 1、/limbus 图片 人格 10101。"""
        if self._stopping:
            return
        query = re.split("limbus", event.get_message_str(), 1, flags=re.I)[-1].strip()
        image = query.startswith("图片")
        query = (query[2:].strip() if image else query) or "帮助"
        if len(query) > 512:
            yield event.plain_result("查询过长，请限制在 512 字以内")
            return

        origin = getattr(event, "unified_msg_origin", None)
        sender = getattr(event, "get_sender_id", lambda: None)()
        group = getattr(event, "get_group_id", lambda: None)()
        key = (origin, group, sender) if origin and sender else None
        try:
            await asyncio.wait_for(self._lock.acquire(), timeout=3)
            try:
                if self._stopping:
                    return
                message = await self._query(query, key)
            finally:
                self._lock.release()
        except FileNotFoundError:
            message = "未找到 Node.js，请在 AstrBot 运行环境安装 Node.js 20 或更新版本"
        except asyncio.TimeoutError:
            message = "图鉴繁忙或查询超时，请稍后重试"
        except (OSError, ValueError) as exc:
            logger.error(f"Limbus 查询失败: {exc}")
            message = "图鉴加载失败，请检查完整安装包和日志"
        if self._stopping:
            return
        if image and len(message) <= 2400 and message.count("\n") <= 65:
            try:
                url = await asyncio.wait_for(self._render(message), timeout=12)
                if url:
                    yield event.image_result(url)
                    return
            except Exception as exc:
                logger.error(f"Limbus 图片渲染不可用，改用文本: {type(exc).__name__}")
        yield event.plain_result(message)

    async def terminate(self):
        self._stopping = True
        async with self._lock:
            await self._close()
            self._sessions.clear()
