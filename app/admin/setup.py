"""Admin panel: birinchi sozlash ro'yxati, userbotni bot orqali ulash (/ulash), kodni yangilash."""
from __future__ import annotations

import asyncio
import html
import os
import re
import sys

from aiogram import F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from ..config import BASE_DIR
from ..context import Ctx
from ..userbot import LoginError
from .common import ask, on_input, show
from .keyboards import back, confirm, kb

router = Router(name="setup")

SECRET_NOTE = "🔐 Bu ma'lumotni faqat shu botga yuboring. Bot xabaringizni saqlagach darhol o'chirib tashlaydi."


# ======================================================================= sozlash ro'yxati
async def checklist(ctx: Ctx) -> list[tuple[bool, str, str]]:
    """(bajarilganmi, nomi, tugma callback) ro'yxati."""
    db = ctx.db
    ch = (await db.fetchone("SELECT COUNT(*) AS c FROM channels WHERE active=1"))["c"]
    rt = (await db.fetchone("SELECT COUNT(*) AS c FROM routes"))["c"]
    src = (await db.fetchone("SELECT COUNT(*) AS c FROM sources"))["c"]
    return [
        (ctx.userbot.ready, "Userbot profilini ulash", "ubl"),
        (ctx.ai.available, "Kamida bitta AI qo'shish", "ai"),
        (ch > 0, "Botni kanallaringizga admin qilish", "ch"),
        (bool(db.get("general_channel_id")), "Umumiy kanalni belgilash", "ch"),
        (rt > 0, "Viloyatlarni kanallarga yo'naltirish", "rt"),
        (src > 0, "Hamkor kanallarni (manbalarni) qo'shish", "rg"),
        (bool(db.get("image_file_id")), "Standart suratni yuklash", "sei"),
        (bool(db.get("signature")), "Imzoni yozish", "ses"),
    ]


async def setup_summary(ctx: Ctx) -> str:
    items = await checklist(ctx)
    left = [i for i in items if not i[0]]
    if not left:
        return ""
    return f"\n\n🧭 Sozlash: {len(items) - len(left)}/{len(items)} bajarildi. «🧭 Sozlash» tugmasini bosing."


@router.message(Command("sozlash"))
@router.callback_query(F.data == "setup")
async def setup_view(event: Message | CallbackQuery, ctx: Ctx) -> None:
    items = await checklist(ctx)
    lines = ["🧭 <b>Sozlash ro'yxati</b>", "", "Tartib bilan bajaring — har birining tugmasi pastda.", ""]
    buttons = []
    for i, (done, name, cbd) in enumerate(items, 1):
        lines.append(f"{'✅' if done else '⬜️'} {i}. {name}")
        if not done:
            buttons.append([(f"{i}. {name}", cbd)])
    if all(d for d, _, _ in items):
        lines += ["", "🎉 Hammasi tayyor! Tizim avtonom ishlayapti."]
    await show(event, "\n".join(lines), kb(buttons + [back()]))


# ======================================================================= userbot ulash
@router.callback_query(F.data == "ubl")
async def userbot_view(cb: CallbackQuery, ctx: Ctx) -> None:
    ub = ctx.userbot
    if ub.ready:
        name = await ub.me_name()
        await show(cb, f"👤 <b>Userbot</b>\n\n✅ Ulangan: {html.escape(name)}\n"
                       f"Kuzatilayotgan manbalar: {len(ub.sources)} ta", kb([back()]))
        return
    await show(cb, "👤 <b>Userbot ulanmagan</b>\n\n"
                   "Userbot — hamkor kanallarni o'qiydigan alohida Telegram profilingiz.\n"
                   "Kerak bo'ladi:\n"
                   "1) my.telegram.org → API development tools dan <b>api_id</b> va <b>api_hash</b>\n"
                   "2) shu profilning telefon raqami (kod shu profilga keladi)\n"
                   "3) 2FA paroli (yoqilgan bo'lsa)\n\n"
                   "Boshlash uchun pastdagi tugmani bosing.",
               kb([[("▶️ Ulashni boshlash", "ubs")], back()]))


@router.message(Command("ulash"))
@router.callback_query(F.data == "ubs")
async def userbot_start(event: Message | CallbackQuery, ctx: Ctx, state: FSMContext) -> None:
    if ctx.userbot.ready:
        await show(event, "✅ Userbot allaqachon ulangan.", kb([back()]))
        return
    creds = ctx.userbot.credentials()
    if creds:
        await ask(event, state, "ub_phone", "📱 Userbot profilining telefon raqamini yuboring, masalan: "
                                            "<code>+998901234567</code>", api_id=creds[0], api_hash=creds[1])
        return
    await ask(event, state, "ub_api_id", "1/4. my.telegram.org → API development tools sahifasidagi "
                                         "<b>App api_id</b> raqamini yuboring.")


