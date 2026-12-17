"""Admin panel: 🤖 AI xizmatlari — qo'shish, sinash, tartib, to'xtatish, o'chirish."""
from __future__ import annotations

import html
import re

from aiogram import F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from ..ai import KINDS, AIError, mask_key
from ..context import Ctx
from .common import ask, on_input, show
from .keyboards import back, confirm, kb

router = Router(name="ai_panel")

# Qo'shish menyusidagi tayyor variantlar: (tur, nom, base_url, tavsiya model, kalit olish yo'riqnomasi)
PRESETS: dict[str, tuple[str, str, str, str, str]] = {
    "claude": ("claude", "Claude", "", KINDS["claude"].default_model,
               "platform.claude.com → API Keys → Create Key (pullik, Visa/Mastercard kerak)"),
    "gemini": ("gemini", "Gemini", "", KINDS["gemini"].default_model,
               "aistudio.google.com/apikey → Create API key (bepul limit bor)"),
    "workers_ai": ("workers_ai", "Cloudflare AI", "", KINDS["workers_ai"].default_model,
                   "dash.cloudflare.com → My Profile → API Tokens → Create Token → «Workers AI» shabloni "
                   "(kuniga bepul limit bor)"),
    "groq": ("openai", "Groq", "https://api.groq.com/openai/v1", "llama-3.3-70b-versatile",
             "console.groq.com/keys → Create API Key (bepul limit bor)"),
    "openrouter": ("openai", "OpenRouter", "https://openrouter.ai/api/v1", "",
                   "openrouter.ai/keys → Create Key (bepul modellar nomi «:free» bilan tugaydi)"),
    "openai": ("openai", "OpenAI-mos", "", "", "xizmat saytidagi API Keys bo'limidan"),
}

KEY_WARNING = ("🔐 Kalitni faqat shu botga yuboring — boshqa hech kimga, hech qaysi chatga bermang. "
               "Bot xabaringizni saqlagach darhol o'chirib tashlaydi.")


def _ago(ts: int | None) -> str:
    if not ts:
        return "—"
    from ..db import now
    d = int(now() - ts)
    if d < 3600:
        return f"{d // 60} daq oldin"
    if d < 86400:
        return f"{d // 3600} soat oldin"
    return f"{d // 86400} kun oldin"


# ======================================================================= ro'yxat
@router.callback_query(F.data == "ai")
async def ai_list(cb: CallbackQuery, ctx: Ctx, target: CallbackQuery | Message | None = None) -> None:
    db = ctx.db
    rows = await db.fetchall("SELECT * FROM ai_providers ORDER BY priority, id")
    lines = ["🤖 <b>AI xizmatlari</b>", "",
             f"AI tekshiruvi: {'✅ yoqilgan' if db.get('ai_enabled') else '❌ o`chirilgan'}",
             "Xizmatlar tartib bo'yicha sinanadi: birinchisi ishlamasa (limit, xato) — keyingisi.",
             "Hammasi ishlamasa — postlar faqat kalit so'z filtri bilan joylanadi.", ""]
    buttons = []
    for i, r in enumerate(rows, 1):
        st = "✅" if r["active"] else "⏸"
        skip = ctx.ai.skipped_for(r["id"])
        if r["active"] and skip:
            st = "⏳"
        lines.append(f"{i}. {st} <b>{html.escape(r['name'])}</b> — <code>{html.escape(r['model'])}</code>")
        lines.append(f"    ✔ {r['ok_count']} · ✖ {r['fail_count']}"
                     + (f" · ⏳ {skip // 60 + 1} daq dam" if r["active"] and skip else ""))
        buttons.append([(f"{i}. {r['name'][:30]}", f"aiv:{r['id']}")])
    if not rows:
        lines.append("Hozircha AI qo'shilmagan. «➕ AI qo'shish» tugmasini bosing.")
    lines += ["", "✅ faol · ⏳ vaqtincha dam olmoqda (limit/xato) · ⏸ to'xtatilgan"]
    await show(target or cb, "\n".join(lines), kb(buttons + [
        [("➕ AI qo'shish", "aia")],
        [("🤖 AI tekshiruvi: " + ("✅" if db.get("ai_enabled") else "❌"), "ait")],
        back(),
    ]))


@router.callback_query(F.data == "ait")
async def ai_toggle(cb: CallbackQuery, ctx: Ctx) -> None:
    await ctx.db.set("ai_enabled", not ctx.db.get("ai_enabled"))
    await ai_list(cb, ctx)


