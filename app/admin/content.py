"""Admin panel: filtrlar, halollik, rad etilganlar, navbat, statistika, sozlamalar, bayramlar."""
from __future__ import annotations

import html
import json
import re
from datetime import date, datetime

from aiogram import F, Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from .. import filters as Fl
from ..context import Ctx
from ..db import now
from ..formatter import render
from ..processor import REASONS
from ..regions import REGION_BY_SLUG
from .common import ask, on_input, parse_int, show
from .keyboards import back, kb

router = Router(name="content")

WORDLIST_NAMES = {"stop": "🛑 Stop-so'zlar", "scam": "🕵️ Firibgarlik belgilari", "halal": "🕌 Halollik so'zlari"}


def rname(slug: str) -> str:
    return REGION_BY_SLUG[slug].name if slug in REGION_BY_SLUG else slug


# ======================================================================= filtrlar
@router.callback_query(F.data == "fl")
async def filters_menu(cb: CallbackQuery, ctx: Ctx) -> None:
    db = ctx.db
    bl = await db.fetchone("SELECT COUNT(*) AS c FROM blacklist")
    text = "\n".join([
        "🧹 <b>Filtrlar</b>", "",
        f"Takrorlanishni tekshirish: <b>{db.get('dup_days')} kun</b>",
        f"Minimal matn uzunligi: <b>{db.get('min_text_len')} belgi</b>",
        f"Aloqa ma'lumoti majburiy: <b>{'ha' if db.get('require_contact') else 'yo`q'}</b>",
        f"Qora ro'yxat: <b>{bl['c']} ta</b>",
        "", "Shubhali postlar avtomatik rad etiladi va 🚫 Rad etilganlar bo'limiga tushadi.",
    ])
    await show(cb, text, kb([
        [("🛑 Stop-so'zlar", "wl:stop"), ("🕵️ Firibgarlik", "wl:scam")],
        [("⛔ Qora ro'yxat", "bl")],
        [("♻️ Takror (kun)", "set:dup_days"), ("📏 Min. uzunlik", "set:min_text_len")],
        [("📞 Aloqa majburiy: " + ("✅" if db.get("require_contact") else "❌"), "tg:require_contact")],
        back(),
    ]))


@router.callback_query(F.data.startswith("wl:"))
async def wordlist_view(cb: CallbackQuery, ctx: Ctx, target: str | None = None) -> None:
    kind = (target or cb.data).split(":")[1]
    words = await ctx.db.words(kind)
    body = ", ".join(html.escape(w) for w in words) or "—"
    if len(body) > 3500:
        body = body[:3500] + " …"
    text = (f"{WORDLIST_NAMES[kind]} ({len(words)} ta)\n\n{body}\n\n"
            "<i>So'z boshi bo'yicha qidiriladi (qo'shimchalar bilan). Faqat to'liq so'z kerak bo'lsa, "
            "oxiriga bo'sh joy qo'ying yoki <code>=</code> belgisini qo'shing: <code>vino=</code></i>")
    await show(cb, text, kb([[("➕ Qo'shish", f"wla:{kind}"), ("➖ O'chirish", f"wld:{kind}")],
                             back("hl" if kind == "halal" else "fl")]))


@router.callback_query(F.data.startswith("wla:") | F.data.startswith("wld:"))
async def wordlist_edit(cb: CallbackQuery, state: FSMContext) -> None:
    op, kind = cb.data.split(":")
    verb = "qo'shiladigan" if op == "wla" else "o'chiriladigan"
    await ask(cb, state, "wordlist", f"{WORDLIST_NAMES[kind]}: {verb} so'zlarni yuboring (vergul yoki yangi qator bilan).",
              kind=kind, op=op)


