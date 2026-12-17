"""Telegram va AI'ga ulanmasdan tizimni sinash: python -m pytest tests/ (yoki python tests/test_offline.py)"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
TMP = Path(tempfile.mkdtemp())
os.environ.update(API_ID="1", API_HASH="x", BOT_TOKEN="1:x", ADMIN_ID="111", DATA_DIR=str(TMP))

from app import filters as F  # noqa: E402
from app.ai import PostAnalysis  # noqa: E402
from app.config import load_config  # noqa: E402
from app.db import DB, now  # noqa: E402
from app.formatter import CAPTION_LIMIT, render, visible_len  # noqa: E402
from app.jobs import Jobs  # noqa: E402
from app.processor import Processor  # noqa: E402
from app.publisher import Publisher  # noqa: E402

VACANCY = """Ishga taklif qilamiz!
Sotuvchi kerak, Chilonzor tumani
Maosh: 5 000 000 so'm
Tel: +998 90 123 45 67
@hr_manager
Kanalimizga obuna bo'ling @partner_jobs"""


class FakeBot:
    def __init__(self):
        self.calls = []
        self.mid = 100

    async def _msg(self, name, *a, **k):
        self.calls.append((name, a, k))
        self.mid += 1
        return SimpleNamespace(message_id=self.mid)

    async def send_photo(self, *a, **k):
        return await self._msg("send_photo", *a, **k)

    async def send_message(self, *a, **k):
        return await self._msg("send_message", *a, **k)

    async def copy_message(self, *a, **k):
        return await self._msg("copy_message", *a, **k)

    async def edit_message_reply_markup(self, *a, **k):
        self.calls.append(("edit_markup", a, k))

    async def edit_message_caption(self, *a, **k):
        self.calls.append(("edit_caption", a, k))

    async def edit_message_text(self, *a, **k):
        self.calls.append(("edit_text", a, k))

    async def pin_chat_message(self, *a, **k):
        self.calls.append(("pin", a, k))

    async def unpin_chat_message(self, *a, **k):
        self.calls.append(("unpin", a, k))

    async def delete_message(self, *a, **k):
        self.calls.append(("delete", a, k))

    async def get_chat_member_count(self, *a, **k):
        return 1500

    async def send_document(self, *a, **k):
        self.calls.append(("document", a, k))


class FakeAI:
    available = True
    model = "fake"
    consecutive_failures = 0

    def __init__(self, **overrides):
        self.overrides = overrides

    async def analyze(self, text, region_name):
        base = dict(is_vacancy=True, halal_ok=True, scam_suspected=False, reject_reason="", language="uz",
                    title="Sotuvchi", employer="", location="Toshkent, Chilonzor", salary_text="5 000 000 so'm",
                    salary_min=5000000, salary_max=None, salary_currency="UZS", salary_period="month",
                    schedule="", requirements=["Mas'uliyatli", "Tajriba 1 yil"],
                    phones=["+998 90 123 45 67", "+998 99 999 99 99"],  # ikkinchisi o'ylab topilgan
                    usernames=["@hr_manager", "@partner_jobs"], links=[], profession="Sotuvchi",
                    region_guess="toshkent_sh")
        base.update(self.overrides)
        return PostAnalysis(**base)


class FakeUserbot:
    ready = True
    sources: dict = {}

    async def get_views(self, *a, **k):
        return {}

    async def join_pending(self):
        pass

    async def healthy(self):
        return True


notes: list[str] = []


async def notify(text, key=None, cooldown=0):
    notes.append(text)


notify.admin_ids = lambda: [111]


async def setup():
    cfg = load_config()
    db = DB(TMP / f"t{now()}{len(notes)}.db")
    await db.connect()
    await db.execute("INSERT INTO sources(chat_id, username, title, invite, region, joined, added_at) "
                     "VALUES(-1001, 'partner_jobs', 'Partner', '@partner_jobs', 'toshkent_sh', 1, ?)", (now(),))
    await db.execute("INSERT INTO sources(chat_id, username, title, invite, region, joined, added_at) "
                     "VALUES(-1002, 'uz_jobs', 'UZ', '@uz_jobs', 'butun', 1, ?)", (now(),))
    for cid, title in ((-2001, "Toshkent"), (-2002, "Umumiy"), (-2003, "Samarqand")):
        await db.execute("INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)",
                         (cid, f"ch{-cid}", title, now()))
    await db.execute("INSERT INTO routes(region, channel_id) VALUES('toshkent_sh', -2001)")
    await db.execute("INSERT INTO routes(region, channel_id) VALUES('samarqand', -2003)")
    await db.set("general_channel_id", -2002)
    await db.set("image_file_id", "PHOTO")
    await db.set("signature", "👉 @bizdaishuz")
    await db.set("night_start", "00:00")
    await db.set("night_end", "00:00")
    await db.set("juma_enabled", False)
    return cfg, db


