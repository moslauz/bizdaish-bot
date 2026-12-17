"""AI yo'naltirgich (bir nechta xizmat) va admin panel 🤖 bo'limi testlari — soxta lokal API server bilan."""
from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_offline import TMP, FakeUserbot, setup  # noqa: E402
from test_admin import ADMIN, RecSession, cb, msg  # noqa: E402

from aiohttp import web  # noqa: E402
from aiogram import Bot, Dispatcher  # noqa: E402
from aiogram.client.default import DefaultBotProperties  # noqa: E402
from aiogram.fsm.storage.memory import MemoryStorage  # noqa: E402

from app.admin import ai_panel, content, panel  # noqa: E402
from app.admin.common import AdminOnly, input_router  # noqa: E402
from app.ai import AI, AIError, AdCheck, PostAnalysis, coerce, extract_json  # noqa: E402
from app.context import Ctx  # noqa: E402

GOOD = {
    "is_vacancy": True, "halal_ok": True, "scam_suspected": False, "reject_reason": "", "language": "uz",
    "title": "Novvoy", "employer": "Baraka", "location": "Namangan", "salary_text": "4–5 mln so'm",
    "salary_min": 4000000, "salary_max": 5000000, "salary_currency": "UZS", "salary_period": "month",
    "schedule": "07:00-17:00", "requirements": [], "phones": ["+998 90 123 45 67"], "usernames": [],
    "links": [], "profession": "Novvoy", "region_guess": "namangan",
}

# Har bir soxta xizmat nima javob berishi: path -> rejim
MODE: dict[str, str] = {}
CALLS: list[tuple[str, dict]] = []


async def openai_handler(request: web.Request) -> web.Response:
    name = request.match_info["name"]
    body = await request.json()
    CALLS.append((name, body))
    mode = MODE.get(name, "ok")
    if request.headers.get("Authorization") != "Bearer key-" + name + "-123456":
        return web.Response(status=401, text='{"error":"bad key"}')
    if mode == "429":
        return web.Response(status=429, text='{"error":"rate"}')
    if mode == "nojson" and "response_format" in body:
        return web.Response(status=400, text='{"error":"response_format not supported"}')
    if mode == "filter":
        return web.json_response({"choices": [{"finish_reason": "content_filter", "message": {"content": ""}}]})
    text = json.dumps(GOOD, ensure_ascii=False)
    if mode in ("fenced", "nojson"):
        # markdown ichida, ba'zi maydonlar yo'q, ba'zilari boshqa turda
        d = dict(GOOD)
        d.pop("links"); d.pop("employer")
        d["phones"] = "+998 90 123 45 67"
        d["salary_currency"] = "so'm"
        d["language"] = "uzbek"
        text = "Mana javob:\n```json\n" + json.dumps(d, ensure_ascii=False) + "\n```"
    if mode == "broken":
        text = '{"title": "x"}'
    if "image_url" in json.dumps(body):
        text = json.dumps({"halal_ok": False, "reason": "rasmda ayol"})
    return web.json_response({"choices": [{"finish_reason": "stop", "message": {"content": text}}]})


async def models_handler(request: web.Request) -> web.Response:
    return web.json_response({"data": [{"id": "m-2"}, {"id": "m-1"}]})


async def claude_handler(request: web.Request) -> web.Response:
    body = await request.json()
    CALLS.append(("claude", body))
    # SDK kalitni x-api-key yoki Authorization: Bearer sarlavhasida yuboradi
    if "key-claude-123456" not in (request.headers.get("x-api-key", ""), request.headers.get("Authorization", "")[7:]):
        return web.json_response({"type": "error", "error": {"type": "authentication_error", "message": "bad"}},
                                 status=401)
    mode = MODE.get("claude", "ok")
    if mode == "overloaded":
        return web.json_response({"type": "error", "error": {"type": "overloaded_error", "message": "busy"}},
                                 status=529)
    stop = "refusal" if mode == "refusal" else "end_turn"
    return web.json_response({
        "id": "msg_1", "type": "message", "role": "assistant", "model": body["model"],
        "content": [{"type": "text", "text": json.dumps(GOOD)}] if stop != "refusal" else [],
        "stop_reason": stop, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}})


async def start_server() -> tuple[web.AppRunner, str]:
    app = web.Application()
    app.router.add_post("/{name}/v1/chat/completions", openai_handler)
    app.router.add_get("/{name}/v1/models", models_handler)
    app.router.add_post("/claude/v1/messages", claude_handler)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    return runner, f"http://127.0.0.1:{port}"


def test_parsing():
    assert extract_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert extract_json('Javob: {"a": {"b": 2}} tamom') == {"a": {"b": 2}}
    d = dict(GOOD, phones="+998901234567", salary_min="5 mln", salary_currency="$", language="Russian")
    d.pop("links")
    r = coerce(PostAnalysis, d)
    assert r.phones == ["+998901234567"] and r.links == [] and r.salary_min is None
    assert r.salary_currency == "USD" and r.language == "ru"
    try:
        coerce(PostAnalysis, {"title": "x"})
        raise AssertionError("bool maydonsiz javob qabul qilinmasligi kerak")
    except ValueError:
        pass
    assert coerce(AdCheck, {"halal_ok": "false", "reason": "x"}).halal_ok is False
    print("Parsing: OK")


