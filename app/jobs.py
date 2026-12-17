"""Rejalashtirilgan ishlar: reklama, bayramlar, qidiruv posti, hisobot, zaxira, statistika va tozalash."""
from __future__ import annotations

import asyncio
import json
import logging
import shutil
from datetime import date, datetime, timedelta

import aiohttp
from aiogram import Bot
from aiogram.exceptions import TelegramBadRequest, TelegramRetryAfter
from aiogram.types import FSInputFile
from hijridate import Gregorian, Hijri

from .config import Config
from .db import DB, now
from .notifier import Notifier
from .processor import REASONS
from .publisher import Publisher, parse_hm
from .regions import REGION_BY_SLUG
from .userbot import UserBot

log = logging.getLogger(__name__)

HOLIDAYS = {
    "ramazon_boshi": ("Ramazon oyining boshlanishi", 9, 1),
    "ramazon_hayiti": ("Ramazon hayiti", 10, 1),
    "qurbon_hayiti": ("Qurbon hayiti", 12, 10),
}
SALARY_TAGS = "#3mlngacha #3_5mln #5_10mln #10mlndan"


class Jobs:
    def __init__(self, db: DB, bot: Bot, cfg: Config, notify: Notifier, publisher: Publisher, userbot: UserBot):
        self.db = db
        self.bot = bot
        self.cfg = cfg
        self.notify = notify
        self.publisher = publisher
        self.userbot = userbot

    def local_now(self) -> datetime:
        return datetime.now(self.cfg.tz)

    async def _due_daily(self, name: str, at: str) -> bool:
        """Kuniga bir marta, belgilangan vaqtdan keyin bajariladigan ish."""
        t = self.local_now()
        if t.time() < parse_hm(at):
            return False
        key = f"job_{name}"
        if self.db.get(key) == t.date().isoformat():
            return False
        await self.db.set(key, t.date().isoformat())
        return True

    async def run(self) -> None:
        tick = 0
        while True:
            for name, fn, every in (
                ("ads", self.ads, 1),
                ("holidays", self.holidays, 2),
                ("search", self.search_posts, 2),
                ("report", self.daily_report, 2),
                ("backup", self.backup, 2),
                ("expire", self.expire, 10),
                ("joins", self.userbot.join_pending, 20),
                ("views", self.update_views, 360),
                ("health", self.health, 10),
                ("purge", self.purge, 720),
                ("usd", self.usd_rate, 720),
            ):
                if tick % every == 0:
                    try:
                        await fn()
                    except Exception:  # noqa: BLE001
                        log.exception("Ish bajarilmadi: %s", name)
            tick += 1
            await asyncio.sleep(30)

    # ------------------------------------------------------------------ reklama
    async def ads(self) -> None:
        rows = await self.db.fetchall("SELECT * FROM ads WHERE status='scheduled' AND start_at<=?", (now(),))
        for ad in rows:
            await self.db.execute("UPDATE ads SET status='running' WHERE id=?", (ad["id"],))
            buttons = json.loads(ad["buttons_json"] or "[]")
            for ch_id in json.loads(ad["channels_json"]):
                try:
                    res = await self.bot.copy_message(ch_id, ad["from_chat_id"], ad["from_message_id"],
                                                      reply_markup=self.publisher.markup(None, buttons))
                    pinned = 0
                    if ad["pin_hours"]:
                        try:
                            await self.bot.pin_chat_message(ch_id, res.message_id, disable_notification=True)
                            pinned = 1
                        except TelegramBadRequest as e:
                            await self.notify(f"⚠️ Reklama #{ad['id']} pin qilinmadi: {e.message}")
                    await self.db.execute(
                        "INSERT OR REPLACE INTO ad_publications(ad_id, channel_id, message_id, published_at, pinned) "
                        "VALUES(?,?,?,?,?)", (ad["id"], ch_id, res.message_id, now(), pinned))
                except TelegramRetryAfter as e:
                    await asyncio.sleep(e.retry_after + 1)
                except Exception as e:  # noqa: BLE001
                    await self.notify(f"⚠️ Reklama #{ad['id']} kanalga ({ch_id}) chiqmadi: {e}")
                await asyncio.sleep(1)
            await self.notify(f"📢 Reklama #{ad['id']} «{ad['title']}» joylandi.")
        # pinni olib tashlash va o'chirish
        running = await self.db.fetchall("SELECT * FROM ads WHERE status='running'")
        for ad in running:
            pubs = await self.db.fetchall("SELECT * FROM ad_publications WHERE ad_id=?", (ad["id"],))
            finished = True
            for p in pubs:
                age = now() - p["published_at"]
                if p["pinned"] and not p["unpinned"] and age >= ad["pin_hours"] * 3600:
                    try:
                        await self.bot.unpin_chat_message(p["channel_id"], message_id=p["message_id"])
                    except TelegramBadRequest:
                        pass
                    await self.db.execute("UPDATE ad_publications SET unpinned=1 WHERE ad_id=? AND channel_id=?",
                                          (ad["id"], p["channel_id"]))
                if ad["delete_hours"] and not p["deleted"]:
                    if age >= ad["delete_hours"] * 3600:
                        views = await self.userbot.get_views(p["channel_id"], [p["message_id"]])
                        try:
                            await self.bot.delete_message(p["channel_id"], p["message_id"])
                        except TelegramBadRequest as e:
                            await self.notify(f"⚠️ Reklama #{ad['id']} o'chirilmadi: {e.message}")
                        await self.db.execute(
                            "UPDATE ad_publications SET deleted=1, views=? WHERE ad_id=? AND channel_id=?",
                            (views.get(p["message_id"]), ad["id"], p["channel_id"]))
                    else:
                        finished = False
                if p["pinned"] and not p["unpinned"] and age < ad["pin_hours"] * 3600:
                    finished = False
            if not ad["delete_hours"] and now() - ad["start_at"] < 24 * 3600:
                finished = False
            if finished:
                await self.db.execute("UPDATE ads SET status='done' WHERE id=?", (ad["id"],))
                await self.notify(await self.ad_report(ad["id"]))

    async def ad_report(self, ad_id: int) -> str:
        ad = await self.db.fetchone("SELECT * FROM ads WHERE id=?", (ad_id,))
        pubs = await self.db.fetchall(
            "SELECT a.*, c.title, c.username FROM ad_publications a LEFT JOIN channels c ON c.chat_id=a.channel_id "
            "WHERE a.ad_id=?", (ad_id,))
        lines = [f"📊 <b>Reklama hisoboti #{ad_id}</b> — {ad['title']}", ""]
        total = 0
        for p in pubs:
            views = p["views"]
            if views is None and not p["deleted"]:
                views = (await self.userbot.get_views(p["channel_id"], [p["message_id"]], p["username"])).get(
                    p["message_id"])
            total += views or 0
            when = datetime.fromtimestamp(p["published_at"], self.cfg.tz).strftime("%d.%m %H:%M")
            lines.append(f"• {p['title']}: {when}, 👁 {views if views is not None else '—'}")
        lines += ["", f"Jami ko'rishlar: <b>{total}</b>"]
        return "\n".join(lines)

    # ------------------------------------------------------------------ bayramlar
    async def holidays(self) -> None:
        if not self.db.get("holidays_enabled"):
            return
        today = self.local_now().date()
        hy = Gregorian(today.year, today.month, today.day).to_hijri().year
        for key, (name, month, day) in HOLIDAYS.items():
            for y in (hy, hy + 1):
                try:
                    g = Hijri(y, month, day).to_gregorian()
                except Exception:  # noqa: BLE001
                    continue
                d = date(g.year, g.month, g.day)
                if today - timedelta(days=2) <= d <= today + timedelta(days=60):
                    await self.db.execute(
                        "INSERT OR IGNORE INTO holidays(key, year, date) VALUES(?,?,?)", (key, d.year, d.isoformat()))
        rows = await self.db.fetchall("SELECT * FROM holidays WHERE posted=0")
        for h in rows:
            d = date.fromisoformat(h["date"])
            name = HOLIDAYS[h["key"]][0]
            if not h["reminded"] and not h["confirmed"] and today >= d - timedelta(days=7):
                await self.db.execute("UPDATE holidays SET reminded=1 WHERE key=? AND year=?", (h["key"], h["year"]))
                from .admin.keyboards import holiday_kb
                for admin in self.notify.admin_ids():
                    await self.bot.send_message(
                        admin,
                        f"🌙 <b>{name}</b> hisob bo'yicha <b>{d.strftime('%d.%m.%Y')}</b> kuni.\n"
                        "O'zbekiston musulmonlari idorasi boshqa sana e'lon qilsa, tuzating. "
                        "Javob bermasangiz, tabrik shu sanada chiqadi.",
                        reply_markup=holiday_kb(h["key"], h["year"]))
            if d == today and self.local_now().time() >= parse_hm(self.db.get("holiday_post_time")):
                await self.post_holiday(h["key"])
                await self.db.execute("UPDATE holidays SET posted=1 WHERE key=? AND year=?", (h["key"], h["year"]))
            elif d < today:
                await self.db.execute("UPDATE holidays SET posted=1 WHERE key=? AND year=?", (h["key"], h["year"]))

    async def post_holiday(self, key: str) -> None:
        text = (self.db.get("holiday_texts") or {}).get(key)
        if not text:
            return
        image = self.db.get("holiday_image_file_id")
        channels = await self.db.fetchall("SELECT * FROM channels WHERE active=1 AND bot_ok=1")
        for ch in channels:
            sig = ch["signature"] or self.db.get("signature") or ""
            body = text + (f"\n\n{sig}" if sig else "")
            img = image or ch["image_file_id"] or self.db.get("image_file_id")
            try:
                if img:
                    await self.bot.send_photo(ch["chat_id"], img, caption=body[:1024])
                else:
                    await self.bot.send_message(ch["chat_id"], body)
            except Exception as e:  # noqa: BLE001
                log.warning("Tabrik joylanmadi: %s", e)
            await asyncio.sleep(1.5)
        await self.notify(f"🌙 Bayram tabrigi {len(channels)} ta kanalga joylandi.")

    # ------------------------------------------------------------------ haftalik qidiruv posti
    async def search_posts(self) -> None:
        t = self.local_now()
        if t.weekday() != int(self.db.get("search_post_weekday")):
            return
        if self.publisher.pause_reason():
            return
        if not await self._due_daily("search", self.db.get("search_post_time")):
            return
        since = now() - 30 * 86400
        general = self.db.get("general_channel_id")
        channels = await self.db.fetchall("SELECT * FROM channels WHERE active=1 AND bot_ok=1")
        for ch in channels:
            rows = await self.db.fetchall(
                "SELECT profession, COUNT(*) AS c FROM publications WHERE published_at>=? AND profession<>'' "
                + ("" if ch["chat_id"] == general else "AND channel_id=? ")
                + "GROUP BY profession ORDER BY c DESC LIMIT 20",
                (since,) if ch["chat_id"] == general else (since, ch["chat_id"]))
            from .filters import hashtag
            tags = [hashtag(r["profession"]) for r in rows]
            tags = [x for x in tags if x]
            if not tags:
                continue
            text = ("🔍 <b>Kasbingiz bo'yicha qidiring</b>\n\n" + " ".join(tags)
                    + f"\n\n💰 <b>Maosh bo'yicha:</b>\n{SALARY_TAGS}\n\n"
                      "Heshtegni bosing — shu turdagi barcha vakansiyalar chiqadi.")
            sig = ch["signature"] or self.db.get("signature") or ""
            if sig:
                text += "\n\n" + sig
            old = await self.db.fetchone("SELECT * FROM search_posts WHERE channel_id=?", (ch["chat_id"],))
            try:
                if old:
                    try:
                        await self.bot.edit_message_text(text, chat_id=ch["chat_id"], message_id=old["message_id"])
                        continue
                    except TelegramBadRequest as e:
                        if "not modified" in str(e):
                            continue
                msg = await self.bot.send_message(ch["chat_id"], text, disable_notification=True)
                await self.bot.pin_chat_message(ch["chat_id"], msg.message_id, disable_notification=True)
                await self.db.execute(
                    "INSERT OR REPLACE INTO search_posts(channel_id, message_id, posted_at) VALUES(?,?,?)",
                    (ch["chat_id"], msg.message_id, now()))
            except Exception as e:  # noqa: BLE001
                log.warning("Qidiruv posti joylanmadi: %s", e)
            await asyncio.sleep(1.5)

    # ------------------------------------------------------------------ kunlik hisobot
    async def stats_text(self, since: int, title: str) -> str:
        ev = await self.db.fetchall("SELECT kind, COUNT(*) AS c FROM events WHERE ts>=? GROUP BY kind", (since,))
        e = {r["kind"]: r["c"] for r in ev}
        reasons = await self.db.fetchall(
            "SELECT reason, COUNT(*) AS c FROM events WHERE ts>=? AND kind='rejected' GROUP BY reason ORDER BY c DESC",
            (since,))
        by_region = await self.db.fetchall(
            "SELECT region, COUNT(*) AS c FROM events WHERE ts>=? AND kind='published' GROUP BY region ORDER BY c DESC",
            (since,))
        queue = await self.db.fetchone("SELECT COUNT(*) AS c FROM queue")
        unrouted = await self.db.fetchone("SELECT COUNT(*) AS c FROM posts WHERE status='unrouted'")
        lines = [
            f"📊 <b>{title}</b>", "",
            f"📥 Kelgan postlar: <b>{e.get('received', 0)}</b>",
            f"✅ Joylashlar (kanallar bo'yicha): <b>{e.get('published', 0)}</b>",
            f"🚫 Rad etilgan: <b>{e.get('rejected', 0)}</b>",
            f"♻️ Takror: <b>{e.get('duplicate', 0)}</b>",
            f"❌ Yopilgan vakansiyalar: <b>{e.get('closed', 0)}</b>",
            f"⌛ Eskirib o'chirilgan: <b>{e.get('expired', 0)}</b>",
            f"📋 Navbatda: <b>{queue['c']}</b>",
        ]
        if unrouted["c"]:
            lines.append(f"⚠️ Kanalga ulanmagan viloyatlarda kutayotgan: <b>{unrouted['c']}</b>")
        if reasons:
            lines += ["", "<b>Rad etish sabablari:</b>"]
            lines += [f"• {REASONS.get(r['reason'], r['reason'])}: {r['c']}" for r in reasons]
        if by_region:
            lines += ["", "<b>Viloyatlar bo'yicha joylashlar:</b>"]
            lines += [f"• {REGION_BY_SLUG[r['region']].name if r['region'] in REGION_BY_SLUG else r['region']}: "
                      f"{r['c']}" for r in by_region]
        return "\n".join(lines)

    async def daily_report(self) -> None:
        if not await self._due_daily("report", self.db.get("report_time")):
            return
        start = int(self.local_now().replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
        text = await self.stats_text(start, "Kunlik hisobot — " + self.local_now().strftime("%d.%m.%Y"))
        days = int(self.db.get("silent_source_days"))
        silent = await self.db.fetchall(
            "SELECT title, username, region FROM sources WHERE active=1 AND joined=1 AND "
            "COALESCE(last_post_at, added_at) < ?", (now() - days * 86400,))
        if silent:
            text += f"\n\n🔕 <b>{days} kundan beri post chiqarmagan manbalar:</b>\n" + "\n".join(
                f"• {s['title'] or s['username']} ({REGION_BY_SLUG.get(s['region']).name if s['region'] in REGION_BY_SLUG else s['region']})"
                for s in silent[:30])
        await self.notify(text)
        # haftalik obunachilar soni (o'sishni ko'rsatish uchun)
        hist = self.db.get("subs_history") or {}
        if self.local_now().weekday() == 0 or not hist.get("week_ago"):
            counts = {}
            for ch in await self.db.fetchall("SELECT chat_id FROM channels WHERE active=1"):
                try:
                    counts[str(ch["chat_id"])] = await self.bot.get_chat_member_count(ch["chat_id"])
                except Exception:  # noqa: BLE001
                    pass
            await self.db.set("subs_history", {"week_ago": counts})

    # ------------------------------------------------------------------ zaxira nusxa
    async def backup(self) -> None:
        if not await self._due_daily("backup", self.db.get("backup_time")):
            return
        dest = self.cfg.data_dir / f"backup-{self.local_now().strftime('%Y%m%d')}.db"
        await self.db.backup_to(dest)
        for old in sorted(self.cfg.data_dir.glob("backup-*.db"))[:-7]:
            old.unlink(missing_ok=True)
        for admin in self.notify.admin_ids():
            try:
                await self.bot.send_document(admin, FSInputFile(dest), caption="💾 Kunlik zaxira nusxa")
            except Exception as e:  # noqa: BLE001
                log.warning("Zaxira yuborilmadi: %s", e)

    # ------------------------------------------------------------------ navbatni tozalash
    async def expire(self) -> None:
        ttl = now() - int(self.db.get("queue_ttl_hours")) * 3600
        rows = await self.db.fetchall(
            "SELECT DISTINCT p.id, p.region, p.source_chat_id FROM queue q JOIN posts p ON p.id=q.post_id "
            "WHERE p.created_at<?", (ttl,))
        for r in rows:
            await self.db.execute("DELETE FROM queue WHERE post_id=?", (r["id"],))
            pub = await self.db.fetchone("SELECT 1 FROM publications WHERE post_id=? LIMIT 1", (r["id"],))
            await self.db.execute("UPDATE posts SET status=? WHERE id=?", ("published" if pub else "expired", r["id"]))
            await self.db.event("expired", r["region"], r["source_chat_id"])
        await self.db.execute("UPDATE posts SET status='expired' WHERE status='unrouted' AND created_at<?", (ttl,))
        # ulanmagan viloyatlar haqida ogohlantirish
        rows = await self.db.fetchall(
            "SELECT region, COUNT(*) AS c FROM posts WHERE status='unrouted' GROUP BY region")
        for r in rows:
            name = REGION_BY_SLUG[r["region"]].name if r["region"] in REGION_BY_SLUG else r["region"]
            await self.notify(f"⚠️ <b>{name}</b> kanalga ulanmagan, {r['c']} ta post kutib turibdi.\n"
                              "🔀 Yo'naltirish bo'limida ulang.", f"unrouted:{r['region']}")

    async def purge(self) -> None:
        ttl = now() - int(self.db.get("rejected_ttl_days")) * 86400
        await self.db.execute("DELETE FROM posts WHERE status IN ('rejected','duplicate') AND created_at<?", (ttl,))
        await self.db.execute("UPDATE posts SET raw_text=NULL WHERE status IN ('expired','closed') AND created_at<?",
                              (ttl,))
        await self.db.execute("DELETE FROM events WHERE ts<?", (now() - 365 * 86400,))

    # ------------------------------------------------------------------ ko'rishlar soni
    async def update_views(self) -> None:
        since = now() - 7 * 86400
        chans = await self.db.fetchall(
            "SELECT DISTINCT p.channel_id, c.username FROM publications p JOIN channels c ON c.chat_id=p.channel_id "
            "WHERE p.published_at>=?", (since,))
        for ch in chans:
            rows = await self.db.fetchall(
                "SELECT id, message_id FROM publications WHERE channel_id=? AND published_at>=?",
                (ch["channel_id"], since))
            views = await self.userbot.get_views(ch["channel_id"], [r["message_id"] for r in rows], ch["username"])
            for r in rows:
                if r["message_id"] in views:
                    await self.db.execute("UPDATE publications SET views=? WHERE id=?", (views[r["message_id"]], r["id"]))

    # ------------------------------------------------------------------ holat nazorati
    async def health(self) -> None:
        if not await self.userbot.healthy():
            await self.notify("🚨 Userbot ulanmagan! Hamkor kanallardan postlar kelmayapti.\n"
                              "Ulash uchun botga /ulash deb yozing.", "ub_health", 3600)
        usage = shutil.disk_usage(self.cfg.data_dir)
        if usage.used / usage.total > 0.9:
            await self.notify("💽 Server xotirasi 90% dan ko'p to'lgan!", "disk", 86400)
        req = self.db.get("emergency_requested_at")
        if req and not self.db.get("emergency_active") and now() - req >= 48 * 3600:
            await self.db.set("emergency_active", True)
            await self.notify("🔐 Favqulodda rejim yoqildi: zaxira admin endi admin panelni boshqara oladi.")

    async def usd_rate(self) -> None:
        url = "https://cbu.uz/uz/arkhiv-kursov-valyut/json/USD/"
        try:
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as s:
                async with s.get(url) as r:
                    data = await r.json(content_type=None)
            rate = float(data[0]["Rate"])
            if 1000 < rate < 100000:
                await self.db.set("usd_rate", rate)
        except Exception as e:  # noqa: BLE001
            log.info("Dollar kursi olinmadi: %s", e)