def test_filters():
    assert F.extract_phones("Tel: +998 (90) 123-45-67, 91 234 56 78") == ["901234567", "912345678"]
    assert F.extract_phones("Maosh 10 000 000 so'm") == []
    assert F.extract_usernames("@hr_manager yoki t.me/partner_jobs") == ["hr_manager", "partner_jobs"]
    assert F.find_word(["vino "], "vinograd terish") is None
    assert F.find_word(["vino "], "Vino do'koni") == "vino"
    assert F.find_word(["kredit"], "kreditlar bo'yicha mutaxassis") == "kredit"
    assert F.find_word(["банк"], "Работа в Банке") == "банк"
    assert F.salary_tag(5_000_000, None, "UZS", "month", 12000) == "#5_10mln"
    assert F.salary_tag(5, 7, "UZS", "month", 12000) == "#5_10mln"
    assert F.salary_tag(400, None, "USD", "month", 12000) == "#3_5mln"
    assert F.salary_tag(100000, None, "UZS", "day", 12000) is None
    assert F.hashtag("O'qituvchi") == "#Oqituvchi"


def test_render_limit():
    data = {"title": "Sotuvchi", "location": "Toshkent", "salary_text": "5 mln", "phones": ["+998901234567"],
            "usernames": ["@hr"], "links": [], "profession": "Sotuvchi",
            "requirements": ["Juda uzun talab " * 20] * 10}
    text = render(data, "toshkent_sh", "👉 @bizdaishuz", salary_tag="#5_10mln")
    assert visible_len(text) <= CAPTION_LIMIT, visible_len(text)
    assert "+998901234567" in text and "#Toshkent" in text and "#Sotuvchi" in text
    closed = render(data, "toshkent_sh", "", closed=True)
    assert "YOPILDI" in closed and "+998901234567" not in closed


async def test_pipeline():
    cfg, db = await setup()
    bot = FakeBot()
    proc = Processor(db, FakeAI(), notify)
    pub = Publisher(db, bot, cfg, notify)
    src = dict(await db.fetchone("SELECT * FROM sources WHERE chat_id=-1001"))

    await proc.handle_new(src, 1, VACANCY)
    post = await db.fetchone("SELECT * FROM posts WHERE source_msg_id=1")
    assert post["status"] == "queued", post["status"]
    data = json.loads(post["data_json"])
    assert data["phones"] == ["+998 90 123 45 67"], data["phones"]           # o'ylab topilgan raqam olib tashlandi
    assert data["usernames"] == ["@hr_manager"], data["usernames"]          # hamkor kanal username'i olib tashlandi
    q = await db.fetchall("SELECT channel_id FROM queue ORDER BY channel_id")
    assert {r["channel_id"] for r in q} == {-2001, -2002}

    # takror
    await proc.handle_new(src, 2, VACANCY + "\n")
    assert (await db.fetchone("SELECT status FROM posts WHERE source_msg_id=2"))["status"] == "duplicate"

    # halollik (so'z ro'yxati)
    await proc.handle_new(src, 3, "Barmen kerak, bar ishiga. Tel 90 111 22 33, maosh yaxshi, tajriba shart emas")
    r = await db.fetchone("SELECT status, reject_reason FROM posts WHERE source_msg_id=3")
    assert (r["status"], r["reject_reason"]) == ("rejected", "halal"), dict(r)

    # aloqa yo'q
    await proc.handle_new(src, 4, "Sotuvchi kerak. Maosh kelishilgan holda. Batafsil ma'lumot kanalda bor.")
    assert (await db.fetchone("SELECT reject_reason FROM posts WHERE source_msg_id=4"))["reject_reason"] == "no_contact"

    # AI: firibgarlik
    proc_scam = Processor(db, FakeAI(scam_suspected=True, reject_reason="Oldindan to'lov"), notify)
    await proc_scam.handle_new(src, 5, "Operator kerak, kuniga ko'p daromad. Tel 93 555 66 77. Ro'yxatdan o'ting")
    assert (await db.fetchone("SELECT reject_reason FROM posts WHERE source_msg_id=5"))["reject_reason"] == "scam"

    # joylash
    await pub.tick()
    sends = [c for c in bot.calls if c[0] == "send_photo"]
    assert len(sends) == 2, bot.calls
    caption = sends[0][2]["caption"]
    assert "💼 <b>Sotuvchi</b>" in caption and "#5_10mln" in caption and "👉 @bizdaishuz" in caption
    assert any(c[0] == "edit_markup" for c in bot.calls)  # ulashish tugmasi qo'shildi
    assert (await db.fetchone("SELECT status FROM posts WHERE source_msg_id=1"))["status"] == "published"

    # interval: darhol ikkinchi post chiqmaydi
    await proc.handle_new(src, 6, VACANCY.replace("Sotuvchi", "Kassir").replace("123 45 67", "765 43 21"))
    bot.calls.clear()
    await pub.tick()
    assert not [c for c in bot.calls if c[0] == "send_photo"]

    # hamkor postni o'chirdi -> "yopildi"
    bot.calls.clear()
    await pub.on_source_deleted(-1001, [1])
    edits = [c for c in bot.calls if c[0] == "edit_caption"]
    assert len(edits) == 2 and "YOPILDI" in edits[0][2]["caption"] and "45 67" not in edits[0][2]["caption"]
    assert (await db.fetchone("SELECT status FROM posts WHERE source_msg_id=1"))["status"] == "closed"

    # rad etilganni tiklash
    pid = (await db.fetchone("SELECT id FROM posts WHERE source_msg_id=4"))["id"]
    await proc.restore(pid)
    assert (await db.fetchone("SELECT status FROM posts WHERE id=?", (pid,)))["status"] == "queued"

    # "Butun O'zbekiston" manbasi -> umumiy + AI aniqlagan viloyat
    src2 = dict(await db.fetchone("SELECT * FROM sources WHERE chat_id=-1002"))
    proc_sam = Processor(db, FakeAI(region_guess="samarqand", title="Oshpaz", phones=["+998 97 000 11 22"],
                                    usernames=[]), notify)
    await proc_sam.handle_new(src2, 10, "Oshpaz kerak Samarqand shahrida. Tel +998 97 000 11 22. Maosh 6 mln")
    p = await db.fetchone("SELECT * FROM posts WHERE source_chat_id=-1002 AND source_msg_id=10")
    q = {r["channel_id"] for r in await db.fetchall("SELECT channel_id FROM queue WHERE post_id=?", (p["id"],))}
    assert p["region"] == "samarqand" and q == {-2003, -2002}, (p["region"], q)

    # ulanmagan viloyat -> unrouted, keyin ulanganda navbatga
    await db.execute("UPDATE sources SET region='navoiy' WHERE chat_id=-1001")
    src = dict(await db.fetchone("SELECT * FROM sources WHERE chat_id=-1001"))
    await db.set_region_setting("navoiy", "to_general", 0)
    await proc.handle_new(src, 20, VACANCY.replace("Sotuvchi", "Haydovchi").replace("123 45 67", "222 33 44"))
    assert (await db.fetchone("SELECT status FROM posts WHERE source_msg_id=20"))["status"] == "unrouted"
    await db.execute("INSERT INTO routes(region, channel_id) VALUES('navoiy', -2003)")
    assert await proc.enqueue_unrouted("navoiy") == 1

    # tanaffus
    await db.set("night_start", "00:00")
    await db.set("night_end", "23:59")
    assert pub.pause_reason() == "Tungi tanaffus"

    # hisobot va bayramlar
    jobs = Jobs(db, bot, cfg, notify, pub, FakeUserbot())
    text = await jobs.stats_text(0, "Test")
    assert "Kelgan postlar" in text and "Halollik" in text
    await jobs.holidays()
    print("Bayramlar:", [dict(r) for r in await db.fetchall("SELECT key, date FROM holidays")])
    await db.close()


