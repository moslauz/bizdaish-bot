"""Admin panel: bosh menyu, viloyatlar (manbalar), yo'naltirish, kanallar, holat."""
from __future__ import annotations

import asyncio

from aiogram import F, Router
from aiogram.filters import Command, CommandStart
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, ChatMemberUpdated, Message, MessageOriginChannel

from ..context import Ctx
from ..db import now
from ..regions import REGION_BY_SLUG, REGIONS
from .common import ask, on_input, parse_int, show
from .keyboards import back, confirm, kb, main_menu, regions_grid

router = Router(name="panel")
channel_events = Router(name="channel_events")

PAGE = 10


def rname(slug: str) -> str:
    return REGION_BY_SLUG[slug].name if slug in REGION_BY_SLUG else slug


# ======================================================================= bosh menyu
@router.message(CommandStart())
@router.message(Command("menu"))
async def start(message: Message, state: FSMContext, ctx: Ctx) -> None:
    await state.clear()
    from .setup import setup_summary
    await message.answer("🏠 <b>Bizda ish — admin panel</b>" + await setup_summary(ctx), reply_markup=main_menu())


@router.callback_query(F.data == "m")
async def menu_cb(cb: CallbackQuery, state: FSMContext, ctx: Ctx) -> None:
    await state.clear()
    from .setup import setup_summary
    await show(cb, "🏠 <b>Bizda ish — admin panel</b>" + await setup_summary(ctx), main_menu())


@router.message(Command("status"))
@router.callback_query(F.data == "status")
async def status(event: Message | CallbackQuery, ctx: Ctx) -> None:
    db = ctx.db
    ub_ok = await ctx.userbot.healthy()
    queue = await db.fetchone("SELECT COUNT(*) AS c FROM queue")
    ch_all = await db.fetchone("SELECT COUNT(*) AS c, SUM(bot_ok) AS ok FROM channels WHERE active=1")
    src = await db.fetchone("SELECT COUNT(*) AS c, SUM(joined) AS j, SUM(join_error IS NOT NULL) AS e FROM sources")
    today = await db.fetchone(
        "SELECT SUM(kind='received') AS r, SUM(kind='published') AS p FROM events WHERE ts>=?", (now() - 86400,))
    pause = ctx.publisher.pause_reason()
    ai_state = ("✅ " + ctx.ai.model) if (db.get("ai_enabled") and ctx.ai.available) else "⏸ o'chirilgan"
    if ctx.ai.consecutive_failures:
        ai_state += f" (ketma-ket xatolar: {ctx.ai.consecutive_failures})"
    text = "\n".join([
        "🩺 <b>Tizim holati</b>", "",
        f"Userbot: {'✅ ulangan' if ub_ok else '❌ ULANMAGAN (/ulash)'}",
        f"AI: {ai_state}",
        f"Joylash: {'⏸ ' + pause if pause else '▶️ ishlayapti'}",
        f"Kanallar: {ch_all['ok'] or 0}/{ch_all['c']} ishlayapti",
        f"Manbalar: {src['j'] or 0} ta ulangan, {(src['c'] or 0) - (src['j'] or 0) - (src['e'] or 0)} ta navbatda, "
        f"{src['e'] or 0} ta xato",
        f"Navbat: {queue['c']} ta",
        f"Oxirgi 24 soat: 📥 {today['r'] or 0} keldi, ✅ {today['p'] or 0} joylandi",
    ])
    await show(event, text, kb([back()]))


# ======================================================================= viloyatlar (manbalar)
@router.callback_query(F.data == "rg")
async def regions_list(cb: CallbackQuery, ctx: Ctx) -> None:
    rows = await ctx.db.fetchall("SELECT region, COUNT(*) AS c FROM sources GROUP BY region")
    counts = {r["region"]: str(r["c"]) for r in rows}
    await show(cb, "📍 <b>Viloyatlar</b>\n\nViloyatni tanlang va hamkor kanallarni qo'shing.",
               kb(regions_grid("rg", counts) + [back()]))


def _src_status(s) -> str:
    if s["join_error"]:
        return "❌"
    if not s["joined"]:
        return "⏳"
    return "✅" if s["active"] else "⏸"


