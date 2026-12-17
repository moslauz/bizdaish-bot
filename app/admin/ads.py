"""Admin panel: reklama (yaratish, rejalashtirish, kalendar, narxlar, hisobot)."""
from __future__ import annotations

import html
import json
import re
from datetime import datetime, timedelta

from aiogram import F, Router
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from ..ai import AIError
from ..context import Ctx
from ..db import now
from .common import Input, ask, on_input, parse_int, show
from .keyboards import back, kb

router = Router(name="ads")


@router.callback_query(F.data == "ad")
async def ads_menu(cb: CallbackQuery, ctx: Ctx) -> None:
    rows = await ctx.db.fetchall(
        "SELECT * FROM ads WHERE status IN ('scheduled','running') ORDER BY start_at")
    lines = ["💰 <b>Reklama</b>", ""]
    buttons = []
    for a in rows:
        when = datetime.fromtimestamp(a["start_at"], ctx.cfg.tz).strftime("%d.%m %H:%M")
        icon = "🕒" if a["status"] == "scheduled" else "▶️"
        lines.append(f"{icon} #{a['id']} {html.escape(a['title'] or '')} — {when}, {len(json.loads(a['channels_json']))} kanal")
        buttons.append([(f"{icon} #{a['id']} {a['title'][:30]}", f"adv:{a['id']}")])
    if not rows:
        lines.append("Rejalashtirilgan reklama yo'q.")
    await show(cb, "\n".join(lines), kb(buttons + [
        [("➕ Yangi reklama", "adn")],
        [("📜 Tugaganlar", "adh"), ("💵 Narxlar", "adp")],
        back()]))


@router.callback_query(F.data == "adh")
async def ads_history(cb: CallbackQuery, ctx: Ctx) -> None:
    rows = await ctx.db.fetchall("SELECT * FROM ads WHERE status IN ('done','cancelled') ORDER BY id DESC LIMIT 15")
    buttons = [[(f"{'✅' if a['status'] == 'done' else '✖️'} #{a['id']} {a['title'][:30]}", f"adv:{a['id']}")]
               for a in rows]
    await show(cb, "📜 <b>Tugagan reklamalar</b>", kb(buttons + [back("ad")]))


@router.callback_query(F.data.startswith("adv:"))
async def ad_view(cb: CallbackQuery, ctx: Ctx) -> None:
    ad_id = int(cb.data.split(":")[1])
    a = await ctx.db.fetchone("SELECT * FROM ads WHERE id=?", (ad_id,))
    if not a:
        await cb.answer("Topilmadi")
        return
    chans = json.loads(a["channels_json"])
    titles = [r["title"] for r in await ctx.db.fetchall(
        f"SELECT title FROM channels WHERE chat_id IN ({','.join('?' * len(chans))})", chans)]
    when = datetime.fromtimestamp(a["start_at"], ctx.cfg.tz).strftime("%d.%m.%Y %H:%M")
    status = {"scheduled": "🕒 rejalashtirilgan", "running": "▶️ efirda", "done": "✅ tugagan",
              "cancelled": "✖️ bekor qilingan"}[a["status"]]
    text = "\n".join([
        f"💰 <b>Reklama #{ad_id}</b> — {html.escape(a['title'])}",
        f"Holat: {status}", f"Vaqt: {when}",
        f"Pin: {a['pin_hours']} soat" if a["pin_hours"] else "Pin: yo'q",
        f"O'chirish: {a['delete_hours']} soatdan keyin" if a["delete_hours"] else "O'chirish: yo'q",
        f"Kanallar: {', '.join(titles)}",
    ])
    rows = [[("👁 Ko'rib chiqish", f"adpv:{ad_id}")]]
    if a["status"] == "scheduled":
        rows.append([("✖️ Bekor qilish", f"adc:{ad_id}")])
    if a["status"] in ("running", "done"):
        rows.append([("📊 Hisobot", f"adr:{ad_id}")])
    await show(cb, text, kb(rows + [back("ad")]))


@router.callback_query(F.data.startswith("adpv:"))
async def ad_preview(cb: CallbackQuery, ctx: Ctx) -> None:
    a = await ctx.db.fetchone("SELECT * FROM ads WHERE id=?", (int(cb.data.split(":")[1]),))
    await ctx.bot.copy_message(cb.from_user.id, a["from_chat_id"], a["from_message_id"],
                               reply_markup=ctx.publisher.markup(None, json.loads(a["buttons_json"] or "[]")))
    await cb.answer()


