"""Kanallarga joylash: navbat, interval, tanaffuslar, yopilgan vakansiyalar va reklama."""
from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, time as dtime
from urllib.parse import quote

from aiogram import Bot
from aiogram.exceptions import (TelegramBadRequest, TelegramForbiddenError, TelegramNotFound,
                                TelegramRetryAfter)
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .config import Config
from .db import DB, now
from .formatter import CAPTION_LIMIT, TEXT_LIMIT, render
from .notifier import Notifier

log = logging.getLogger(__name__)


def parse_hm(s: str) -> dtime:
    h, m = s.split(":")
    return dtime(int(h), int(m))


def in_window(t: dtime, start: dtime, end: dtime) -> bool:
    if start <= end:
        return start <= t < end
    return t >= start or t < end  # yarim tundan o'tadigan oraliq


def post_link(channel: dict, message_id: int) -> str:
    if channel.get("username"):
        return f"https://t.me/{channel['username']}/{message_id}"
    return f"https://t.me/c/{str(channel['chat_id']).removeprefix('-100')}/{message_id}"


class Publisher:
    def __init__(self, db: DB, bot: Bot, cfg: Config, notify: Notifier):
        self.db = db
        self.bot = bot
        self.cfg = cfg
        self.notify = notify
        self.flood_until = 0.0

    def local_now(self) -> datetime:
        return datetime.now(self.cfg.tz)

    def pause_reason(self) -> str | None:
        if self.db.get("paused"):
            return "Tizim to'xtatilgan"
        t = self.local_now()
        if in_window(t.time(), parse_hm(self.db.get("night_start")), parse_hm(self.db.get("night_end"))):
            return "Tungi tanaffus"
        if self.db.get("juma_enabled") and t.weekday() == 4 and in_window(
                t.time(), parse_hm(self.db.get("juma_start")), parse_hm(self.db.get("juma_end"))):
            return "Juma tanaffusi"
        return None

    async def holiday_hold(self) -> bool:
        """Bayram kuni tabrik chiqmaguncha oddiy postlar kutib turadi."""
        if not self.db.get("holidays_enabled"):
            return False
        today = self.local_now().date().isoformat()
        row = await self.db.fetchone("SELECT posted FROM holidays WHERE date=?", (today,))
        return bool(row and not row["posted"])

    # ------------------------------------------------------------------ tugmalar
    def markup(self, link: str | None, extra: list[list[dict]] | None = None) -> InlineKeyboardMarkup | None:
        rows: list[list[InlineKeyboardButton]] = []
        for row in (extra if extra is not None else self.db.get("buttons")) or []:
            btns = []
            for b in row:
                url = b.get("url") or ""
                if url == "{share}":
                    if not link:
                        continue
                    url = "https://t.me/share/url?url=" + quote(link, safe="")
                if url:
                    btns.append(InlineKeyboardButton(text=b["text"], url=url))
            if btns:
                rows.append(btns)
        return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None

    # ------------------------------------------------------------------ joylash sikli
    async def run(self) -> None:
        while True:
            try:
                await self.tick()
            except Exception:  # noqa: BLE001
                log.exception("Joylash siklida xato")
            await asyncio.sleep(5)

    async def tick(self) -> None:
        if now() < self.flood_until or self.pause_reason() or await self.holiday_hold():
            return
        general = self.db.get("general_channel_id")
        channels = await self.db.fetchall("SELECT * FROM channels WHERE active=1 AND bot_ok=1")
        for ch in channels:
            ch = dict(ch)
            default = self.db.get("interval_general_sec") if ch["chat_id"] == general else self.db.get("interval_region_sec")
            interval = ch["interval_sec"] or int(default)
            if ch["last_post_at"] and now() - ch["last_post_at"] < interval:
                continue
            if ch["daily_limit"]:
                start = int(self.local_now().replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
                cnt = await self.db.fetchone(
                    "SELECT COUNT(*) AS c FROM publications WHERE channel_id=? AND published_at>=?",
                    (ch["chat_id"], start))
                if cnt["c"] >= ch["daily_limit"]:
                    continue
            item = await self.db.fetchone(
                "SELECT q.id, q.post_id FROM queue q JOIN posts p ON p.id=q.post_id "
                "WHERE q.channel_id=? AND p.status='queued' ORDER BY q.priority DESC, q.id LIMIT 1",
                (ch["chat_id"],))
            if not item:
                continue
            await self.publish(item["id"], item["post_id"], ch)

    async def publish(self, queue_id: int, post_id: int, ch: dict) -> None:
        post = await self.db.fetchone("SELECT * FROM posts WHERE id=?", (post_id,))
        data = json.loads(post["data_json"])
        signature = ch["signature"] or self.db.get("signature") or ""
        image = ch["image_file_id"] or self.db.get("image_file_id")
        limit = CAPTION_LIMIT if image else TEXT_LIMIT
        text = render(data, post["region"], signature, salary_tag=data.get("salary_tag"), limit=limit)
        try:
            if image:
                msg = await self.bot.send_photo(ch["chat_id"], image, caption=text, reply_markup=self.markup(None))
            else:
                msg = await self.bot.send_message(ch["chat_id"], text, reply_markup=self.markup(None),
                                                  disable_web_page_preview=True)
        except TelegramRetryAfter as e:
            self.flood_until = now() + e.retry_after + 1
            await self.notify(f"⏳ Telegram cheklovi: {e.retry_after} soniya kutilmoqda.", "flood", 1800)
            return
        except (TelegramForbiddenError, TelegramNotFound) as e:
            await self.db.execute("UPDATE channels SET bot_ok=0 WHERE chat_id=?", (ch["chat_id"],))
            await self.notify(f"⚠️ Bot «{ch['title']}» kanalida post joylay olmayapti: {e.message}\n"
                              "Botni kanalga qayta admin qiling.", f"forbidden:{ch['chat_id']}")
            return
        except TelegramBadRequest as e:
            log.warning("Post %s joylanmadi: %s", post_id, e)
            await self.db.execute("DELETE FROM queue WHERE id=?", (queue_id,))
            await self.notify(f"⚠️ Post #{post_id} «{ch['title']}» kanaliga joylanmadi: {e.message}", "badreq", 600)
            return
        link = post_link(ch, msg.message_id)
        mk = self.markup(link)
        if mk and any(b.get("url") == "{share}" for row in self.db.get("buttons") for b in row):
            try:
                await self.bot.edit_message_reply_markup(chat_id=ch["chat_id"], message_id=msg.message_id,
                                                         reply_markup=mk)
            except TelegramBadRequest:
                pass
        await self.db.execute(
            "INSERT INTO publications(post_id, channel_id, message_id, region, profession, published_at, has_photo) "
            "VALUES(?,?,?,?,?,?,?)",
            (post_id, ch["chat_id"], msg.message_id, post["region"], post["profession"], now(), 1 if image else 0))
        await self.db.execute("DELETE FROM queue WHERE id=?", (queue_id,))
        await self.db.execute("UPDATE channels SET last_post_at=? WHERE chat_id=?", (now(), ch["chat_id"]))
        left = await self.db.fetchone("SELECT COUNT(*) AS c FROM queue WHERE post_id=?", (post_id,))
        if left["c"] == 0:
            await self.db.execute("UPDATE posts SET status='published' WHERE id=?", (post_id,))
        await self.db.event("published", post["region"], post["source_chat_id"], ch["chat_id"])

    # ------------------------------------------------------------------ hamkor post o'zgarishlari
    async def _edit_publication(self, pub, text: str) -> None:
        ch = await self.db.fetchone("SELECT * FROM channels WHERE chat_id=?", (pub["channel_id"],))
        link = post_link(dict(ch), pub["message_id"]) if ch else None
        try:
            if pub["has_photo"]:
                await self.bot.edit_message_caption(chat_id=pub["channel_id"], message_id=pub["message_id"],
                                                    caption=text, reply_markup=self.markup(link))
            else:
                await self.bot.edit_message_text(text, chat_id=pub["channel_id"], message_id=pub["message_id"],
                                                 reply_markup=self.markup(link), disable_web_page_preview=True)
        except TelegramRetryAfter as e:
            await asyncio.sleep(e.retry_after + 1)
        except TelegramBadRequest as e:
            if "not modified" not in str(e):
                log.warning("Post tahrirlanmadi: %s", e)

    async def _render_for(self, pub, post, data: dict, closed: bool) -> str:
        ch = await self.db.fetchone("SELECT signature FROM channels WHERE chat_id=?", (pub["channel_id"],))
        signature = (ch["signature"] if ch else None) or self.db.get("signature") or ""
        limit = CAPTION_LIMIT if pub["has_photo"] else TEXT_LIMIT
        return render(data, post["region"], signature, closed=closed, salary_tag=data.get("salary_tag"), limit=limit)

    async def on_source_deleted(self, src_chat: int, msg_ids: list[int]) -> None:
        for mid in msg_ids:
            post = await self.db.fetchone(
                "SELECT * FROM posts WHERE source_chat_id=? AND source_msg_id=?", (src_chat, mid))
            if not post or post["status"] not in ("queued", "published", "unrouted"):
                continue
            await self.db.execute("DELETE FROM queue WHERE post_id=?", (post["id"],))
            await self.db.execute("UPDATE posts SET status='closed' WHERE id=?", (post["id"],))
            await self.db.event("closed", post["region"], src_chat)
            if not post["data_json"]:
                continue
            data = json.loads(post["data_json"])
            pubs = await self.db.fetchall("SELECT * FROM publications WHERE post_id=? AND closed=0", (post["id"],))
            for pub in pubs:
                await self._edit_publication(pub, await self._render_for(pub, post, data, closed=True))
                await self.db.execute("UPDATE publications SET closed=1 WHERE id=?", (pub["id"],))
                await asyncio.sleep(1)

    async def on_source_edited(self, src_chat: int, msg_id: int, text: str, processor) -> None:
        post = await self.db.fetchone(
            "SELECT * FROM posts WHERE source_chat_id=? AND source_msg_id=?", (src_chat, msg_id))
        if not post or post["status"] not in ("queued", "published"):
            return
        from . import filters as F
        if F.text_hash(text) == post["text_hash"]:
            return
        if await processor.check_text(text):
            return  # yangi matn filtrdan o'tmasa, eski variant qoladi
        source_usernames = await processor._source_usernames()
        data, bad = await processor.analyze(text, post["region"], source_usernames)
        if bad or not data:
            return
        old = json.loads(post["data_json"]) if post["data_json"] else {}
        data["salary_tag"] = F.salary_tag(data.get("salary_min"), data.get("salary_max"), data.get("salary_currency"),
                                          data.get("salary_period"), float(self.db.get("usd_rate")))
        data.setdefault("region_guess", old.get("region_guess"))
        await self.db.execute("UPDATE posts SET data_json=?, raw_text=?, text_hash=? WHERE id=?",
                              (json.dumps(data, ensure_ascii=False), text, F.text_hash(text), post["id"]))
        pubs = await self.db.fetchall("SELECT * FROM publications WHERE post_id=? AND closed=0", (post["id"],))
        for pub in pubs:
            await self._edit_publication(pub, await self._render_for(pub, post, data, closed=False))
            await asyncio.sleep(1)