# ======================================================================= bitta xizmat
@router.callback_query(F.data.startswith("aiv:"))
async def ai_view(cb: CallbackQuery, ctx: Ctx, target: CallbackQuery | Message | None = None,
                  pid: int | None = None, note: str = "") -> None:
    pid = pid or int(cb.data.split(":")[1])
    r = await ctx.db.fetchone("SELECT * FROM ai_providers WHERE id=?", (pid,))
    if not r:
        await show(target or cb, "Xizmat topilmadi.", kb([back("ai")]))
        return
    p = ctx.ai.get(pid)
    lines = [
        f"🤖 <b>{html.escape(r['name'])}</b>", "",
        f"Turi: {KINDS.get(r['kind'], KINDS['openai']).title}",
        f"Model: <code>{html.escape(r['model'])}</code>",
        f"Kalit: <code>{mask_key(r['api_key'])}</code>",
    ]
    if r["account_id"]:
        lines.append(f"Account ID: <code>{html.escape(r['account_id'])}</code>")
    if r["base_url"]:
        lines.append(f"Manzil: <code>{html.escape(r['base_url'])}</code>")
    lines += [
        f"Holat: {'✅ faol' if r['active'] else '⏸ to`xtatilgan'}"
        + (f" · ⏳ {ctx.ai.skipped_for(pid) // 60 + 1} daq dam" if ctx.ai.skipped_for(pid) else ""),
        f"Rasmni ko'ra oladimi (reklama uchun): {'ha' if p and p.vision else 'yo`q'}",
        f"Muvaffaqiyatli: {r['ok_count']} (oxirgisi {_ago(r['last_ok_at'])})",
        f"Xatolar: {r['fail_count']}",
    ]
    if r["last_error"]:
        lines.append(f"Oxirgi xato ({_ago(r['last_error_at'])}): {html.escape(r['last_error'])}")
    if note:
        lines += ["", note]
    await show(target or cb, "\n".join(lines), kb([
        [("🧪 Sinash", f"aix:{pid}"), ("⬆️ Birinchi qilish", f"aiu:{pid}")],
        [("▶️ Yoqish" if not r["active"] else "⏸ To'xtatish", f"aip:{pid}"), ("🧠 Model", f"aim:{pid}")],
        [("🔑 Kalitni almashtirish", f"aik:{pid}"), ("📃 Modellar ro'yxati", f"ail:{pid}")],
        [("🗑 O'chirish", f"aid:{pid}")],
        back("ai"),
    ]))


