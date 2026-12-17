"""Muhit o'zgaruvchilari (.env) dan o'qiladigan asosiy sozlamalar.

Bu yerda faqat o'zgarmas va maxfiy qiymatlar turadi. Admin paneldan
o'zgartiriladigan sozlamalar ma'lumotlar bazasida (settings jadvali) saqlanadi.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _int(name: str, default: int | None = None) -> int | None:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    return int(raw)


@dataclass(frozen=True)
class Config:
    api_id: int | None   # bo'sh bo'lsa — bot orqali (/ulash) kiritiladi
    api_hash: str
    bot_token: str
    admin_id: int
    backup_admin_id: int | None
    anthropic_api_key: str
    ai_model: str
    tz: ZoneInfo
    data_dir: Path
    db_path: Path
    session_path: Path


def load_config() -> Config:
    data_dir = Path(os.getenv("DATA_DIR", str(BASE_DIR / "data")))
    data_dir.mkdir(parents=True, exist_ok=True)
    missing = [n for n in ("BOT_TOKEN", "ADMIN_ID") if not os.getenv(n, "").strip()]
    if missing:
        raise SystemExit(f".env faylida quyidagilar to'ldirilmagan: {', '.join(missing)}")
    return Config(
        api_id=_int("API_ID"),
        api_hash=os.getenv("API_HASH", "").strip(),
        bot_token=os.environ["BOT_TOKEN"].strip(),
        admin_id=_int("ADMIN_ID"),
        backup_admin_id=_int("BACKUP_ADMIN_ID"),
        anthropic_api_key=os.getenv("ANTHROPIC_API_KEY", "").strip(),
        ai_model=os.getenv("AI_MODEL", "claude-opus-5-5").strip(),
        tz=ZoneInfo(os.getenv("TIMEZONE", "Asia/Tashkent")),
        data_dir=data_dir,
        db_path=data_dir / "bizdaish.db",
        session_path=data_dir / "userbot",
    )