@router.callback_query(F.data.startswith("adc:"))
async def ad_cancel(cb: CallbackQuery, ctx: Ctx) -> None:
    ad_id = int(cb.data.split(":")[1])
    await ctx.db.execute("UPDATE ads SET status='cancelled' WHERE id=? AND status='scheduled'", (ad_id,))
    await cb.answer("Bekor qilindi")
    await ads_menu(cb, ctx)


@router.callback_query(F.data.startswith("adr:"))
async def ad_report(cb: CallbackQuery, ctx: Ctx) -> None:
    await cb.answer("Hisoblanmoqda…")
    text = await ctx.jobs.ad_report(int(cb.data.split(":")[1]))
    await cb.message.answer(text, reply_markup=kb([back("ad")]))


@router.callback_query(F.data == "adp")
async def ad_prices(cb: CallbackQuery, ctx: Ctx) -> None:
    await cb.answer("Hisoblanmoqda…")
    rate = int(ctx.db.get("ad_price_per_1000") or 0)
    chans = await ctx.db.fetchall("SELECT chat_id, title FROM channels WHERE active=1 ORDER BY title")
    lines = ["💵 <b>Reklama narxlari</b>", f"1000 obunachi uchun: <b>{rate:,} so'm</b>".replace(",", " "), ""]
    total = 0
    for c in chans:
        try:
            n = await ctx.bot.get_chat_member_count(c["chat_id"])
        except Exception:  # noqa: BLE001
            n = 0
        price = round(n / 1000 * rate, -3)
        total += price
        lines.append(f"• {html.escape(c['title'] or '')}: {n} obunachi → <b>{int(price):,}</b> so'm".replace(",", " "))
    lines += ["", f"🔥 Hamma kanallar: <b>{int(total):,}</b> so'm".replace(",", " "),
              "", f"Kunlik limit: {ctx.db.get('ads_daily_limit')} ta/kanal · Oraliq: {ctx.db.get('ads_gap_minutes')} daq."]
    await cb.message.answer("\n".join(lines), reply_markup=kb([
        [("✏️ Narx (1000 obunachi)", "set:ad_price_per_1000")],
        [("📈 Kunlik limit", "set:ads_daily_limit"), ("↔️ Oraliq", "set:ads_gap_minutes")],
        back("ad")]))


# ======================================================================= yangi reklama
@router.callback_query(F.data == "adn")
async def ad_new(cb: CallbackQuery, state: FSMContext) -> None:
    await ask(cb, state, "ad_post",
              "1/6. Reklama postini yuboring (matn, rasm yoki video — xuddi kanalda chiqishi kerak bo'lgan ko'rinishda).\n"
              "⚠️ Reklama efirga chiqquncha bu xabarni o'chirmang.")