@router.callback_query(F.data.startswith("aix:"))
async def ai_test(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    await cb.answer("🧪 Sinalmoqda…")
    try:
        note = await ctx.ai.test(pid)
    except AIError as e:
        note = f"❌ Ishlamadi: {html.escape(str(e), quote=False)}"
    await ai_view(cb, ctx, target=cb.message, pid=pid, note=note)


@router.callback_query(F.data.startswith("aiu:"))
async def ai_up(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    row = await ctx.db.fetchone("SELECT COALESCE(MIN(priority), 0) AS m FROM ai_providers")
    await ctx.db.execute("UPDATE ai_providers SET priority=? WHERE id=?", (row["m"] - 10, pid))
    await ctx.ai.reload()
    await ai_list(cb, ctx)


@router.callback_query(F.data.startswith("aip:"))
async def ai_pause(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    await ctx.db.execute("UPDATE ai_providers SET active=1-active WHERE id=?", (pid,))
    await ctx.ai.reload()
    ctx.ai._skip_until.pop(pid, None)  # qo'lda yoqilganda dam olish bekor qilinadi
    await ai_view(cb, ctx, pid=pid)


@router.callback_query(F.data.startswith("aid:"))
async def ai_delete(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    p = ctx.ai.get(pid)
    await show(cb, f"🗑 <b>{html.escape(p.name if p else '?')}</b> o'chirilsinmi? Kalit ham o'chadi.",
               confirm(f"aidy:{pid}", f"aiv:{pid}"))


@router.callback_query(F.data.startswith("aidy:"))
async def ai_delete_yes(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    await ctx.db.execute("DELETE FROM ai_providers WHERE id=?", (pid,))
    await ctx.ai.reload()
    await ai_list(cb, ctx)


@router.callback_query(F.data.startswith("ail:"))
async def ai_models(cb: CallbackQuery, ctx: Ctx) -> None:
    pid = int(cb.data.split(":")[1])
    await cb.answer("📃 Olinmoqda…")
    try:
        models = await ctx.ai.list_models(pid)
    except AIError as e:
        note = f"❌ Ro'yxatni olib bo'lmadi: {html.escape(str(e), quote=False)}"
    else:
        shown = models[:40]
        note = ("📃 <b>Modellar</b> (nusxa olish uchun bosing):\n"
                + "\n".join(f"<code>{html.escape(m)}</code>" for m in shown)
                + (f"\n… yana {len(models) - len(shown)} ta" if len(models) > len(shown) else "")) if models \
            else "Ro'yxat bo'sh."
    await ai_view(cb, ctx, target=cb.message, pid=pid, note=note)


@router.callback_query(F.data.startswith("aim:"))
async def ai_model_ask(cb: CallbackQuery, ctx: Ctx, state: FSMContext) -> None:
    pid = int(cb.data.split(":")[1])
    p = ctx.ai.get(pid)
    await ask(cb, state, "ai_model", f"🧠 Yangi model nomini yuboring.\nHozirgi: <code>{html.escape(p.model)}</code>\n"
                                     "Mavjud nomlar: «📃 Modellar ro'yxati» tugmasida.", pid=pid)


@on_input("ai_model")
async def _ai_model(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    model = (message.text or "").strip()
    if not model or len(model) > 200 or " " in model:
        await message.answer("Model nomi bo'sh joysiz bo'lishi kerak, masalan: <code>gemini-2.5-flash</code>")
        return
    await ctx.db.execute("UPDATE ai_providers SET model=? WHERE id=?", (model, data["pid"]))
    await ctx.ai.reload()
    ctx.ai._skip_until.pop(data["pid"], None)
    await state.clear()
    await _after_save(message, ctx, data["pid"])


@router.callback_query(F.data.startswith("aik:"))
async def ai_key_ask(cb: CallbackQuery, state: FSMContext) -> None:
    pid = int(cb.data.split(":")[1])
    await ask(cb, state, "ai_rekey", "🔑 Yangi API kalitni yuboring.\n\n" + KEY_WARNING, pid=pid)


@on_input("ai_rekey")
async def _ai_rekey(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    key = await _take_key(message)
    if not key:
        return
    await ctx.db.execute("UPDATE ai_providers SET api_key=? WHERE id=?", (key, data["pid"]))
    await ctx.ai.reload()
    ctx.ai._skip_until.pop(data["pid"], None)
    await state.clear()
    await _after_save(message, ctx, data["pid"])


# ======================================================================= qo'shish
@router.callback_query(F.data == "aia")
async def ai_add(cb: CallbackQuery) -> None:
    await show(cb, "➕ <b>Qaysi AI xizmatini qo'shamiz?</b>\n\n"
                   "• <b>Claude</b> — eng aniq, pullik.\n"
                   "• <b>Gemini</b>, <b>Cloudflare</b>, <b>Groq</b> — bepul limiti bor.\n"
                   "• <b>OpenRouter</b> / <b>Boshqa</b> — OpenAI formatidagi istalgan API.\n\n"
                   "Bir nechtasini qo'shsangiz, biri ishlamay qolsa — keyingisi ishlaydi.",
               kb([
                   [("Claude", "aia:claude"), ("Gemini", "aia:gemini")],
                   [("Cloudflare AI", "aia:workers_ai"), ("Groq", "aia:groq")],
                   [("OpenRouter", "aia:openrouter"), ("Boshqa (OpenAI-mos)", "aia:openai")],
                   back("ai"),
               ]))


@router.callback_query(F.data.startswith("aia:"))
async def ai_add_kind(cb: CallbackQuery, state: FSMContext) -> None:
    preset = cb.data.split(":")[1]
    kind, name, base_url, model, howto = PRESETS[preset]
    data = {"preset": preset, "kind": kind, "name": name, "base_url": base_url, "model": model}
    if kind == "workers_ai":
        await ask(cb, state, "ai_add_account",
                  "☁️ Cloudflare <b>Account ID</b> ni yuboring.\n"
                  "Qayerda: dash.cloudflare.com → istalgan domen yoki «Workers & Pages» sahifasining o'ng "
                  "tomonida «Account ID» (32 ta belgi).", **data)
    elif preset == "openai":
        await ask(cb, state, "ai_add_url",
                  "🌐 API manzilini (base URL) yuboring, masalan:\n<code>https://api.deepseek.com/v1</code>\n"
                  "(oxirida <code>/chat/completions</code> bo'lmasin)", **data)
    else:
        await ask(cb, state, "ai_add_key", f"🔑 <b>{name}</b> API kalitini yuboring.\n\n"
                                           f"Qayerdan olinadi: {howto}\n\n{KEY_WARNING}", **data)


@on_input("ai_add_account")
async def _ai_add_account(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    acc = (message.text or "").strip()
    if not re.fullmatch(r"[0-9a-f]{32}", acc):
        await message.answer("Account ID 32 ta belgidan (0-9, a-f) iborat bo'ladi. Qaytadan yuboring.")
        return
    await state.update_data(action="ai_add_key", account_id=acc)
    await message.answer(f"🔑 Cloudflare API tokenini yuboring.\n\nQayerdan olinadi: {PRESETS['workers_ai'][4]}\n\n"
                         f"{KEY_WARNING}\n\n<i>Bekor qilish: /cancel</i>")


@on_input("ai_add_url")
async def _ai_add_url(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    url = (message.text or "").strip().rstrip("/")
    url = re.sub(r"/chat/completions$", "", url)
    if not re.fullmatch(r"https?://[\w.-]+(:\d+)?(/[\w./-]*)?", url):
        await message.answer("Manzil <code>https://</code> bilan boshlanishi kerak. Qaytadan yuboring.")
        return
    host = url.split("/")[2]
    await state.update_data(action="ai_add_key", base_url=url, name=host)
    await message.answer(f"🔑 API kalitini yuboring.\n\n{KEY_WARNING}\n\n<i>Bekor qilish: /cancel</i>")


async def _take_key(message: Message) -> str | None:
    """Kalitni oladi va xabarni darhol o'chiradi."""
    key = (message.text or "").strip()
    try:
        await message.delete()
    except TelegramBadRequest:
        pass
    if not key or " " in key or len(key) < 10 or len(key) > 400:
        await message.answer("Bu API kalitga o'xshamaydi. Qaytadan yuboring yoki /cancel.")
        return None
    await message.answer("🔐 Kalit qabul qilindi, xabaringiz o'chirildi.")
    return key


@on_input("ai_add_key")
async def _ai_add_key(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    key = await _take_key(message)
    if not key:
        return
    await state.update_data(action="ai_add_model", api_key=key)
    hint = (f"Tavsiya: <code>{html.escape(data['model'])}</code> — uni tanlash uchun <code>+</code> yuboring."
            if data.get("model") else "Model nomini xizmat saytidan oling.")
    await message.answer(f"🧠 Model nomini yuboring.\n{hint}\n\n<i>Bekor qilish: /cancel</i>")


@on_input("ai_add_model")
async def _ai_add_model(message: Message, ctx: Ctx, data: dict, state: FSMContext) -> None:
    model = (message.text or "").strip()
    if model == "+" and data.get("model"):
        model = data["model"]
    if not model or model == "+" or len(model) > 200 or " " in model:
        await message.answer("Model nomini bo'sh joysiz yuboring.")
        return
    same = sum(1 for p in ctx.ai.providers if p.name == data["name"] or p.name.startswith(data["name"] + " "))
    name = data["name"] + (f" {same + 1}" if same else "")
    pid = await ctx.ai.add(data["kind"], name, data["api_key"], model, data.get("base_url", ""),
                           data.get("account_id", ""))
    await state.clear()
    await _after_save(message, ctx, pid, added=True)


async def _after_save(message: Message, ctx: Ctx, pid: int, added: bool = False) -> None:
    await message.answer("✅ Saqlandi. 🧪 Sinab ko'rilmoqda…")
    try:
        note = await ctx.ai.test(pid)
    except AIError as e:
        note = (f"❌ Sinovdan o'tmadi: {html.escape(str(e), quote=False)}\n"
                "Kalit, model nomi yoki manzilni tekshirib, «🔑»/«🧠» tugmalari bilan tuzating.")
    if added:
        note += "\n\nYangi xizmat ro'yxat oxiriga qo'shildi (zaxira). Birinchi qilish uchun «⬆️» ni bosing."
    await ai_view(None, ctx, target=message, pid=pid, note=note)