@router.callback_query(F.data.startswith("rg:"))
async def region_view(cb: CallbackQuery, ctx: Ctx, target: str | None = None) -> None:
    parts = (target or cb.data).split(":")
    slug, page = parts[1], int(parts[2]) if len(parts) > 2 else 0
    total = (await ctx.db.fetchone("SELECT COUNT(*) AS c FROM sources WHERE region=?", (slug,)))["c"]
    rows = await ctx.db.fetchall(
        "SELECT * FROM sources WHERE region=? ORDER BY id LIMIT ? OFFSET ?", (slug, PAGE, page * PAGE))
    since = now() - 86400
    lines = [f"📍 <b>{rname(slug)}</b> — {total} ta manba", ""]
    buttons = []
    for i, s in enumerate(rows, start=page * PAGE + 1):
        cnt = 0
        if s["chat_id"]:
            cnt = (await ctx.db.fetchone(
                "SELECT COUNT(*) AS c FROM events WHERE kind='received' AND source_chat_id=? AND ts>=?",
                (s["chat_id"], since)))["c"]
        name = s["title"] or s["username"] or s["invite"]
        lines.append(f"{i}. {_src_status(s)} {name} — 📥 bugun: {cnt}")
        buttons.append([(f"{i}. {name[:30]}", f"sv:{s['id']}")])
    if not rows:
        lines.append("Hozircha manba yo'q.")
    lines += ["", "✅ faol · ⏸ to'xtatilgan · ⏳ obuna navbatida · ❌ xato"]
    nav = []
    if page > 0:
        nav.append(("⬅️", f"rg:{slug}:{page - 1}"))
    if (page + 1) * PAGE < total:
        nav.append(("➡️", f"rg:{slug}:{page + 1}"))
    await show(cb, "\n".join(lines), kb(buttons + [nav, [("➕ Kanal qo'shish", f"sa:{slug}")], back("rg")]))


@router.callback_query(F.data.startswith("sa:"))
async def source_add(cb: CallbackQuery, state: FSMContext) -> None:
    slug = cb.data.split(":")[1]
    await ask(cb, state, "add_sources",
              f"📍 <b>{rname(slug)}</b> uchun hamkor kanallarni yuboring.\n\n"
              "• Bir yoki bir nechta @username (har biri yangi qatorda yoki vergul bilan);\n"
              "• yopiq kanal uchun taklif havolasi (t.me/+...);\n"
              "• yoki kanaldan bitta postni shu yerga forward qiling.", region=slug)