@on_input("ad_post")
async def _ad_post(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    text = message.html_text if (message.text or message.caption) else ""
    image = None
    note = ""
    if message.photo:
        buf = await ctx.bot.download(message.photo[-1].file_id)
        image = buf.read()
    elif message.video or message.animation or message.document:
        note = "\n⚠️ Video/fayl ichini AI tekshira olmaydi — uni o'zingiz ko'rib chiqing."
    # 1) so'zlar ro'yxati
    from .. import filters as Fl
    w = Fl.find_word(await ctx.db.words("halal"), text or "")
    if w:
        await state.clear()
        await message.answer(f"🕌 Reklama halollik filtridan o'tmadi: «{w}».\nTuzatib, qaytadan yuboring.",
                             reply_markup=kb([back("ad")]))
        return
    # 2) AI (matn + rasm)
    if ctx.db.get("ai_enabled") and ctx.ai.available:
        await message.answer("🔎 AI tekshirmoqda…")
        try:
            res = await ctx.ai.check_ad(text, image)
        except AIError as e:
            res = None
            note += f"\n⚠️ AI tekshira olmadi ({e}). O'zingiz ko'rib chiqing."
        else:
            if res is None or not res.halal_ok:
                await state.clear()
                reason = res.reason if res else "AI rad etdi"
                await message.answer(f"🕌 Reklama halollik filtridan o'tmadi: {html.escape(reason)}",
                                     reply_markup=kb([back("ad")]))
                return
    await state.update_data(action="ad_buttons", from_chat_id=message.chat.id, from_message_id=message.message_id)
    await message.answer("✅ Halollik tekshiruvidan o'tdi." + note + "\n\n"
                         "2/6. Reklama tugmalari: har bir qatorda <code>Matn | https://havola</code>.\n"
                         "Tugma kerak bo'lmasa: <code>-</code>")


@on_input("ad_buttons")
async def _ad_buttons(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    rows = []
    if (message.text or "").strip() != "-":
        for line in (message.text or "").splitlines():
            if "|" in line:
                t, u = (x.strip() for x in line.split("|", 1))
                if not re.match(r"^(https?://|tg://)", u):
                    u = "https://" + u
                rows.append([{"text": t[:40], "url": u}])
    await state.update_data(action="ad_channels", buttons=rows, channels=[])
    await _show_channel_picker(message, ctx, [])


async def _show_channel_picker(target: Message | CallbackQuery, ctx: Ctx, selected: list[int]) -> None:
    chans = await ctx.db.fetchall("SELECT chat_id, title FROM channels WHERE active=1 AND bot_ok=1 ORDER BY title")
    rows = [[(("☑️ " if c["chat_id"] in selected else "▫️ ") + (c["title"] or "")[:35], f"adch:{c['chat_id']}")]
            for c in chans]
    rows.append([("🔥 Hammasi", "adch:all"), ("✅ Tayyor", "adch:ok")])
    text = f"3/6. Kanallarni tanlang (tanlangan: {len(selected)})"
    if isinstance(target, CallbackQuery):
        await show(target, text, kb(rows))
    else:
        await target.answer(text, reply_markup=kb(rows))


@router.callback_query(Input.waiting, F.data.startswith("adch:"))
async def ad_channels_pick(cb: CallbackQuery, ctx: Ctx, state: FSMContext) -> None:
    data = await state.get_data()
    if data.get("action") != "ad_channels":
        await cb.answer()
        return
    selected: list[int] = list(data.get("channels") or [])
    val = cb.data.split(":")[1]
    if val == "ok":
        if not selected:
            await cb.answer("Kamida bitta kanal tanlang", show_alert=True)
            return
        await state.update_data(action="ad_time")
        await cb.message.answer("4/6. Reklama vaqti: <code>hozir</code>, <code>18:30</code> (bugun/ertaga) yoki "
                                "<code>25.12 10:00</code>")
        await cb.answer()
        return
    if val == "all":
        chans = await ctx.db.fetchall("SELECT chat_id FROM channels WHERE active=1 AND bot_ok=1")
        selected = [c["chat_id"] for c in chans]
    else:
        cid = int(val)
        selected = [c for c in selected if c != cid] if cid in selected else selected + [cid]
    await state.update_data(channels=selected)
    await _show_channel_picker(cb, ctx, selected)


@on_input("ad_channels")
async def _ad_channels_text(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    await message.answer("Yuqoridagi tugmalardan kanallarni tanlang va «✅ Tayyor»ni bosing.")


def parse_when(text: str, tz) -> datetime | None:
    t = (text or "").strip().lower()
    cur = datetime.now(tz)
    if t in ("hozir", "now"):
        return cur
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", t)
    if m:
        d = cur.replace(hour=int(m.group(1)), minute=int(m.group(2)), second=0, microsecond=0)
        return d if d > cur else d + timedelta(days=1)
    m = re.fullmatch(r"(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+(\d{1,2}):(\d{2})", t)
    if m:
        year = int(m.group(3)) if m.group(3) else cur.year
        d = datetime(year, int(m.group(2)), int(m.group(1)), int(m.group(4)), int(m.group(5)), tzinfo=tz)
        if d < cur - timedelta(minutes=5) and not m.group(3):
            d = d.replace(year=year + 1)
        return d
    return None


async def check_calendar(ctx: Ctx, channels: list[int], start: int) -> list[str]:
    """Bir vaqtga ikki reklama tushmasligi va kunlik limitni tekshiradi."""
    gap = int(ctx.db.get("ads_gap_minutes")) * 60
    limit = int(ctx.db.get("ads_daily_limit"))
    day = datetime.fromtimestamp(start, ctx.cfg.tz).replace(hour=0, minute=0, second=0, microsecond=0)
    d0, d1 = int(day.timestamp()), int((day + timedelta(days=1)).timestamp())
    others = await ctx.db.fetchall("SELECT * FROM ads WHERE status IN ('scheduled','running','done') "
                                   "AND start_at BETWEEN ? AND ?", (d0 - gap, d1 + gap))
    problems = []
    for ch in channels:
        title = (await ctx.db.fetchone("SELECT title FROM channels WHERE chat_id=?", (ch,)))["title"]
        same = [a for a in others if ch in json.loads(a["channels_json"])]
        if sum(1 for a in same if d0 <= a["start_at"] < d1) >= limit:
            problems.append(f"• {title}: bu kunga {limit} ta reklama limiti to'lgan")
            continue
        near = [a for a in same if abs(a["start_at"] - start) < gap]
        if near:
            t = datetime.fromtimestamp(near[0]["start_at"], ctx.cfg.tz).strftime("%H:%M")
            problems.append(f"• {title}: {t} da boshqa reklama bor (#{near[0]['id']})")
    return problems


@on_input("ad_time")
async def _ad_time(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    when = parse_when(message.text, ctx.cfg.tz)
    if not when:
        await message.answer("Format: <code>hozir</code>, <code>18:30</code> yoki <code>25.12 10:00</code>")
        return
    start = int(when.timestamp())
    problems = await check_calendar(ctx, data["channels"], start)
    if problems:
        await message.answer("📅 Bu vaqt band:\n" + "\n".join(problems) + "\n\nBoshqa vaqt yuboring.")
        return
    warn = ""
    from ..publisher import in_window, parse_hm
    t = when.time()
    if in_window(t, parse_hm(ctx.db.get("night_start")), parse_hm(ctx.db.get("night_end"))):
        warn = "\n⚠️ Bu vaqt tungi tanaffusga to'g'ri keladi."
    if when.weekday() == 4 and in_window(t, parse_hm(ctx.db.get("juma_start")), parse_hm(ctx.db.get("juma_end"))):
        warn = "\n⚠️ Bu vaqt Juma namozi vaqtiga to'g'ri keladi. Boshqa vaqtni tanlash tavsiya etiladi."
    await state.update_data(action="ad_pin", start_at=start)
    await message.answer(f"🕒 {when.strftime('%d.%m.%Y %H:%M')}{warn}\n\n5/6. Necha soat pin qilib turilsin? "
                         "(<code>0</code> — pin qilinmaydi)")


@on_input("ad_pin")
async def _ad_pin(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    await state.update_data(action="ad_delete", pin_hours=parse_int(message.text, 0, 168))
    await message.answer("6/6. Necha soatdan keyin o'chirilsin? (<code>0</code> — o'chirilmaydi, ko'pi bilan 47 — "
                         "Telegram botlarga 48 soatdan eski xabarni o'chirishga ruxsat bermaydi)")


@on_input("ad_delete")
async def _ad_delete(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    await state.update_data(action="ad_title", delete_hours=parse_int(message.text, 0, 47))
    await message.answer("Oxirgi qadam: reklama uchun qisqa nom (mijoz yoki mahsulot), hisobotlarda ko'rinadi.")


@on_input("ad_title")
async def _ad_title(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    title = (message.text or "Reklama").strip()[:60]
    ad_id = await ctx.db.execute(
        "INSERT INTO ads(title, from_chat_id, from_message_id, buttons_json, channels_json, start_at, pin_hours, "
        "delete_hours, status, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (title, data["from_chat_id"], data["from_message_id"], json.dumps(data.get("buttons") or []),
         json.dumps(data["channels"]), data["start_at"], data["pin_hours"], data["delete_hours"], "scheduled", now()))
    await state.clear()
    when = datetime.fromtimestamp(data["start_at"], ctx.cfg.tz).strftime("%d.%m.%Y %H:%M")
    await message.answer(f"✅ Reklama #{ad_id} «{html.escape(title)}» rejalashtirildi: {when}, "
                         f"{len(data['channels'])} ta kanal.", reply_markup=kb([[("💰 Reklama", "ad")], back()]))
