"""AstrBot adapter. Install the built ZIP with its offline Node.js 20+ core."""

import asyncio
import hashlib
import json
import re
import sqlite3
from collections import OrderedDict
from contextlib import closing
from pathlib import Path
from time import monotonic

from astrbot.api import logger
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.star import Context, Star


def _favorite_directory():
    try:
        from astrbot.api.star import StarTools
    except ImportError:
        directory = Path.home() / ".astrbot" / "astrbot_plugin_limbus"
    else:
        directory = Path(StarTools.get_data_dir("astrbot_plugin_limbus"))
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    return directory


def _favorite_store(key, action="list", ident=None):
    try:
        directory = _favorite_directory()
    except OSError as exc:
        # A missing or unwritable store is unrelated to the Node executable.
        raise sqlite3.OperationalError("Favorite directory unavailable") from exc
    owner = hashlib.sha256(json.dumps(key).encode()).hexdigest()
    with closing(sqlite3.connect(directory / "favorites.sqlite3", timeout=2)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS saved(owner TEXT, id INTEGER, UNIQUE(owner,id))")
        if action == "remove":
            return db.execute("DELETE FROM saved WHERE owner=? AND id=?", (owner, ident)).rowcount
        if action == "add":
            db.execute("BEGIN IMMEDIATE")
        ids = [row[0] for row in db.execute("SELECT id FROM saved WHERE owner=? ORDER BY rowid DESC", (owner,))]
        if action == "list":
            return ids
        if ident in ids:
            return "已在收藏中"
        if len(ids) >= 500:
            return "收藏已满（500 条）"
        db.execute("INSERT INTO saved VALUES (?,?)", (owner, ident))
        return "已收藏"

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

    async def _favorites(self, query, key):
        if not key:
            return "无法确认用户身份，收藏不可用。"
        match = re.fullmatch(r"(人格收藏|取消收藏)\s*([1-9][0-9]{0,8})", query)
        if not match:
            return "用法：人格收藏 10101、取消收藏 10101、人格收藏 第2页"
        ident = int(match[2])
        if match[1] == "取消收藏":
            removed = await asyncio.to_thread(_favorite_store, key, "remove", ident)
            message = ("已取消收藏" if removed else "未收藏") + f" · ID {ident}"
        else:
            result = await self._exchange({"favorites": [ident]})
            if not result.get("ok"):
                return result.get("error") or "查询失败"
            if not result.get("name"):
                return "未找到该人格 ID"
            status = await asyncio.to_thread(_favorite_store, key, "add", ident)
            message = f"{status} · {result['name']}（ID {ident}）"
        if key in self._sessions and self._sessions[key][1].get("favorites"):
            self._sessions.pop(key)
        return message

    async def _query(self, query, key):
        now = monotonic()
        while self._sessions and next(iter(self._sessions.values()))[0] <= now:
            self._sessions.popitem(last=False)
        request = {"command": query}
        saved = re.fullmatch(r"人格收藏(?:\s*第([1-9][0-9]{0,2})页)?", query)
        if saved:
            if not key:
                return "无法确认用户身份，收藏不可用。"
            request = {"favorites": await asyncio.to_thread(_favorite_store, key), "page": int(saved[1] or 1)}
        elif query.startswith(("人格收藏", "取消收藏")):
            return await self._favorites(query, key)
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
                if cursor.get("favorites"):
                    request = {"favoriteDetail": cursor["ids"][index]}
            else:
                page = cursor["page"] + (1 if query == "下一页" else -1)
                if not 1 <= page <= cursor["pages"]:
                    return "已到最后一页。" if page > 1 else "已是第一页。"
                request = {"kind": cursor["kind"], "query": cursor["query"], "page": page}
                if cursor.get("favorites"):
                    request = {"favorites": await asyncio.to_thread(_favorite_store, key), "page": page}
            request["revision"] = cursor.get("revision")
        payload = await self._exchange(request)
        if payload.get("expired"):
            self._sessions.pop(key, None)
        if not payload.get("ok"):
            return payload.get("error") or "查询失败"
        message = payload.get("text") or "图鉴返回了空结果"
        advanced = re.match(
            r"^[#/]?(?:(?:limbus|边狱|巴士)\s*)?\s*(?:人格排行|人格筛选|饰品筛选|e\.?g\.?o筛选)",
            query, flags=re.I,
        )
        if key and (payload.get("directDetail") or advanced):
            self._sessions.pop(key, None)
        if "cursor" in payload and key:
            self._sessions.pop(key, None)
            if payload["cursor"]["ids"]:
                self._sessions[key] = (monotonic() + 300, payload["cursor"])
                if len(self._sessions) > 512:
                    self._sessions.popitem(last=False)
                message += "\n5 分钟内：/limbus 下一页、/limbus 上一页、/limbus 1 查看本页第 1 项。"
        if query.lower() in ("帮助", "help"):
            message += "\n本会话收藏：/limbus 人格收藏 10101、/limbus 人格收藏、/limbus 取消收藏 10101。"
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
        except sqlite3.Error as exc:
            logger.error(f"Limbus 收藏数据库异常: {type(exc).__name__}")
            message = "收藏读写失败，请检查插件数据目录。"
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