async def test_router(base: str):
    cfg, db = await setup()
    notes = []

    async def notify(text, key=None, cooldown=0):
        notes.append(text)

    ai = AI(db)
    ai.notify = notify
    await ai.load()
    assert not ai.available and ai.model == "AI qo'shilmagan"
    try:
        await ai.analyze("matn", "Namangan")
        raise AssertionError
    except AIError:
        pass

    # 1-xizmat Claude, 2-Gemini(soxta), 3-Groq(soxta)
    c = await ai.add("claude", "Claude", "key-claude-123456", "claude-opus-5-5", base + "/claude")
    g = await ai.add("gemini", "Gemini", "key-g-123456", "gemini-x", base + "/g/v1")
    q = await ai.add("openai", "Groq", "key-q-123456", "llama", base + "/q/v1")
    assert ai.available and ai.model == "Claude: claude-opus-5-5 (+2 zaxira)"

    res = await ai.analyze("Novvoy kerak", "Namangan")
    assert res.title == "Novvoy" and CALLS[-1][0] == "claude"
    sent = CALLS[-1][1]
    assert sent["output_config"]["effort"] == "low" and sent["fallbacks"] == "default", sent

    # Claude refusal -> None (shubhali), keyingi xizmatga o'tilmaydi
    MODE["claude"] = "refusal"
    n = len(CALLS)
    assert await ai.analyze("x", "Namangan") is None and len(CALLS) == n + 1

    # Claude ishlamaydi -> Gemini; Gemini 429 -> Groq
    MODE["claude"] = "overloaded"
    MODE["g"] = "429"
    res = await ai.analyze("x", "Namangan")
    assert res.title == "Novvoy" and CALLS[-1][0] == "q"
    assert ai.skipped_for(g) > 500 and ai.skipped_for(c) > 0
    row = await db.fetchone("SELECT fail_count, last_error FROM ai_providers WHERE id=?", (g,))
    assert row["fail_count"] == 1 and "429" in row["last_error"]
    # dam olayotganlar chetlab o'tiladi
    n = len(CALLS)
    await ai.analyze("x", "Namangan")
    assert [x[0] for x in CALLS[n:]] == ["q"]

    # hammasi ishlamasa -> AIError, consecutive_failures oshadi
    MODE["q"] = "broken"
    try:
        await ai.analyze("x", "Namangan")
        raise AssertionError
    except AIError as e:
        assert "Groq" in str(e)
    assert ai.consecutive_failures == 1

    # noto'g'ri kalit -> adminga xabar
    ai._skip_until.clear()
    MODE.clear()
    await db.execute("UPDATE ai_providers SET api_key='wrong-key-000' WHERE id=?", (c,))
    await ai.reload()
    res = await ai.analyze("x", "Namangan")
    assert res is not None and CALLS[-1][0] == "g" and ai.consecutive_failures == 0
    assert any("Claude" in t and "kaliti" in t for t in notes), notes

    # JSON rejimini bilmaydigan xizmat + markdown/yetishmaydigan maydonlar
    await db.execute("UPDATE ai_providers SET active=0 WHERE id IN (?, ?)", (c, g))
    await ai.reload()
    MODE["q"] = "nojson"
    res = await ai.analyze("x", "Namangan")
    assert res.phones == ["+998 90 123 45 67"] and res.employer == "" and res.salary_currency == "UZS"
    assert "response_format" not in CALLS[-1][1] and q in ai._no_json_mode

    # content_filter -> None (shubhali)
    MODE["q"] = "filter"
    assert await ai.analyze("x", "Namangan") is None
    MODE.clear()

    # rasmli reklama: rasmni ko'ra olmaydigan xizmat (Groq) chetlab o'tiladi
    try:
        await ai.check_ad("reklama", b"\x89PNG")
        raise AssertionError
    except AIError:
        pass
    await db.execute("UPDATE ai_providers SET active=1 WHERE id=?", (g,))
    await ai.reload()
    ad = await ai.check_ad("reklama", b"\x89PNG", "image/png")
    assert ad.halal_ok is False and CALLS[-1][0] == "g"
    ad = await ai.check_ad("faqat matn", None)
    assert ad is not None

    # sinash va modellar ro'yxati
    assert "Ishlayapti" in await ai.test(q)
    assert await ai.list_models(q) == ["m-1", "m-2"]

    # .env dagi kalit bir marta qo'shiladi
    ai2 = AI(db, "key-claude-123456", "claude-opus-5-5")
    await ai2.load()
    await ai2.load()
    rows = await db.fetchall("SELECT * FROM ai_providers WHERE api_key='key-claude-123456'")
    assert len(rows) == 1

    # zaxira nusxada kalitlar bo'lmaydi
    dest = TMP / "backup_ai.db"
    dest.unlink(missing_ok=True)
    await db.backup_to(dest)
    import sqlite3
    keys = [r[0] for r in sqlite3.connect(dest).execute("SELECT api_key FROM ai_providers")]
    assert keys and all(k == "" for k in keys), keys
    live = await db.fetchone("SELECT api_key FROM ai_providers WHERE id=?", (q,))
    assert live["api_key"] == "key-q-123456"

    await ai.close()
    await ai2.close()
    await db.close()
    print("AI yo'naltirgich: OK")


