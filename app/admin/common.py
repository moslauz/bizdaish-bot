"""Admin panel uchun umumiy yordamchilar: admin tekshiruvi, xabarni yangilash, matn kiritish."""
from __future__ import annotations

import logging
from typing import Any, Awaitable, Callable

from aiogram import BaseMiddleware, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, InlineKeyboardMarkup, Message, TelegramObject

from ..context import Ctx

log = logging.getLogger(__name__)


class AdminOnly(BaseMiddleware):
    async def __call__(self, handler: Callable[[TelegramObject, dict[str, Any]], Awaitable[Any]],
                       event: TelegramObject, data: dict[str, Any]) -> Any:
        ctx: Ctx = data["ctx"]
        user = getattr(event, "from_user", None)
        if user is None or user.id not in ctx.admin_ids():
            if isinstance(event, Message) and event.chat.type == "private":
                if ctx.cfg.backup_admin_id and user and user.id == ctx.cfg.backup_admin_id:
                    return await handler(event, data) if (event.text or "").startswith("/favqulodda") else \
                        await event.answer("🔐 Siz zaxira adminsiz. Favqulodda holatda /favqulodda buyrug'ini yuboring.")
                await event.answer("Bu bot faqat administrator uchun.")
            elif isinstance(event, CallbackQuery):
                await event.answer()
            return None
        return await handler(event, data)


async def show(target: Message | CallbackQuery, text: str, markup: InlineKeyboardMarkup | None = None) -> None:
    """Callback bo'lsa — xabarni tahrirlaydi, aks holda yangi xabar yuboradi."""
    if isinstance(target, CallbackQuery):
        msg = target.message
        try:
            if msg.text is not None:
                await msg.edit_text(text, reply_markup=markup, disable_web_page_preview=True)
            else:
                await msg.answer(text, reply_markup=markup, disable_web_page_preview=True)
        except TelegramBadRequest as e:
            if "not modified" not in str(e):
                await msg.answer(text, reply_markup=markup, disable_web_page_preview=True)
        await target.answer()
    else:
        await target.answer(text, reply_markup=markup, disable_web_page_preview=True)


# ---------------------------------------------------------------- matn kiritish (FSM)
class Input(StatesGroup):
    waiting = State()


InputHandler = Callable[[Message, Ctx, dict, FSMContext], Awaitable[None]]
INPUT_HANDLERS: dict[str, InputHandler] = {}


def on_input(action: str):
    def deco(fn: InputHandler) -> InputHandler:
        INPUT_HANDLERS[action] = fn
        return fn
    return deco


async def ask(target: Message | CallbackQuery, state: FSMContext, action: str, prompt: str, **data) -> None:
    await state.set_state(Input.waiting)
    await state.set_data({"action": action, **data})
    msg = target.message if isinstance(target, CallbackQuery) else target
    await msg.answer(prompt + "\n\n<i>Bekor qilish: /cancel</i>", disable_web_page_preview=True)
    if isinstance(target, CallbackQuery):
        await target.answer()


input_router = Router(name="input")


@input_router.message(StateFilter(Input.waiting))
async def _dispatch_input(message: Message, state: FSMContext, ctx: Ctx) -> None:
    if (message.text or "").strip() == "/cancel":
        await state.clear()
        from .keyboards import main_menu
        await message.answer("Bekor qilindi.", reply_markup=main_menu())
        return
    data = await state.get_data()
    handler = INPUT_HANDLERS.get(data.get("action"))
    if not handler:
        await state.clear()
        return
    try:
        await handler(message, ctx, data, state)
    except Exception as e:  # noqa: BLE001
        log.exception("Kiritishda xato")
        await message.answer(f"⚠️ Xato: {e}")


def parse_int(text: str, lo: int, hi: int) -> int:
    v = int((text or "").strip())
    if not lo <= v <= hi:
        raise ValueError(f"{lo} dan {hi} gacha son kiriting")
    return v
