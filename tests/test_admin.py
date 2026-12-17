"""Admin panel menyularini soxta Telegram sessiyasi orqali sinash."""
from __future__ import annotations

import asyncio
import itertools
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_offline import FakeUserbot, now, setup  # noqa: E402

from aiogram import Bot, Dispatcher  # noqa: E402
from aiogram.client.default import DefaultBotProperties  # noqa: E402
from aiogram.client.session.base import BaseSession  # noqa: E402
from aiogram.fsm.storage.memory import MemoryStorage  # noqa: E402
from aiogram.types import Update  # noqa: E402

from app.admin import ads, content, panel  # noqa: E402
from app.admin.common import AdminOnly, input_router  # noqa: E402
from app.ai import AdCheck  # noqa: E402
from app.context import Ctx  # noqa: E402
from app.processor import Processor  # noqa: E402
from app.publisher import Publisher  # noqa: E402
from app.jobs import Jobs  # noqa: E402

ADMIN = 111
ids = itertools.count(1000)


class RecSession(BaseSession):
    def __init__(self):
        super().__init__()
        self.sent = []

    async def make_request(self, bot, method, timeout=None):
        name = type(method).__name__
        self.sent.append((name, method))
        if name in ("SendMessage", "EditMessageText", "SendPhoto", "CopyMessage"):
            from aiogram.types import Chat, Message, MessageId
            if name == "CopyMessage":
                return MessageId(message_id=next(ids))
            return Message(message_id=next(ids), date=datetime.now(), chat=Chat(id=ADMIN, type="private"),
                           text=getattr(method, "text", None) or "x")
        if name == "GetChatMemberCount":
            return 1234
        return True

    async def stream_content(self, *a, **k):
        yield b""

    async def close(self):
        pass


class AI:
    available = True
    model = "fake"
    consecutive_failures = 0

    async def check_ad(self, text, image):
        return AdCheck(halal_ok="aroq" not in text.lower(), reason="test")


def msg(text, mid=None):
    return Update(update_id=next(ids), message={
        "message_id": mid or next(ids), "date": int(now()), "chat": {"id": ADMIN, "type": "private"},
        "from": {"id": ADMIN, "is_bot": False, "first_name": "A"}, "text": text})


def cb(data):
    return Update(update_id=next(ids), callback_query={
        "id": str(next(ids)), "chat_instance": "1", "data": data,
        "from": {"id": ADMIN, "is_bot": False, "first_name": "A"},
        "message": {"message_id": 1, "date": int(now()), "chat": {"id": ADMIN, "type": "private"}, "text": "menu"}})