@on_input("ub_api_id")
async def _ub_api_id(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    t = (message.text or "").strip()
    if not t.isdigit() or len(t) > 12:
        await message.answer("api_id faqat raqamlardan iborat. Qaytadan yuboring.")
        return
    await state.update_data(action="ub_api_hash", api_id=int(t))
    await message.answer(f"2/4. Endi <b>App api_hash</b> ni yuboring (32 ta belgi).\n\n{SECRET_NOTE}\n\n"
                         "<i>Bekor qilish: /cancel</i>")


async def _secret(message: Message) -> str:
    t = (message.text or "").strip()
    try:
        await message.delete()
    except TelegramBadRequest:
        pass
    return t


@on_input("ub_api_hash")
async def _ub_api_hash(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    h = (await _secret(message)).lower()
    if not re.fullmatch(r"[0-9a-f]{32}", h):
        await message.answer("api_hash 32 ta belgidan (0-9, a-f) iborat bo'ladi. Qaytadan yuboring.")
        return
    await state.update_data(action="ub_phone", api_hash=h)
    await message.answer("🔐 Qabul qilindi, xabar o'chirildi.\n\n3/4. Userbot profilining telefon raqamini yuboring, "
                         "masalan: <code>+998901234567</code>\n\n<i>Bekor qilish: /cancel</i>")


@on_input("ub_phone")
async def _ub_phone(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    digits = re.sub(r"\D", "", message.text or "")
    if len(digits) == 9:
        digits = "998" + digits
    if not 10 <= len(digits) <= 15:
        await message.answer("Raqamni xalqaro formatda yuboring: <code>+998901234567</code>")
        return
    await message.answer("⏳ Telegram'ga kod so'rovi yuborilmoqda…")
    try:
        await ctx.userbot.login_start(data["api_id"], data["api_hash"], "+" + digits)
    except LoginError as e:
        await state.clear()
        await message.answer(f"❌ {html.escape(str(e), quote=False)}\n\nQaytadan: /ulash")
        return
    await state.update_data(action="ub_code")
    await message.answer(
        "4/4. Userbot profiliga Telegram'dan <b>kod</b> keldi.\n\n"
        "⚠️ Kodni <b>raqamlar orasiga harf qo'yib</b> yuboring, masalan kod 12345 bo'lsa: "
        "<code>1a2b3c4d5</code>\n"
        "Aks holda Telegram kodni «boshqa chatga yuborilgan» deb bekor qiladi.\n\n"
        "<i>Bekor qilish: /cancel</i>")


@on_input("ub_code")
async def _ub_code(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    code = re.sub(r"\D", "", await _secret(message))
    if not 4 <= len(code) <= 8:
        await message.answer("Kod 5 xonali bo'ladi. Harflar bilan ajratib yuboring: <code>1a2b3c4d5</code>")
        return
    try:
        res = await ctx.userbot.login_code(code)
    except LoginError as e:
        if "eskirgan" in str(e):
            await state.clear()
        await message.answer(f"❌ {html.escape(str(e), quote=False)}")
        return
    if res == "password":
        await state.update_data(action="ub_password")
        await message.answer(f"🔑 Profilda 2FA yoqilgan. 2FA parolini yuboring.\n\n{SECRET_NOTE}\n\n"
                             "<i>Bekor qilish: /cancel</i>")
        return
    await state.clear()
    await _login_done(message, ctx)


@on_input("ub_password")
async def _ub_password(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    pw = await _secret(message)
    try:
        await ctx.userbot.login_password(pw)
    except LoginError as e:
        await message.answer(f"❌ {html.escape(str(e), quote=False)}")
        return
    await state.clear()
    await _login_done(message, ctx)


async def _login_done(message: Message, ctx: Ctx) -> None:
    name = await ctx.userbot.me_name()
    asyncio.create_task(ctx.userbot.join_pending())
    tip = "" if ctx.db.get("ub_2fa_hint_shown") else (
        "\n\n💡 Agar bu profilda 2FA yoqilmagan bo'lsa, Telegram → Sozlamalar → Maxfiylik → "
        "Ikki bosqichli tekshiruv bo'limida albatta yoqing.")
    await ctx.db.set("ub_2fa_hint_shown", True)
    await message.answer(f"✅ Userbot ulandi: {html.escape(name)}\nEndi hamkor kanallardan postlar o'qiladi." + tip,
                         reply_markup=kb([[("🧭 Sozlash ro'yxati", "setup")], back()]))


# ======================================================================= kodni yangilash
async def _run(*cmd: str) -> tuple[int, str]:
    proc = await asyncio.create_subprocess_exec(*cmd, cwd=str(BASE_DIR), stdout=asyncio.subprocess.PIPE,
                                                stderr=asyncio.subprocess.STDOUT)
    out, _ = await proc.communicate()
    return proc.returncode, out.decode(errors="replace")


@router.callback_query(F.data == "upd")
async def update_ask(cb: CallbackQuery) -> None:
    if not (BASE_DIR / ".git").exists():
        await show(cb, "🔄 Yangilash faqat kod GitHub'dan o'rnatilganda ishlaydi.", kb([back("se")]))
        return
    await show(cb, "🔄 GitHub'dagi eng yangi kodni yuklab, tizimni qayta ishga tushiraymi?\n"
                   "(~1 daqiqa postlar to'xtaydi, navbat saqlanadi)", confirm("updy", "se"))


@router.callback_query(F.data == "updy")
async def update_run(cb: CallbackQuery, ctx: Ctx) -> None:
    await cb.answer("⏳ Yangilanmoqda…")
    code, out = await _run("git", "pull", "--ff-only")
    if code != 0:
        await cb.message.answer(f"❌ Yangilab bo'lmadi:\n<code>{html.escape(out[-800:])}</code>")
        return
    if "Already up to date" in out:
        await cb.message.answer("✅ Kod allaqachon eng yangi versiyada.")
        return
    code, pip_out = await _run(sys.executable, "-m", "pip", "install", "-q", "-r", "requirements.txt")
    if code != 0:
        await cb.message.answer(f"⚠️ Kutubxonalarni o'rnatishda xato:\n<code>{html.escape(pip_out[-800:])}</code>")
        return
    await cb.message.answer("✅ Yangi kod yuklandi. Tizim qayta ishga tushmoqda — 1 daqiqadan so'ng "
                            "«✅ Tizim ishga tushdi» xabari keladi.")
    await asyncio.sleep(1)
    os._exit(0)  # systemd (Restart=always) qayta ishga tushiradi
