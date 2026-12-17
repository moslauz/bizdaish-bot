"""Sozlash ro'yxati va userbotni bot orqali ulash (/ulash) testlari — soxta Telethon mijozi bilan."""
from __future__ import annotations

import asyncio
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_offline import TMP, setup  # noqa: E402
from test_admin import ADMIN, AI, RecSession, cb, msg  # noqa: E402

from aiogram import Bot, Dispatcher  # noqa: E402
from aiogram.client.default import DefaultBotProperties  # noqa: E402
from aiogram.fsm.storage.memory import MemoryStorage  # noqa: E402
from telethon import errors  # noqa: E402

from app.admin import content, panel, setup as setup_mod  # noqa: E402
from app.admin.common import AdminOnly, input_router  # noqa: E402
from app.context import Ctx  # noqa: E402
from app.userbot import UserBot  # noqa: E402

AUTHORIZED: set[str] = set()  # sessiya fayllari (soxta)


class Me:
    first_name = "Ishchi"
    username = "ishchi_profil"


class FakeClient:
    def __init__(self, session, api_id, api_hash, **kw):
        self.session, self.api_id, self.api_hash = session, api_id, api_hash
        self.handlers = []
        self.phone = None
        self.code_ok = False

    async def connect(self):
        pass

    async def disconnect(self):
        pass

    def is_connected(self):
        return True

    async def is_user_authorized(self):
        return self.session in AUTHORIZED

    async def send_code_request(self, phone):
        if self.api_hash != "0123456789abcdef0123456789abcdef":
            raise errors.ApiIdInvalidError(request=None)
        self.phone = phone

    async def sign_in(self, phone=None, code=None, password=None):
        if password is not None:
            if not self.code_ok or password != "maxfiy-parol":
                raise errors.PasswordHashInvalidError(request=None)
            AUTHORIZED.add(self.session)
            return Me()
        if code != "12345":
            raise errors.PhoneCodeInvalidError(request=None)
        self.code_ok = True
        raise errors.SessionPasswordNeededError(request=None)

    def add_event_handler(self, fn, ev):
        self.handlers.append(fn)

    async def get_me(self):
        return Me()


async def main():
    cfg, db = await setup()
    object.__setattr__(cfg, "admin_id", ADMIN)
    object.__setattr__(cfg, "api_id", None)
    object.__setattr__(cfg, "api_hash", "")
    session = RecSession()
    bot = Bot("1:x", session=session, default=DefaultBotProperties(parse_mode="HTML"))

    async def notify(text, key=None, cooldown=0):
        pass
    UserBot._make_client = lambda self, a, h: FakeClient(str(self.cfg.session_path), a, h)
    ub = UserBot(cfg, db, notify)
    ub.join_pending = lambda: asyncio.sleep(0)
    await ub.start(None, None)
    assert not ub.ready and ub.client is None and not await ub.healthy()
    assert await ub.get_views(-1, [1]) == {}

    ctx = Ctx(cfg=cfg, db=db, bot=bot, ai=AI(), notify=notify)
    ctx.userbot = ub
    dp = Dispatcher(storage=MemoryStorage())
    dp["ctx"] = ctx
    dp.message.outer_middleware(AdminOnly())
    dp.callback_query.outer_middleware(AdminOnly())
    dp.include_routers(input_router, setup_mod.router, panel.router, content.router)

    async def feed(u):
        before = len(session.sent)
        await asyncio.wait_for(dp.feed_update(bot, u), 10)
        out = session.sent[before:]
        return [getattr(m, "text", None) for n, m in out if n in ("SendMessage", "EditMessageText")], \
            [n for n, _ in out]

    out, _ = await feed(msg("/start"))
    assert "Sozlash:" in out[-1], out
    out, _ = await feed(cb("setup"))
    assert "⬜️ 1. Userbot" in out[-1] and "✅" in out[-1], out
    out, _ = await feed(cb("ubl"))
    assert "ulanmagan" in out[-1]

    # /ulash: api_id -> api_hash (o'chiriladi) -> telefon -> kod -> 2FA
    out, _ = await feed(msg("/ulash"))
    assert "api_id" in out[-1]
    out, _ = await feed(msg("abc"))
    assert "raqamlardan" in out[-1]
    await feed(msg("123456"))
    out, names = await feed(msg("ffffffffffffffffffffffffffffffff"))
    assert "DeleteMessage" in names
    out, _ = await feed(msg("+998 90 123 45 67"))
    assert "api_id yoki api_hash noto'g'ri" in out[-1], out
    # qaytadan, to'g'ri hash bilan
    await feed(msg("/ulash"))
    await feed(msg("123456"))
    await feed(msg("0123456789abcdef0123456789abcdef"))
    out, _ = await feed(msg("90 123 45 67"))
    assert "1a2b3c4d5" in out[-1] and ub.client.phone == "+998901234567", out
    out, names = await feed(msg("5a4b3c2d1"))
    assert "kod noto'g'ri" in out[-1] and "DeleteMessage" in names
    out, _ = await feed(msg("1a2b3c4d5"))
    assert "2FA" in out[-1], out
    out, names = await feed(msg("xato"))
    assert "parol noto'g'ri" in out[-1] and "DeleteMessage" in names
    out, _ = await feed(msg("maxfiy-parol"))
    assert "Userbot ulandi" in out[-1] and "Ishchi" in out[-1], out
    assert ub.ready and await ub.healthy() and len(ub.client.handlers) == 3
    assert db.get("ub_api_id") == 123456 and db.get("ub_api_hash") == "0123456789abcdef0123456789abcdef"
    out, _ = await feed(cb("ubl"))
    assert "✅ Ulangan" in out[-1]
    out, _ = await feed(msg("/ulash"))
    assert "allaqachon" in out[-1]

    # qayta ishga tushganda bazadagi ma'lumot va sessiya bilan o'zi ulanadi
    ub2 = UserBot(cfg, db, notify)
    await ub2.start(None, None)
    assert ub2.ready and ub2.client.api_id == 123456

    # zaxira nusxada api_hash bo'lmaydi
    dest = TMP / "backup_ub.db"
    dest.unlink(missing_ok=True)
    await db.backup_to(dest)
    keys = {r[0] for r in sqlite3.connect(dest).execute("SELECT key FROM settings")}
    assert "ub_api_hash" not in keys and "ub_api_id" in keys

    # yangilash: .git yo'q bo'lsa tushuntiradi
    out, _ = await feed(cb("upd"))
    assert "GitHub" in out[-1] or "eng yangi" in out[-1], out
    out, _ = await feed(cb("se"))
    assert out
    await db.close()
    print("✅ Sozlash va /ulash testlari o'tdi")


if __name__ == "__main__":
    import os
    import traceback
    try:
        asyncio.run(asyncio.wait_for(main(), 120))
    except BaseException:  # noqa: BLE001
        traceback.print_exc()
        os._exit(1)
    os._exit(0)