async def main():
    cfg, db = await setup()
    object.__setattr__(cfg, "admin_id", ADMIN)
    session = RecSession()
    bot = Bot("1:x", session=session, default=DefaultBotProperties(parse_mode="HTML"))
    notes = []

    async def notify(text, key=None, cooldown=0):
        notes.append(text)
    notify.admin_ids = lambda: [ADMIN]
    ctx = Ctx(cfg=cfg, db=db, bot=bot, ai=AI(), notify=notify)
    ctx.processor = Processor(db, ctx.ai, notify)
    ctx.publisher = Publisher(db, bot, cfg, notify)
    ub = FakeUserbot()
    ub.parse_ref = __import__("app.userbot", fromlist=["UserBot"]).UserBot.parse_ref

    async def reload_sources():
        pass
    ub.reload_sources = reload_sources
    ctx.userbot = ub
    ctx.jobs = Jobs(db, bot, cfg, notify, ctx.publisher, ub)

    dp = Dispatcher(storage=MemoryStorage())
    dp["ctx"] = ctx
    dp.message.outer_middleware(AdminOnly())
    dp.callback_query.outer_middleware(AdminOnly())
    dp.include_routers(input_router, panel.router, content.router, ads.router, panel.channel_events)

    async def feed(u):
        before = len(session.sent)
        await asyncio.wait_for(dp.feed_update(bot, u), 10)
        out = session.sent[before:]
        texts = [getattr(m, "text", None) for n, m in out if n in ("SendMessage", "EditMessageText")]
        return [t for t in texts if t]

    # menyular xatosiz ochilishi kerak
    for data in ["m", "rg", "rg:namangan", "rg:toshkent_sh", "rt", "rt:toshkent_sh", "ch", "cv:-2001", "fl",
                 "wl:stop", "wl:halal", "hl", "bl", "rj", "q", "st", "st7", "stp", "sts", "stu", "se", "seb", "hol",
                 "emg", "ad", "adp", "adh", "status"]:
        out = await feed(cb(data))
        assert out, f"{data}: javob yo'q"
    print("Menyular: OK")

    # manba qo'shish
    await feed(cb("sa:namangan"))
    out = await feed(msg("@namangan_ish, https://t.me/+AbCdEf123\nnoto'g'ri havola!!"))
    assert "2 ta qo'shildi" in out[-1] and "tushunarsiz" in out[-1], out
    rows = await db.fetchall("SELECT * FROM sources WHERE region='namangan'")
    assert len(rows) == 2
    out = await feed(cb("rg:namangan"))
    assert "2 ta manba" in out[-1]
    # takror qo'shish
    await feed(cb("sa:andijon"))
    out = await feed(msg("@namangan_ish"))
    assert "allaqachon" in out[-1], out

    # yo'naltirish: ulash/uzish
    await feed(cb("rtt:samarqand:-2001"))
    assert await db.fetchone("SELECT 1 FROM routes WHERE region='samarqand' AND channel_id=-2001")
    await feed(cb("rtt:samarqand:-2001"))
    assert not await db.fetchone("SELECT 1 FROM routes WHERE region='samarqand' AND channel_id=-2001")
    await feed(cb("rtg:samarqand"))
    assert (await db.region_setting("samarqand"))["to_general"] == 0

    # sozlama kiritish
    await feed(cb("set:interval_region_sec"))
    await feed(msg("240"))
    assert db.get("interval_region_sec") == 240
    await feed(cb("tm:night"))
    await feed(msg("23:30-06:30"))
    assert db.get("night_start") == "23:30" and db.get("night_end") == "06:30"
    await feed(cb("sebe"))
    await feed(msg("↗️ Ulashish | {share}\n📢 Boshqa viloyatlar | t.me/addlist/abc ;; 📝 E'lon berish | t.me/admin"))
    assert db.get("buttons")[1][0]["url"] == "https://t.me/addlist/abc", db.get("buttons")
    await feed(cb("wla:stop"))
    await feed(msg("uyda ishlash, vino="))
    words = await db.words("stop")
    assert "uyda ishlash" in words and "vino " in words

    # reklama: halol bo'lmagan
    await feed(cb("adn"))
    out = await feed(msg("Aroq do'koni aksiyasi"))
    assert "o'tmadi" in out[-1], out
    # reklama: to'liq jarayon
    await feed(cb("adn"))
    await feed(msg("Yangi do'kon ochildi! Chegirmalar."))
    await feed(msg("Manzil | example.com"))
    await feed(cb("adch:all"))
    await feed(cb("adch:ok"))
    await feed(msg("hozir"))
    await feed(msg("2"))
    await feed(msg("24"))
    out = await feed(msg("Do'kon"))
    assert "rejalashtirildi" in out[-1], out
    ad = await db.fetchone("SELECT * FROM ads ORDER BY id DESC LIMIT 1")
    assert ad["pin_hours"] == 2 and ad["delete_hours"] == 24 and ad["buttons_json"].count("https://example.com")

    # bekor qilish
    await feed(cb("set:dup_days"))
    out = await feed(msg("/cancel"))
    assert "Bekor" in out[-1]

    # admin bo'lmagan foydalanuvchi
    u = Update(update_id=next(ids), message={
        "message_id": 5, "date": int(now()), "chat": {"id": 999, "type": "private"},
        "from": {"id": 999, "is_bot": False, "first_name": "X"}, "text": "/start"})
    out = await feed(u)
    assert out == ["Bu bot faqat administrator uchun."], out

    # bot kanalga admin qilindi
    upd = Update(update_id=next(ids), my_chat_member={
        "chat": {"id": -3001, "type": "channel", "title": "Farg'ona ish", "username": "fargona_ish"},
        "from": {"id": ADMIN, "is_bot": False, "first_name": "A"}, "date": int(now()),
        "old_chat_member": {"status": "left", "user": {"id": 1, "is_bot": True, "first_name": "B"}},
        "new_chat_member": {"status": "administrator", "user": {"id": 1, "is_bot": True, "first_name": "B"},
                            "can_be_edited": False, "is_anonymous": False, "can_manage_chat": True,
                            "can_delete_messages": True, "can_manage_video_chats": False,
                            "can_restrict_members": False, "can_promote_members": False,
                            "can_change_info": False, "can_invite_users": False, "can_post_messages": True,
                            "can_edit_messages": True, "can_post_stories": False, "can_edit_stories": False,
                            "can_delete_stories": False, "can_send_welcome_messages": False}})
    ub.ensure_member = lambda username: asyncio.sleep(0)
    await dp.feed_update(bot, upd)
    assert await db.fetchone("SELECT 1 FROM channels WHERE chat_id=-3001")
    assert any("Yangi kanal" in n for n in notes)
    print("✅ Admin panel testlari o'tdi")
    await db.close()


if __name__ == "__main__":
    asyncio.run(asyncio.wait_for(main(), 120))
    import os
    os._exit(0)