async def test_ads():
    cfg, db = await setup()
    bot = FakeBot()
    pub = Publisher(db, bot, cfg, notify)
    jobs = Jobs(db, bot, cfg, notify, pub, FakeUserbot())
    ad_id = await db.execute(
        "INSERT INTO ads(title, from_chat_id, from_message_id, buttons_json, channels_json, start_at, pin_hours, "
        "delete_hours, status, created_at) VALUES('Do''kon', 111, 5, ?, ?, ?, 1, 2, 'scheduled', ?)",
        (json.dumps([[{"text": "Sotib olish", "url": "https://example.com"}]]), json.dumps([-2001, -2002]),
         now() - 10, now()))
    await jobs.ads()
    assert len([c for c in bot.calls if c[0] == "copy_message"]) == 2
    assert len([c for c in bot.calls if c[0] == "pin"]) == 2
    await db.execute("UPDATE ad_publications SET published_at=? WHERE ad_id=?", (now() - 3 * 3600, ad_id))
    await jobs.ads()
    assert len([c for c in bot.calls if c[0] == "unpin"]) == 2
    assert len([c for c in bot.calls if c[0] == "delete"]) == 2
    assert (await db.fetchone("SELECT status FROM ads WHERE id=?", (ad_id,)))["status"] == "done"

    from app.admin.ads import check_calendar, parse_when
    from app.context import Ctx
    ctx = Ctx(cfg=cfg, db=db, bot=bot, ai=None, notify=notify)
    await db.execute(
        "INSERT INTO ads(title, from_chat_id, from_message_id, channels_json, start_at, status, created_at) "
        "VALUES('B', 1, 1, ?, ?, 'scheduled', ?)", (json.dumps([-2001]), now() + 3600, now()))
    problems = await check_calendar(ctx, [-2001, -2003], now() + 3600 + 600)
    assert len(problems) == 1 and "Toshkent" in problems[0], problems
    assert parse_when("hozir", cfg.tz) and parse_when("25.12 10:00", cfg.tz) and parse_when("18:30", cfg.tz)
    assert parse_when("kecha", cfg.tz) is None
    await db.close()


if __name__ == "__main__":
    test_filters()
    test_render_limit()
    asyncio.run(test_pipeline())
    asyncio.run(test_ads())
    print("✅ Barcha testlar o'tdi")
