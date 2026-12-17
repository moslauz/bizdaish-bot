"""Bizda ish — avtonom vakansiya tizimi. Ishga tushirish: python main.py"""
from __future__ import annotations

import asyncio
import logging
from logging.handlers import RotatingFileHandler

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.fsm.storage.memory import MemoryStorage

from app.admin import ads, ai_panel, content, panel, setup
from app.admin.common import AdminOnly, input_router
from app.ai import AI
from app.config import load_config
from app.context import Ctx
from app.db import DB
from app.jobs import Jobs
from app.notifier import Notifier
from app.processor import Processor
from app.publisher import Publisher
from app.userbot import UserBot


def setup_logging(cfg) -> None:
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    file = RotatingFileHandler(cfg.data_dir / "bot.log", maxBytes=5_000_000, backupCount=3, encoding="utf-8")
    file.setFormatter(fmt)
    console = logging.StreamHandler()
    console.setFormatter(fmt)
    logging.basicConfig(level=logging.INFO, handlers=[file, console])
    logging.getLogger("telethon").setLevel(logging.WARNING)
    logging.getLogger("aiogram.event").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)


async def main() -> None:
    cfg = load_config()
    setup_logging(cfg)
    log = logging.getLogger("main")

    db = DB(cfg.db_path)
    await db.connect()

    bot = Bot(cfg.bot_token, default=DefaultBotProperties(parse_mode=ParseMode.HTML, link_preview_is_disabled=True))
    ai = AI(db, cfg.anthropic_api_key, cfg.ai_model)
    await ai.load()
    ctx = Ctx(cfg=cfg, db=db, bot=bot, ai=ai, notify=None)  # notify quyida
    notify = Notifier(bot, ctx.admin_ids)
    ctx.notify = notify
    ai.notify = notify

    ctx.processor = Processor(db, ai, notify)
    ctx.publisher = Publisher(db, bot, cfg, notify)
    ctx.userbot = UserBot(cfg, db, notify)
    ctx.jobs = Jobs(db, bot, cfg, notify, ctx.publisher, ctx.userbot)

    dp = Dispatcher(storage=MemoryStorage())
    dp["ctx"] = ctx
    dp.message.outer_middleware(AdminOnly())
    dp.callback_query.outer_middleware(AdminOnly())
    dp.include_routers(input_router, setup.router, panel.router, content.router, ads.router, ai_panel.router,
                       panel.channel_events)

    await ctx.userbot.start(ctx.processor, ctx.publisher)
    if not ctx.userbot.ready:
        await notify("👤 Userbot hali ulanmagan. Ulash uchun botga /ulash deb yozing.")
    if not ai.available:
        log.warning("AI xizmati qo'shilmagan — faqat kalit so'z filtri ishlaydi.")
        await notify("🤖 AI xizmati hali qo'shilmagan. Admin panel → 🤖 AI xizmatlari → ➕ AI qo'shish.")

    await notify("✅ Tizim ishga tushdi. /start — admin panel, /status — holat.")
    log.info("Tizim ishga tushdi")
    try:
        await asyncio.gather(
            dp.start_polling(bot, allowed_updates=dp.resolve_used_update_types(), handle_signals=False),
            ctx.userbot.run(),
            ctx.publisher.run(),
            ctx.jobs.run(),
        )
    finally:
        await ai.close()
        await db.close()
        await bot.session.close()


if __name__ == "__main__":
    asyncio.run(main())
