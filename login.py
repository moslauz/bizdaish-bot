"""Userbot profilini serverda ulash (zaxira yo'l; asosiy yo'l — botga /ulash). Ishga tushirish: python login.py

Telefon raqam, Telegram'dan kelgan kod va 2FA parolini shu oynada kiritasiz.
Hech kimga, hech qayerga yubormang.
"""
from __future__ import annotations

import asyncio

from telethon import TelegramClient

from app.config import load_config


async def main() -> None:
    cfg = load_config()
    if not (cfg.api_id and cfg.api_hash):
        raise SystemExit("API_ID va API_HASH .env da yo'q. Osonroq yo'l: botga /ulash deb yozing.")
    client = TelegramClient(str(cfg.session_path), cfg.api_id, cfg.api_hash)
    await client.start()  # telefon, kod va 2FA parolini so'raydi
    me = await client.get_me()
    print(f"\n✅ Ulandi: {me.first_name} (id {me.id}). Sessiya saqlandi: {cfg.session_path}.session")
    print("⚠️ Bu session faylini hech kimga bermang — u profilingizga to'liq kirish kaliti.")
    await client.disconnect()


if __name__ == "__main__":
    asyncio.run(main())