async def test_admin(base: str):
    cfg, db = await setup()
    object.__setattr__(cfg, "admin_id", ADMIN)
    session = RecSession()
    bot = Bot("1:x", session=session, default=DefaultBotProperties(parse_mode="HTML"))

    async def notify(text, key=None, cooldown=0):
        pass
    ai = AI(db)
    await ai.load()
    ctx = Ctx(cfg=cfg, db=db, bot=bot, ai=ai, notify=notify)
    ctx.userbot = FakeUserbot()
    dp = Dispatcher(storage=MemoryStorage())
    dp["ctx"] = ctx
    dp.message.outer_middleware(AdminOnly())
    dp.callback_query.outer_middleware(AdminOnly())
    dp.include_routers(input_router, panel.router, content.router, ai_panel.router)

    async def feed(u):
        before = len(session.sent)
        await asyncio.wait_for(dp.feed_update(bot, u), 10)
        out = session.sent[before:]
        return [getattr(m, "text", None) for n, m in out if n in ("SendMessage", "EditMessageText")], \
            [n for n, _ in out]

    out, _ = await feed(cb("ai"))
    assert "AI qo'shilmagan" in out[-1]
    for d in ("aia", "se", "m"):
        out, _ = await feed(cb(d))
        assert out, d

    # Groq qo'shish: kalit -> xabar o'chiriladi -> model "+" -> avtomatik sinov
    await feed(cb("aia:groq"))
    out, names = await feed(msg("key-q-123456"))
    assert "DeleteMessage" in names and "qabul qilindi" in out[0], (out, names)
    # soxta serverga yo'naltirish uchun manzilni almashtiramiz (asl Groq manzili internetda)
    await feed(cb("aia:openai"))
    await feed(msg(base + "/q/v1/chat/completions"))
    await feed(msg("key-q-123456"))
    out, _ = await feed(msg("llama"))
    assert any("Ishlayapti" in t for t in out), out
    rows = await db.fetchall("SELECT * FROM ai_providers ORDER BY id")
    assert len(rows) == 1 or rows[1]["base_url"] == base + "/q/v1"
    # birinchi (yarim qo'shilgan) Groq — kalit bilan, model kutilmoqda edi; u saqlanmagan bo'lishi kerak
    assert all(r["model"] for r in rows)
    pid = rows[-1]["id"]

    # Cloudflare: noto'g'ri account id
    await feed(cb("aia:workers_ai"))
    out, _ = await feed(msg("abc"))
    assert "32 ta" in out[-1]
    await feed(msg("/cancel"))

    # ko'rinish, sinash, model o'zgartirish, to'xtatish, birinchi qilish, o'chirish
    out, _ = await feed(cb(f"aiv:{pid}"))
    assert "…3456" in out[-1] and "key-q-123456" not in out[-1]
    out, _ = await feed(cb(f"aix:{pid}"))
    assert "Ishlayapti" in out[-1]
    out, _ = await feed(cb(f"ail:{pid}"))
    assert "m-1" in out[-1]
    await feed(cb(f"aim:{pid}"))
    out, _ = await feed(msg("llama-2"))
    assert (await db.fetchone("SELECT model FROM ai_providers WHERE id=?", (pid,)))["model"] == "llama-2"
    await feed(cb(f"aip:{pid}"))
    assert not ai.available
    await feed(cb(f"aip:{pid}"))
    assert ai.available
    await feed(cb(f"aik:{pid}"))
    out, names = await feed(msg("bad key with spaces"))
    assert "o'xshamaydi" in out[-1] and "DeleteMessage" in names
    out, _ = await feed(msg("key-new-999999"))
    assert any("Sinovdan o'tmadi" in t for t in out), out  # soxta server bu kalitni tanimaydi
    await feed(cb(f"aiu:{pid}"))
    await feed(cb("ait"))
    assert not db.get("ai_enabled")
    await feed(cb(f"aid:{pid}"))
    await feed(cb(f"aidy:{pid}"))
    assert not await db.fetchone("SELECT 1 FROM ai_providers WHERE id=?", (pid,))
    await ai.close()
    await db.close()
    print("AI admin panel: OK")


async def main():
    test_parsing()
    runner, base = await start_server()
    try:
        await test_router(base)
        await test_admin(base)
    finally:
        await runner.cleanup()
    print("✅ AI testlari o'tdi")


if __name__ == "__main__":
    import os
    import traceback
    try:
        asyncio.run(asyncio.wait_for(main(), 120))
    except BaseException:  # noqa: BLE001
        traceback.print_exc()
        os._exit(1)
    os._exit(0)