@on_input("wordlist")
async def _wordlist(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    items = [w.strip().lower() for w in re.split(r"[,\n]", message.text or "") if w.strip()]
    items = [w[:-1].strip() + " " if w.endswith("=") else w for w in items]
    for w in items:
        if data["op"] == "wla":
            await ctx.db.execute("INSERT OR IGNORE INTO wordlists(kind, word) VALUES(?,?)", (data["kind"], w))
        else:
            await ctx.db.execute("DELETE FROM wordlists WHERE kind=? AND TRIM(word)=TRIM(?)", (data["kind"], w))
    await state.clear()
    await message.answer(f"✅ {len(items)} ta so'z {'qo`shildi' if data['op'] == 'wla' else 'o`chirildi'}.",
                         reply_markup=kb([[("⬅️ Ro'yxatga qaytish", f"wl:{data['kind']}")]]))


@router.callback_query(F.data == "bl")
async def blacklist_view(cb: CallbackQuery, ctx: Ctx) -> None:
    rows = await ctx.db.fetchall("SELECT value FROM blacklist ORDER BY added_at DESC LIMIT 100")
    body = "\n".join(("+998" + r["value"]) if r["value"].isdigit() else r["value"] for r in rows) or "—"
    await show(cb, f"⛔ <b>Qora ro'yxat</b>\n\n{body}", kb([
        [("➕ Qo'shish", "bla"), ("➖ O'chirish", "bld")], back("fl")]))


@router.callback_query(F.data.in_({"bla", "bld"}))
async def blacklist_edit(cb: CallbackQuery, state: FSMContext) -> None:
    await ask(cb, state, "blacklist", "Telefon raqam(lar) yoki @username(lar)ni yuboring (har biri yangi qatorda).",
              op=cb.data)


async def add_blacklist(ctx: Ctx, text: str) -> int:
    n = 0
    for p in Fl.extract_phones(text):
        await ctx.db.execute("INSERT OR IGNORE INTO blacklist(value, kind, added_at) VALUES(?,?,?)", (p, "phone", now()))
        n += 1
    for u in Fl.USERNAME_RE.findall(text):
        await ctx.db.execute("INSERT OR IGNORE INTO blacklist(value, kind, added_at) VALUES(?,?,?)",
                             ("@" + u.lower(), "username", now()))
        n += 1
    return n


@on_input("blacklist")
async def _blacklist(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    text = message.text or ""
    if data["op"] == "bla":
        n = await add_blacklist(ctx, text)
    else:
        values = Fl.extract_phones(text) + ["@" + u.lower() for u in Fl.USERNAME_RE.findall(text)]
        for v in values:
            await ctx.db.execute("DELETE FROM blacklist WHERE value=?", (v,))
        n = len(values)
    await state.clear()
    await message.answer(f"✅ {n} ta yozuv yangilandi.", reply_markup=kb([[("⬅️ Qora ro'yxat", "bl")]]))


# ======================================================================= halollik
@router.callback_query(F.data == "hl")
async def halal_menu(cb: CallbackQuery, ctx: Ctx) -> None:
    text = ("🕌 <b>Halollik filtri</b>\n\nQoida: <b>shubha bo'lsa — rad etiladi.</b>\n\n"
            "Bloklanadigan toifalar: spirtli ichimlik, qimor va tikish, cho'chqa go'shti, tungi klub va hostes, "
            "fol va sehr, foizli kredit, banklar va mikromoliya, tamaki/vape/nos, musiqali restoran va to'yxona, "
            "sug'urta, konsert va musiqa, reklamada ayollar surati.\n\n"
            "Tekshiruv 2 bosqichda: avval quyidagi so'zlar ro'yxati, keyin AI. "
            "Filtr vakansiyalarga ham, reklamaga ham qo'llanadi.")
    await show(cb, text, kb([[("📝 So'zlar ro'yxati", "wl:halal")], back()]))


# ======================================================================= rad etilganlar
@router.callback_query((F.data == "rj") | F.data.startswith("rj:"))
async def rejected_list(cb: CallbackQuery, ctx: Ctx, target: str | None = None) -> None:
    parts = (target or cb.data).split(":")
    page = int(parts[1]) if len(parts) > 1 else 0
    rows = await ctx.db.fetchall(
        "SELECT id, reject_reason, raw_text, region, created_at FROM posts WHERE status='rejected' "
        "ORDER BY id DESC LIMIT 10 OFFSET ?", (page * 10,))
    total = (await ctx.db.fetchone("SELECT COUNT(*) AS c FROM posts WHERE status='rejected'"))["c"]
    lines = [f"🚫 <b>Rad etilganlar</b> ({total} ta, {ctx.db.get('rejected_ttl_days')} kun saqlanadi)", ""]
    buttons = []
    for r in rows:
        first = Fl.first_line(r["raw_text"] or "")[:40]
        lines.append(f"#{r['id']} · {REASONS.get(r['reject_reason'], r['reject_reason'])} · {html.escape(first)}")
        buttons.append([(f"#{r['id']} {first[:30]}", f"rjv:{r['id']}")])
    nav = []
    if page > 0:
        nav.append(("⬅️", f"rj:{page - 1}"))
    if (page + 1) * 10 < total:
        nav.append(("➡️", f"rj:{page + 1}"))
    await show(cb, "\n".join(lines), kb(buttons + [nav, back()]))


@router.callback_query(F.data.startswith("rjv:"))
async def rejected_view(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    p = await ctx.db.fetchone("SELECT * FROM posts WHERE id=?", (pid,))
    if not p:
        await cb.answer("Topilmadi")
        return
    src = await ctx.db.fetchone("SELECT title, username FROM sources WHERE chat_id=?", (p["source_chat_id"],))
    when = datetime.fromtimestamp(p["created_at"], ctx.cfg.tz).strftime("%d.%m %H:%M")
    raw = html.escape((p["raw_text"] or "")[:2500])
    text = (f"🚫 <b>Post #{pid}</b> · {when}\nManba: {src['title'] if src else '—'} ({rname(p['region'])})\n"
            f"Sabab: <b>{REASONS.get(p['reject_reason'], p['reject_reason'])}</b>"
            + (f" — {html.escape(p['reject_detail'])}" if p["reject_detail"] else "") + f"\n\n{raw}")
    await show(cb, text, kb([[("♻️ Tiklash va joylash", f"rjr:{pid}")],
                             [("🚫 Kontaktlarni qora ro'yxatga", f"rjb:{pid}")], back("rj")]))


@router.callback_query(F.data.startswith("rjr:"))
async def rejected_restore(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    await cb.answer("Qayta ishlanmoqda…")
    result = await ctx.processor.restore(pid)
    await cb.message.answer(result, reply_markup=kb([back("rj")]))


@router.callback_query(F.data.startswith("rjb:"))
async def rejected_blacklist(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    p = await ctx.db.fetchone("SELECT raw_text FROM posts WHERE id=?", (pid,))
    src_users = {r["username"] for r in await ctx.db.fetchall("SELECT username FROM sources WHERE username IS NOT NULL")}
    text = p["raw_text"] or ""
    for u in src_users:
        text = re.sub(r"@" + re.escape(u) + r"\b", "", text, flags=re.I)
    n = await add_blacklist(ctx, text)
    await cb.answer(f"{n} ta kontakt qora ro'yxatga qo'shildi", show_alert=True)


# ======================================================================= navbat
@router.callback_query(F.data == "q")
async def queue_view(cb: CallbackQuery, ctx: Ctx) -> None:
    per = await ctx.db.fetchall(
        "SELECT c.title, COUNT(q.id) AS n FROM channels c LEFT JOIN queue q ON q.channel_id=c.chat_id "
        "GROUP BY c.chat_id ORDER BY n DESC")
    nxt = await ctx.db.fetchall(
        "SELECT DISTINCT p.id, p.raw_text, p.data_json, p.region FROM queue q JOIN posts p ON p.id=q.post_id "
        "ORDER BY q.priority DESC, q.id LIMIT 10")
    pause = ctx.publisher.pause_reason()
    lines = ["📋 <b>Navbat</b>" + (f" — ⏸ {pause}" if pause else ""), ""]
    lines += [f"• {r['title']}: {r['n']}" for r in per] or ["—"]
    lines += ["", "<b>Navbatdagi postlar:</b>"]
    buttons = []
    for p in nxt:
        title = (json.loads(p["data_json"]).get("title") if p["data_json"] else "") or Fl.first_line(p["raw_text"] or "")
        buttons.append([(f"#{p['id']} {rname(p['region'])}: {title[:28]}", f"qv:{p['id']}")])
    await show(cb, "\n".join(lines), kb(buttons + [back()]))


@router.callback_query(F.data.startswith("qv:"))
async def queue_item(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    p = await ctx.db.fetchone("SELECT * FROM posts WHERE id=?", (pid,))
    if not p or not p["data_json"]:
        await cb.answer("Topilmadi")
        return
    data = json.loads(p["data_json"])
    preview = render(data, p["region"], ctx.db.get("signature") or "", salary_tag=data.get("salary_tag"))
    await show(cb, f"👁 <b>Post #{pid}</b> (oldindan ko'rish)\n\n{preview}", kb([
        [("⚡ Darhol joylash", f"qn:{pid}"), ("🗑 Navbatdan olish", f"qd:{pid}")], back("q")]))


@router.callback_query(F.data.startswith("qn:") | F.data.startswith("qd:"))
async def queue_action(cb: CallbackQuery, ctx: Ctx) -> None:
    op, pid = cb.data.split(":")
    pid = int(pid)
    if op == "qn":
        await ctx.db.execute("UPDATE queue SET priority=100 WHERE post_id=?", (pid,))
        await ctx.db.execute("UPDATE channels SET last_post_at=NULL WHERE chat_id IN "
                             "(SELECT channel_id FROM queue WHERE post_id=?)", (pid,))
        await cb.answer("Navbat boshiga qo'yildi", show_alert=True)
    else:
        await ctx.db.execute("DELETE FROM queue WHERE post_id=?", (pid,))
        await ctx.db.execute("UPDATE posts SET status='rejected', reject_reason='manual' WHERE id=? AND status='queued'",
                             (pid,))
        await cb.answer("Navbatdan olindi")
    await queue_view(cb, ctx)


# ======================================================================= statistika
@router.callback_query(F.data == "st")
async def stats_menu(cb: CallbackQuery, ctx: Ctx) -> None:
    start = int(datetime.now(ctx.cfg.tz).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
    text = await ctx.jobs.stats_text(start, "Bugungi statistika")
    await show(cb, text, kb([
        [("📅 7 kun", "st7"), ("📅 30 kun", "st30")],
        [("💼 Kasblar va viloyatlar", "stp"), ("🏆 Hamkorlar reytingi", "sts")],
        [("👥 Obunachilar", "stu")], back()]))


@router.callback_query(F.data.in_({"st7", "st30"}))
async def stats_period(cb: CallbackQuery, ctx: Ctx) -> None:
    days = 7 if cb.data == "st7" else 30
    await show(cb, await ctx.jobs.stats_text(now() - days * 86400, f"Oxirgi {days} kun"), kb([back("st")]))


@router.callback_query(F.data == "stp")
async def stats_professions(cb: CallbackQuery, ctx: Ctx) -> None:
    since = now() - 30 * 86400
    prof = await ctx.db.fetchall(
        "SELECT profession, COUNT(*) AS n, ROUND(AVG(views)) AS v FROM publications "
        "WHERE published_at>=? AND profession<>'' GROUP BY profession ORDER BY v DESC LIMIT 15", (since,))
    reg = await ctx.db.fetchall(
        "SELECT region, COUNT(*) AS n, ROUND(AVG(views)) AS v FROM publications "
        "WHERE published_at>=? GROUP BY region ORDER BY v DESC", (since,))
    lines = ["💼 <b>Eng ko'p ko'rilgan kasblar</b> (30 kun, o'rtacha 👁)", ""]
    lines += [f"• {html.escape(r['profession'])}: 👁 {int(r['v'] or 0)} ({r['n']} post)" for r in prof] or ["—"]
    lines += ["", "🗺 <b>Viloyatlar</b> (o'rtacha 👁)", ""]
    lines += [f"• {rname(r['region'])}: 👁 {int(r['v'] or 0)} ({r['n']} post)" for r in reg] or ["—"]
    lines += ["", "<i>Ko'rishlar soni har 3 soatda yangilanadi.</i>"]
    await show(cb, "\n".join(lines), kb([back("st")]))


@router.callback_query(F.data == "sts")
async def stats_sources(cb: CallbackQuery, ctx: Ctx) -> None:
    since = now() - 30 * 86400
    rows = await ctx.db.fetchall(
        "SELECT s.title, s.username, COUNT(DISTINCT p.id) AS recv, "
        "COUNT(DISTINCT CASE WHEN p.status IN ('published','closed') THEN p.id END) AS pub, "
        "ROUND(AVG(pb.views)) AS v FROM sources s "
        "LEFT JOIN posts p ON p.source_chat_id=s.chat_id AND p.created_at>=? "
        "LEFT JOIN publications pb ON pb.post_id=p.id "
        "WHERE s.joined=1 GROUP BY s.id ORDER BY pub DESC, v DESC LIMIT 25", (since,))
    lines = ["🏆 <b>Hamkorlar reytingi</b> (30 kun)", "", "📥 kelgan · ✅ joylangan · 👁 o'rtacha ko'rish", ""]
    for i, r in enumerate(rows, 1):
        lines.append(f"{i}. {html.escape(r['title'] or r['username'] or '—')}: "
                     f"📥 {r['recv']} · ✅ {r['pub']} · 👁 {int(r['v'] or 0)}")
    await show(cb, "\n".join(lines), kb([back("st")]))


@router.callback_query(F.data == "stu")
async def stats_subscribers(cb: CallbackQuery, ctx: Ctx) -> None:
    await cb.answer("Hisoblanmoqda…")
    chans = await ctx.db.fetchall("SELECT chat_id, title FROM channels WHERE active=1")
    lines = ["👥 <b>Obunachilar</b>", ""]
    total = 0
    history = ctx.db.get("subs_history") or {}
    week_ago = history.get("week_ago", {})
    for c in chans:
        try:
            n = await ctx.bot.get_chat_member_count(c["chat_id"])
        except Exception:  # noqa: BLE001
            n = 0
        total += n
        diff = n - week_ago.get(str(c["chat_id"]), n)
        lines.append(f"• {html.escape(c['title'] or '')}: {n}" + (f" ({diff:+d} hafta)" if diff else ""))
    lines += ["", f"Jami: <b>{total}</b>"]
    await show(cb, "\n".join(lines), kb([back("st")]))


# ======================================================================= sozlamalar
SETTING_INPUTS = {
    "dup_days": ("Takrorlanish necha kun ichida tekshirilsin?", 1, 60),
    "min_text_len": ("Minimal matn uzunligi (belgi)?", 0, 1000),
    "interval_region_sec": ("Viloyat kanallari uchun interval (soniya)?", 10, 86400),
    "interval_general_sec": ("Umumiy kanal uchun interval (soniya)?", 10, 86400),
    "joins_per_day": ("Profil kuniga nechta yangi manbaga obuna bo'lsin? (tavsiya: 10–20)", 1, 50),
    "queue_ttl_hours": ("Navbatdagi post necha soatdan keyin eskirgan hisoblansin?", 1, 168),
    "silent_source_days": ("Manba necha kun jim bo'lsa ogohlantirilsin?", 1, 60),
    "ads_daily_limit": ("Bitta kanalda kuniga nechta reklama bo'lishi mumkin?", 1, 20),
    "ads_gap_minutes": ("Reklamalar orasida kamida necha daqiqa bo'lsin?", 0, 1440),
    "ad_price_per_1000": ("1000 obunachi uchun reklama narxi (so'm)?", 0, 100_000_000),
}
TIME_INPUTS = {
    "night": ("🌙 Tungi tanaffus oralig'ini yuboring, masalan: <code>00:00-07:00</code>", "night_start", "night_end"),
    "juma": ("🕌 Juma tanaffusi oralig'ini yuboring, masalan: <code>12:00-13:30</code>", "juma_start", "juma_end"),
}


@router.callback_query(F.data == "se")
async def settings_menu(cb: CallbackQuery, ctx: Ctx) -> None:
    db = ctx.db
    text = "\n".join([
        "⚙️ <b>Sozlamalar</b>", "",
        f"Holat: {'⏸ TO`XTATILGAN' if db.get('paused') else '▶️ ishlayapti'}",
        f"AI: {'✅' if db.get('ai_enabled') else '❌'} ({ctx.ai.model})",
        f"Interval: viloyat {db.get('interval_region_sec')} s, umumiy {db.get('interval_general_sec')} s",
        f"🌙 Tungi tanaffus: {db.get('night_start')}–{db.get('night_end')}",
        f"🕌 Juma tanaffusi: {'✅' if db.get('juma_enabled') else '❌'} {db.get('juma_start')}–{db.get('juma_end')}",
        f"Obuna (qizdirish): kuniga {db.get('joins_per_day')} ta manba",
        f"Navbat muddati: {db.get('queue_ttl_hours')} soat",
        f"Dollar kursi: {db.get('usd_rate')} so'm",
        f"Imzo: {'bor' if db.get('signature') else '❌ yo`q'} · Surat: {'bor' if db.get('image_file_id') else '❌ yo`q'}",
    ])
    await show(cb, text, kb([
        [("▶️ Yoqish" if db.get("paused") else "⏸ To'xtatish", "tg:paused"), ("🩺 Holat", "status")],
        [("✍️ Umumiy imzo", "ses"), ("🖼 Standart surat", "sei")],
        [("🔘 Tugmalar", "seb"), ("🤖 AI xizmatlari", "ai")],
        [("⏱ Interval (viloyat)", "set:interval_region_sec"), ("⏱ Interval (umumiy)", "set:interval_general_sec")],
        [("🌙 Tungi tanaffus", "tm:night"), ("🕌 Juma vaqti", "tm:juma")],
        [("🕌 Juma tanaffusi: " + ("✅" if db.get("juma_enabled") else "❌"), "tg:juma_enabled")],
        [("🎉 Bayramlar", "hol"), ("🐢 Obuna tezligi", "set:joins_per_day")],
        [("⌛ Navbat muddati", "set:queue_ttl_hours"), ("🔕 Jim manba (kun)", "set:silent_source_days")],
        [("🔐 Zaxira admin", "emg"), ("🔄 Kodni yangilash", "upd")],
        back(),
    ]))


TOGGLE_BACK = {"require_contact": "fl", "holidays_enabled": "hol"}


@router.callback_query(F.data.startswith("tg:"))
async def toggle(cb: CallbackQuery, ctx: Ctx) -> None:
    key = cb.data.split(":")[1]
    await ctx.db.set(key, not ctx.db.get(key))
    dest = TOGGLE_BACK.get(key, "se")
    if dest == "fl":
        await filters_menu(cb, ctx)
    elif dest == "hol":
        await holidays_menu(cb, ctx)
    else:
        await settings_menu(cb, ctx)


@router.callback_query(F.data.startswith("set:"))
async def setting_ask(cb: CallbackQuery, ctx: Ctx, state: FSMContext) -> None:
    key = cb.data.split(":")[1]
    prompt, lo, hi = SETTING_INPUTS[key]
    await ask(cb, state, "setting", f"{prompt}\nHozirgi qiymat: <b>{ctx.db.get(key)}</b>", key=key)


@on_input("setting")
async def _setting(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    key = data["key"]
    _, lo, hi = SETTING_INPUTS[key]
    await ctx.db.set(key, parse_int(message.text, lo, hi))
    await state.clear()
    back_to = "fl" if key in ("dup_days", "min_text_len") else ("adp" if key.startswith("ad") else "se")
    await message.answer("✅ Saqlandi.", reply_markup=kb([back(back_to)]))


@router.callback_query(F.data.startswith("tm:"))
async def time_ask(cb: CallbackQuery, state: FSMContext) -> None:
    key = cb.data.split(":")[1]
    await ask(cb, state, "time_range", TIME_INPUTS[key][0], key=key)


@on_input("time_range")
async def _time_range(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    m = re.fullmatch(r"\s*(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})\s*", message.text or "")
    if not m or int(m.group(1)) > 23 or int(m.group(3)) > 23:
        await message.answer("Format: <code>00:00-07:00</code>")
        return
    _, k1, k2 = TIME_INPUTS[data["key"]]
    await ctx.db.set(k1, f"{int(m.group(1)):02d}:{m.group(2)}")
    await ctx.db.set(k2, f"{int(m.group(3)):02d}:{m.group(4)}")
    await state.clear()
    await message.answer("✅ Saqlandi.", reply_markup=kb([back("se")]))


@router.callback_query(F.data == "ses")
async def signature_ask(cb: CallbackQuery, ctx: Ctx, state: FSMContext) -> None:
    cur = ctx.db.get("signature") or "—"
    await ask(cb, state, "signature", f"✍️ Umumiy imzo matnini yuboring (havola va qalin yozuv mumkin).\n\nHozirgi:\n{cur}")


@on_input("signature")
async def _signature(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    await ctx.db.set("signature", "" if (message.text or "").strip() == "-" else message.html_text)
    await state.clear()
    await message.answer("✅ Imzo saqlandi.", reply_markup=kb([back("se")]))


@router.callback_query(F.data == "sei")
async def image_ask(cb: CallbackQuery, state: FSMContext) -> None:
    await ask(cb, state, "image", "🖼 Standart suratni yuboring (rasm sifatida). Har bir post shu surat bilan chiqadi.\n"
                                  "Suratsiz (faqat matn) rejimi uchun: <code>-</code>")


@on_input("image")
async def _image(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    if (message.text or "").strip() == "-":
        await ctx.db.set("image_file_id", None)
    elif message.photo:
        await ctx.db.set("image_file_id", message.photo[-1].file_id)
    else:
        await message.answer("Rasm yuboring.")
        return
    await state.clear()
    await message.answer("✅ Saqlandi.", reply_markup=kb([back("se")]))


# --------------------------------------------------------------------- tugmalar
@router.callback_query(F.data == "seb")
async def buttons_view(cb: CallbackQuery, ctx: Ctx) -> None:
    rows = ctx.db.get("buttons") or []
    lines = ["🔘 <b>Post ostidagi tugmalar</b>", ""]
    for i, row in enumerate(rows, 1):
        lines.append(f"{i}-qator: " + " | ".join(
            f"{b['text']} → {'(post havolasi)' if b['url'] == '{share}' else (b['url'] or '❗ havola yo`q')}" for b in row))
    lines += ["", "Havolasi bo'sh tugma ko'rsatilmaydi.",
              "«Boshqa viloyatlar» uchun jild havolasini (t.me/addlist/...), «E'lon berish» uchun profilingiz "
              "havolasini (t.me/username) kiriting."]
    await show(cb, "\n".join(lines), kb([[("✏️ Tugmalarni o'zgartirish", "sebe")], back("se")]))


@router.callback_query(F.data == "sebe")
async def buttons_edit(cb: CallbackQuery, ctx: Ctx, state: FSMContext) -> None:
    cur = "\n".join(" ;; ".join(f"{b['text']} | {b['url']}" for b in row) for row in ctx.db.get("buttons") or [])
    await ask(cb, state, "buttons",
              "Tugmalarni quyidagi formatda yuboring. Har bir qator — tugmalar qatori; bir qatordagi tugmalar "
              "<code>;;</code> bilan ajratiladi. Ulashish tugmasi uchun havola o'rniga <code>{share}</code> yozing.\n\n"
              f"Hozirgi:\n<code>{html.escape(cur)}</code>")


@on_input("buttons")
async def _buttons(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    rows = []
    for line in (message.text or "").splitlines():
        row = []
        for part in line.split(";;"):
            if "|" not in part:
                continue
            text, url = (x.strip() for x in part.split("|", 1))
            if url and url != "{share}" and not re.match(r"^(https?://|tg://)", url):
                url = "https://" + url
            if text:
                row.append({"text": text[:40], "url": url})
        if row:
            rows.append(row)
    await ctx.db.set("buttons", rows)
    await state.clear()
    await message.answer(f"✅ {sum(len(r) for r in rows)} ta tugma saqlandi.", reply_markup=kb([back("seb")]))


# --------------------------------------------------------------------- bayramlar
@router.callback_query(F.data == "hol")
async def holidays_menu(cb: CallbackQuery, ctx: Ctx) -> None:
    from ..jobs import HOLIDAYS
    rows = await ctx.db.fetchall("SELECT * FROM holidays WHERE posted=0 ORDER BY date")
    lines = ["🎉 <b>Bayram tabriklari</b>: " + ("✅ yoqilgan" if ctx.db.get("holidays_enabled") else "❌ o'chirilgan"),
             f"Tabrik vaqti: {ctx.db.get('holiday_post_time')}", "", "<b>Yaqin bayramlar:</b>"]
    lines += [f"• {HOLIDAYS[r['key']][0]}: {date.fromisoformat(r['date']).strftime('%d.%m.%Y')}"
              f"{' ✅' if r['confirmed'] else ''}" for r in rows] or ["— (60 kun ichida yo'q)"]
    buttons = [[("✏️ " + name, f"het:{key}")] for key, (name, _, _) in HOLIDAYS.items()]
    buttons += [[("🖼 Tabrik surati", "hei")],
                [("Tabriklar: " + ("✅" if ctx.db.get("holidays_enabled") else "❌"), "tg:holidays_enabled")]]
    buttons += [[(f"📅 {HOLIDAYS[r['key']][0]} sanasi", f"hed:{r['key']}:{r['year']}")] for r in rows]
    await show(cb, "\n".join(lines), kb(buttons + [back("se")]))


@router.callback_query(F.data.startswith("het:"))
async def holiday_text_ask(cb: CallbackQuery, ctx: Ctx, state: FSMContext) -> None:
    key = cb.data.split(":")[1]
    cur = (ctx.db.get("holiday_texts") or {}).get(key, "")
    await ask(cb, state, "holiday_text", f"Tabrik matnini yuboring.\n\nHozirgi:\n{cur}", key=key)


@on_input("holiday_text")
async def _holiday_text(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    texts = dict(ctx.db.get("holiday_texts") or {})
    texts[data["key"]] = message.html_text
    await ctx.db.set("holiday_texts", texts)
    await state.clear()
    await message.answer("✅ Saqlandi.", reply_markup=kb([back("hol")]))


@router.callback_query(F.data == "hei")
async def holiday_image_ask(cb: CallbackQuery, state: FSMContext) -> None:
    await ask(cb, state, "holiday_image", "Bayram tabrigi uchun rasm yuboring. Standart suratni ishlatish uchun: <code>-</code>")


@on_input("holiday_image")
async def _holiday_image(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    if (message.text or "").strip() == "-":
        await ctx.db.set("holiday_image_file_id", None)
    elif message.photo:
        await ctx.db.set("holiday_image_file_id", message.photo[-1].file_id)
    else:
        await message.answer("Rasm yuboring.")
        return
    await state.clear()
    await message.answer("✅ Saqlandi.", reply_markup=kb([back("hol")]))


@router.callback_query(F.data.startswith("hok:"))
async def holiday_ok(cb: CallbackQuery, ctx: Ctx) -> None:
    _, key, year = cb.data.split(":")
    await ctx.db.execute("UPDATE holidays SET confirmed=1 WHERE key=? AND year=?", (key, int(year)))
    await cb.answer("Tasdiqlandi ✅")
    await cb.message.edit_reply_markup(reply_markup=None)


@router.callback_query(F.data.startswith("hed:"))
async def holiday_date_ask(cb: CallbackQuery, state: FSMContext) -> None:
    _, key, year = cb.data.split(":")
    await ask(cb, state, "holiday_date", "📅 To'g'ri sanani yuboring, masalan: <code>20.03.2026</code>",
              key=key, year=int(year))


@on_input("holiday_date")
async def _holiday_date(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    try:
        d = datetime.strptime((message.text or "").strip(), "%d.%m.%Y").date()
    except ValueError:
        await message.answer("Format: <code>20.03.2026</code>")
        return
    await ctx.db.execute("UPDATE holidays SET date=?, confirmed=1, year=? WHERE key=? AND year=?",
                         (d.isoformat(), d.year, data["key"], data["year"]))
    await state.clear()
    await message.answer(f"✅ Sana {d.strftime('%d.%m.%Y')} ga o'zgartirildi.", reply_markup=kb([back("hol")]))


# --------------------------------------------------------------------- zaxira admin
@router.callback_query(F.data == "emg")
async def emergency_menu(cb: CallbackQuery, ctx: Ctx) -> None:
    b = ctx.cfg.backup_admin_id
    state = "❌ belgilanmagan (.env faylida BACKUP_ADMIN_ID)" if not b else (
        "🔓 FAOL (boshqaruvga ega)" if ctx.db.get("emergency_active") else
        ("⏳ so'rov yuborilgan" if ctx.db.get("emergency_requested_at") else "🔐 kutish holatida (huquqsiz)"))
    text = ("🔐 <b>Zaxira admin</b>\n\n"
            f"ID: <code>{b or '—'}</code>\nHolat: {state}\n\n"
            "Zaxira admin /favqulodda buyrug'ini yuborsa, sizga xabar keladi. 48 soat ichida rad etmasangiz, "
            "u admin panelni boshqara oladi.")
    rows = []
    if ctx.db.get("emergency_active") or ctx.db.get("emergency_requested_at"):
        rows.append([("❌ Zaxira admin huquqini bekor qilish", "emx")])
    await show(cb, text, kb(rows + [back("se")]))


@router.callback_query(F.data == "emx")
async def emergency_cancel(cb: CallbackQuery, ctx: Ctx) -> None:
    if cb.from_user.id != ctx.cfg.admin_id:
        await cb.answer("Faqat asosiy admin", show_alert=True)
        return
    await ctx.db.set("emergency_requested_at", None)
    await ctx.db.set("emergency_active", False)
    await cb.answer("Bekor qilindi", show_alert=True)
    await emergency_menu(cb, ctx)


@router.message(Command("favqulodda"))
async def emergency_request(message: Message, ctx: Ctx) -> None:
    if message.from_user.id != ctx.cfg.backup_admin_id:
        return
    if ctx.db.get("emergency_active"):
        await message.answer("🔓 Siz allaqachon boshqaruvga egasiz. /start")
        return
    await ctx.db.set("emergency_requested_at", now())
    await message.answer("⏳ So'rov yuborildi. Asosiy admin 48 soat ichida rad etmasa, sizga boshqaruv beriladi.")
    try:
        await ctx.bot.send_message(
            ctx.cfg.admin_id,
            "🚨 <b>Zaxira admin favqulodda kirish so'radi!</b>\n48 soat ichida rad etmasangiz, u admin panelni "
            "boshqara oladi.", reply_markup=kb([[("❌ Rad etish", "emx")]]))
    except Exception:  # noqa: BLE001
        pass
