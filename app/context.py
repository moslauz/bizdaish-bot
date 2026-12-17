from __future__ import annotations

from dataclasses import dataclass

from aiogram import Bot

from .ai import AI
from .config import Config
from .db import DB
from .notifier import Notifier


@dataclass
class Ctx:
    cfg: Config
    db: DB
    bot: Bot
    ai: AI
    notify: Notifier
    processor: object = None
    publisher: object = None
    userbot: object = None
    jobs: object = None

    def admin_ids(self) -> list[int]:
        ids = [self.cfg.admin_id]
        if self.cfg.backup_admin_id and self.db.get("emergency_active"):
            ids.append(self.cfg.backup_admin_id)
        return ids
