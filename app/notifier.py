"""Adminga ogohlantirish yuborish (takroriy xabarlarni cheklash bilan)."""
from __future__ import annotations

import logging
import time

from typing import Callable

from aiogram import Bot

log = logging.getLogger(__name__)


class Notifier:
    def __init__(self, bot: Bot, admin_ids: Callable[[], list[int]]):
        self.bot = bot
        self.admin_ids = admin_ids
        self._last: dict[str, float] = {}

    async def __call__(self, text: str, key: str | None = None, cooldown: int = 6 * 3600) -> None:
        if key:
            last = self._last.get(key, 0)
            if time.time() - last < cooldown:
                return
            self._last[key] = time.time()
        for admin in self.admin_ids():
            try:
                await self.bot.send_message(admin, text, disable_web_page_preview=True)
            except Exception as e:  # noqa: BLE001
                log.warning("Adminga xabar yuborilmadi: %s", e)