@on_input("add_sources")
async def _add_sources(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    region = data["region"]
    tokens: list[str] = []
    origin = message.forward_origin
    if isinstance(origin, MessageOriginChannel):
        if origin.chat.username:
            tokens = ["@" + origin.chat.username]
        else:
            await message.answer("🔒 Bu yopiq kanal. Uning taklif havolasini (t.me/+...) yuboring.")
            return
    else:
        raw = (message.text or "").replace(",", "\n").replace(" ", "\n")
        tokens = [t.strip() for t in raw.splitlines() if t.strip()]
    added, bad, exists = [], [], []
    for t in tokens:
        parsed = ctx.userbot.parse_ref(t)
        if not parsed:
            bad.append(t)
            continue
        kind, value = parsed
        dup = await ctx.db.fetchone(
            "SELECT region FROM sources WHERE invite=? OR (username IS NOT NULL AND username=?)", (t, value))
        if dup:
            exists.append(f"{t} — allaqachon {rname(dup['region'])}da bor")
            continue
        await ctx.db.execute("INSERT INTO sources(invite, username, region, added_at) VALUES(?,?,?,?)",
                             (t, value if kind == "public" else None, region, now()))
        added.append(t)
    await state.clear()
    per_day = ctx.db.get("joins_per_day")
    lines = [f"📍 <b>{rname(region)}</b>"]
    if added:
        lines.append(f"✅ {len(added)} ta qo'shildi. Profil ularga asta-sekin obuna bo'ladi "
                     f"(kuniga {per_day} tagacha, bloklanmaslik uchun).")
    for x in exists:
        lines.append(f"⚠️ {x}")
    for x in bad:
        lines.append(f"❌ {x} — tushunarsiz havola")
    await message.answer("\n".join(lines), reply_markup=kb([[("📍 Viloyatga qaytish", f"rg:{region}")], back()]))
    if added:
        asyncio.create_task(ctx.userbot.join_pending())


@router.callback_query(F.data.startswith("sv:"))
async def source_view(cb: CallbackQuery, ctx: Ctx, target: str | None = None) -> None:
    sid = int((target or cb.data).split(":")[1])
    s = await ctx.db.fetchone("SELECT * FROM sources WHERE id=?", (sid,))
    if not s:
        await cb.answer("Topilmadi")
        return
    stats = {"r": 0, "p": 0, "rj": 0}
    if s["chat_id"]:
        row = await ctx.db.fetchone(
            "SELECT SUM(status<>'processing') AS r, SUM(status IN ('published','closed','queued')) AS p, "
            "SUM(status IN ('rejected','duplicate')) AS rj FROM posts WHERE source_chat_id=? AND created_at>=?",
            (s["chat_id"], now() - 30 * 86400))
        stats = {k: row[k] or 0 for k in ("r", "p", "rj")}
    status = {"❌": f"❌ Xato: {s['join_error']}", "⏳": "⏳ Obuna navbatida", "✅": "✅ Faol",
              "⏸": "⏸ To'xtatilgan"}[_src_status(s)]
    text = "\n".join([
        f"📡 <b>{s['title'] or s['username'] or s['invite']}</b>",
        f"Havola: {s['invite']}",
        f"Viloyat: {rname(s['region'])}",
        f"Holat: {status}", "",
        "<b>Oxirgi 30 kun:</b>",
        f"📥 Kelgan: {stats['r']}  ✅ O'tgan: {stats['p']}  🚫 Rad/takror: {stats['rj']}",
    ])
    toggle = ("▶️ Yoqish", f"sp:{sid}") if not s["active"] else ("⏸ To'xtatish", f"sp:{sid}")
    rows = [[toggle, ("🔄 Ko'chirish", f"sm:{sid}")], [("🗑 O'chirish", f"sd:{sid}")]]
    if s["join_error"]:
        rows.insert(0, [("🔁 Qayta urinish", f"sr:{sid}")])
    await show(cb, text, kb(rows + [back(f"rg:{s['region']}")]))


@router.callback_query(F.data.startswith("sp:"))
async def source_pause(cb: CallbackQuery, ctx: Ctx) -> None:
    sid = int(cb.data.split(":")[1])
    await ctx.db.execute("UPDATE sources SET active=1-active WHERE id=?", (sid,))
    await ctx.userbot.reload_sources()
    await source_view(cb, ctx, target=f"sv:{sid}")


@router.callback_query(F.data.startswith("sr:"))
async def source_retry(cb: CallbackQuery, ctx: Ctx) -> None:
    sid = int(cb.data.split(":")[1])
    await ctx.db.execute("UPDATE sources SET join_error=NULL WHERE id=?", (sid,))
    asyncio.create_task(ctx.userbot.join_pending())
    await cb.answer("Qayta urinilmoqda")
    await source_view(cb, ctx, target=f"sv:{sid}")


@router.callback_query(F.data.startswith("sm:"))
async def source_move(cb: CallbackQuery) -> None:
    sid = cb.data.split(":")[1]
    await show(cb, "🔄 Qaysi viloyatga ko'chiramiz?", kb(regions_grid(f"smv:{sid}") + [back(f"sv:{sid}")]))


@router.callback_query(F.data.startswith("smv:"))
async def source_move_do(cb: CallbackQuery, ctx: Ctx) -> None:
    _, sid, slug = cb.data.split(":")
    await ctx.db.execute("UPDATE sources SET region=? WHERE id=?", (slug, int(sid)))
    await ctx.userbot.reload_sources()
    await cb.answer(f"{rname(slug)}ga ko'chirildi")
    await source_view(cb, ctx, target=f"sv:{sid}")


@router.callback_query(F.data.startswith("sd:"))
async def source_delete(cb: CallbackQuery) -> None:
    sid = cb.data.split(":")[1]
    await show(cb, "🗑 Rostdan ham bu manba o'chirilsinmi?", confirm(f"sdy:{sid}", f"sv:{sid}"))


@router.callback_query(F.data.startswith("sdy:"))
async def source_delete_do(cb: CallbackQuery, ctx: Ctx) -> None:
    sid = int(cb.data.split(":")[1])
    s = await ctx.db.fetchone("SELECT region FROM sources WHERE id=?", (sid,))
    await ctx.db.execute("DELETE FROM sources WHERE id=?", (sid,))
    await ctx.userbot.reload_sources()
    await cb.answer("O'chirildi")
    await region_view(cb, ctx, target=f"rg:{s['region'] if s else 'butun'}")


# ======================================================================= yo'naltirish
@router.callback_query(F.data == "rt")
async def routes_list(cb: CallbackQuery, ctx: Ctx) -> None:
    lines = ["🔀 <b>Yo'naltirish</b>", ""]
    for r in REGIONS:
        chans = await ctx.db.fetchall(
            "SELECT c.title, c.username FROM routes rt JOIN channels c ON c.chat_id=rt.channel_id WHERE rt.region=?",
            (r.slug,))
        rs = await ctx.db.region_setting(r.slug)
        target = ", ".join("@" + c["username"] if c["username"] else c["title"] for c in chans) or "❌ ulanmagan"
        mark = "" if rs["active"] else " ⏸"
        lines.append(f"{r.name}{mark} → {target}")
    general = ctx.db.get("general_channel_id")
    g = await ctx.db.fetchone("SELECT title FROM channels WHERE chat_id=?", (general,)) if general else None
    lines += ["", f"🌐 Umumiy kanal: {g['title'] if g else '❌ belgilanmagan (Mening kanallarim bo`limida)'}"]
    await show(cb, "\n".join(lines), kb(regions_grid("rt", include_butun=False) + [back()]))


@router.callback_query(F.data.startswith("rt:"))
async def route_view(cb: CallbackQuery, ctx: Ctx, target: str | None = None) -> None:
    slug = (target or cb.data).split(":")[1]
    chans = await ctx.db.fetchall("SELECT * FROM channels ORDER BY title")
    linked = {r["channel_id"] for r in await ctx.db.fetchall("SELECT channel_id FROM routes WHERE region=?", (slug,))}
    rs = await ctx.db.region_setting(slug)
    general = ctx.db.get("general_channel_id")
    rows = []
    for c in chans:
        if c["chat_id"] == general:
            continue
        mark = "✅ " if c["chat_id"] in linked else "▫️ "
        rows.append([(mark + (c["title"] or str(c["chat_id"]))[:35], f"rtt:{slug}:{c['chat_id']}")])
    if not rows:
        rows.append([("Kanal yo'q — botni kanalga admin qiling", "ch")])
    rows.append([("🌐 Umumiy kanalga ham: " + ("✅" if rs["to_general"] else "❌"), f"rtg:{slug}")])
    rows.append([("Viloyat: " + ("▶️ yoqilgan" if rs["active"] else "⏸ o'chirilgan"), f"rta:{slug}")])
    await show(cb, f"🔀 <b>{rname(slug)}</b>\n\nKanalni bir bosishda ulang yoki uzing:", kb(rows + [back("rt")]))


@router.callback_query(F.data.startswith("rtt:"))
async def route_toggle(cb: CallbackQuery, ctx: Ctx) -> None:
    _, slug, chat_id = cb.data.split(":")
    chat_id = int(chat_id)
    exists = await ctx.db.fetchone("SELECT 1 FROM routes WHERE region=? AND channel_id=?", (slug, chat_id))
    if exists:
        await ctx.db.execute("DELETE FROM routes WHERE region=? AND channel_id=?", (slug, chat_id))
        await cb.answer("Uzildi")
    else:
        await ctx.db.execute("INSERT INTO routes(region, channel_id) VALUES(?,?)", (slug, chat_id))
        n = await ctx.processor.enqueue_unrouted(slug)
        await cb.answer("Ulandi" + (f", {n} ta kutayotgan post navbatga qo'yildi" if n else ""), show_alert=bool(n))
    await route_view(cb, ctx, target=f"rt:{slug}")


@router.callback_query(F.data.startswith("rtg:") | F.data.startswith("rta:"))
async def route_flags(cb: CallbackQuery, ctx: Ctx) -> None:
    kind, slug = cb.data.split(":")
    field = "to_general" if kind == "rtg" else "active"
    rs = await ctx.db.region_setting(slug)
    await ctx.db.set_region_setting(slug, field, 0 if rs[field] else 1)
    await route_view(cb, ctx, target=f"rt:{slug}")


# ======================================================================= mening kanallarim
@router.callback_query(F.data == "ch")
async def channels_list(cb: CallbackQuery, ctx: Ctx) -> None:
    chans = await ctx.db.fetchall("SELECT * FROM channels ORDER BY title")
    general = ctx.db.get("general_channel_id")
    rows = []
    for c in chans:
        mark = "🌐 " if c["chat_id"] == general else ""
        state = "✅" if c["active"] and c["bot_ok"] else ("⚠️" if not c["bot_ok"] else "⏸")
        rows.append([(f"{state} {mark}{(c['title'] or '')[:35]}", f"cv:{c['chat_id']}")])
    text = ("📢 <b>Mening kanallarim</b>\n\nYangi kanal qo'shish uchun botni kanalga admin qiling "
            "(post joylash, tahrirlash, o'chirish huquqlari bilan) — kanal shu yerda o'zi paydo bo'ladi.")
    await show(cb, text, kb(rows + [back()]))


@router.callback_query(F.data.startswith("cv:"))
async def channel_view(cb: CallbackQuery, ctx: Ctx, target: str | None = None) -> None:
    chat_id = int((target or cb.data).split(":")[1])
    c = await ctx.db.fetchone("SELECT * FROM channels WHERE chat_id=?", (chat_id,))
    if not c:
        await cb.answer("Topilmadi")
        return
    general = ctx.db.get("general_channel_id")
    is_general = chat_id == general
    regions = [rname(r["region"]) for r in await ctx.db.fetchall("SELECT region FROM routes WHERE channel_id=?",
                                                                 (chat_id,))]
    default_int = ctx.db.get("interval_general_sec" if is_general else "interval_region_sec")
    text = "\n".join([
        f"📢 <b>{c['title']}</b>" + (" — 🌐 UMUMIY KANAL" if is_general else ""),
        f"Username: @{c['username']}" if c["username"] else "Yopiq kanal",
        f"Bot: {'✅ admin' if c['bot_ok'] else '⚠️ huquqi yo`q'}",
        f"Holat: {'▶️ faol' if c['active'] else '⏸ to`xtatilgan'}",
        f"Viloyatlar: {', '.join(regions) or '—'}",
        f"Interval: {c['interval_sec'] or default_int} soniya" + ("" if c["interval_sec"] else " (standart)"),
        f"Kunlik limit: {c['daily_limit'] or 'yo`q'}",
        f"Imzo: {'alohida' if c['signature'] else 'umumiy'}",
        f"Surat: {'alohida' if c['image_file_id'] else 'umumiy'}",
    ])
    rows = [
        [("✍️ Imzo", f"cs:{chat_id}"), ("🖼 Surat", f"ci:{chat_id}")],
        [("⏱ Interval", f"cn:{chat_id}"), ("📈 Kunlik limit", f"cl:{chat_id}")],
        [("⏸ To'xtatish" if c["active"] else "▶️ Yoqish", f"ca:{chat_id}")],
        [("🌐 Umumiy kanal qilish", f"cg:{chat_id}")] if not is_general else [],
        [("♻️ Alohida sozlamalarni tozalash", f"cr:{chat_id}")],
    ]
    await show(cb, text, kb(rows + [back("ch")]))


@router.callback_query(F.data.startswith("ca:"))
async def channel_toggle(cb: CallbackQuery, ctx: Ctx) -> None:
    chat_id = int(cb.data.split(":")[1])
    await ctx.db.execute("UPDATE channels SET active=1-active WHERE chat_id=?", (chat_id,))
    await channel_view(cb, ctx, target=f"cv:{chat_id}")


@router.callback_query(F.data.startswith("cg:"))
async def channel_general(cb: CallbackQuery, ctx: Ctx) -> None:
    chat_id = int(cb.data.split(":")[1])
    await ctx.db.set("general_channel_id", chat_id)
    await ctx.db.execute("DELETE FROM routes WHERE channel_id=?", (chat_id,))
    await cb.answer("Umumiy kanal belgilandi")
    await channel_view(cb, ctx, target=f"cv:{chat_id}")


@router.callback_query(F.data.startswith("cr:"))
async def channel_reset(cb: CallbackQuery, ctx: Ctx) -> None:
    chat_id = int(cb.data.split(":")[1])
    await ctx.db.execute("UPDATE channels SET signature=NULL, image_file_id=NULL, interval_sec=NULL, "
                         "daily_limit=NULL WHERE chat_id=?", (chat_id,))
    await channel_view(cb, ctx, target=f"cv:{chat_id}")


@router.callback_query(F.data.startswith("cs:"))
async def channel_signature(cb: CallbackQuery, state: FSMContext) -> None:
    await ask(cb, state, "ch_signature", "✍️ Bu kanal uchun imzo matnini yuboring (havola va qalin yozuv mumkin).\n"
                                         "Umumiy imzoga qaytish uchun: <code>-</code>", chat_id=int(cb.data.split(":")[1]))


@on_input("ch_signature")
async def _ch_signature(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    value = None if (message.text or "").strip() == "-" else message.html_text
    await ctx.db.execute("UPDATE channels SET signature=? WHERE chat_id=?", (value, data["chat_id"]))
    await state.clear()
    await message.answer("✅ Saqlandi.", reply_markup=kb([[("⬅️ Kanalga qaytish", f"cv:{data['chat_id']}")]]))


@router.callback_query(F.data.startswith("ci:"))
async def channel_image(cb: CallbackQuery, state: FSMContext) -> None:
    await ask(cb, state, "ch_image", "🖼 Bu kanal uchun standart suratni yuboring.\nUmumiy suratga qaytish uchun: <code>-</code>",
              chat_id=int(cb.data.split(":")[1]))


@on_input("ch_image")
async def _ch_image(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    if (message.text or "").strip() == "-":
        file_id = None
    elif message.photo:
        file_id = message.photo[-1].file_id
    else:
        await message.answer("Surat yuboring (fayl emas, rasm sifatida).")
        return
    await ctx.db.execute("UPDATE channels SET image_file_id=? WHERE chat_id=?", (file_id, data["chat_id"]))
    await state.clear()
    await message.answer("✅ Saqlandi.", reply_markup=kb([[("⬅️ Kanalga qaytish", f"cv:{data['chat_id']}")]]))


@router.callback_query(F.data.startswith("cn:") | F.data.startswith("cl:"))
async def channel_numbers(cb: CallbackQuery, state: FSMContext) -> None:
    kind, chat_id = cb.data.split(":")
    if kind == "cn":
        await ask(cb, state, "ch_number", "⏱ Postlar orasidagi intervalni soniyada yuboring (masalan, 180).\n"
                                          "Standartga qaytish: <code>0</code>", chat_id=int(chat_id), field="interval_sec")
    else:
        await ask(cb, state, "ch_number", "📈 Kunlik post limitini yuboring.\nLimitsiz: <code>0</code>",
                  chat_id=int(chat_id), field="daily_limit")


@on_input("ch_number")
async def _ch_number(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    v = parse_int(message.text, 0, 100000)
    assert data["field"] in ("interval_sec", "daily_limit")
    await ctx.db.execute(f"UPDATE channels SET {data['field']}=? WHERE chat_id=?", (v or None, data["chat_id"]))
    await state.clear()
    await message.answer("✅ Saqlandi.", reply_markup=kb([[("⬅️ Kanalga qaytish", f"cv:{data['chat_id']}")]]))


# ======================================================================= bot kanalga qo'shilganda
@channel_events.my_chat_member()
async def on_my_chat_member(update: ChatMemberUpdated, ctx: Ctx) -> None:
    chat = update.chat
    if chat.type != "channel":
        return
    status = update.new_chat_member.status
    if status == "administrator":
        can_post = getattr(update.new_chat_member, "can_post_messages", True)
        can_edit = getattr(update.new_chat_member, "can_edit_messages", True)
        exists = await ctx.db.fetchone("SELECT chat_id FROM channels WHERE chat_id=?", (chat.id,))
        if exists:
            await ctx.db.execute("UPDATE channels SET title=?, username=?, bot_ok=1 WHERE chat_id=?",
                                 (chat.title, (chat.username or "").lower() or None, chat.id))
        else:
            await ctx.db.execute("INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)",
                                 (chat.id, (chat.username or "").lower() or None, chat.title, now()))
        warn = "" if (can_post and can_edit) else "\n⚠️ Botga «xabar joylash» va «tahrirlash» huquqlarini bering!"
        await ctx.notify(f"📢 Yangi kanal ulandi: <b>{chat.title}</b>{warn}\n"
                         "🔀 Yo'naltirish bo'limida viloyatga ulang yoki umumiy kanal qilib belgilang.")
        asyncio.create_task(ctx.userbot.ensure_member(chat.username))
    elif status in ("left", "kicked", "member", "restricted"):
        await ctx.db.execute("UPDATE channels SET bot_ok=0 WHERE chat_id=?", (chat.id,))
        await ctx.notify(f"⚠️ Bot «{chat.title}» kanalida adminlikdan chiqarildi! Postlar u yerga chiqmaydi.")
