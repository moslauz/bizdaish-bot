"""Userbot (Telethon): hamkor kanallarni o'qiydi. Hech narsa joylamaydi."""
from __future__ import annotations

import asyncio
import logging
import random
import re
from datetime import datetime

from telethon import TelegramClient, errors, events, functions, types

from .config import Config
from .db import DB, now

log = logging.getLogger(__name__)

INVITE_RE = re.compile(r"(?:https?://)?(?:t|telegram)\.me/(?:\+|joinchat/)([\w-]+)", re.I)
PUBLIC_RE = re.compile(r"^(?:https?://)?(?:t|telegram)\.me/([A-Za-z][\w]{3,31})/?$|^@?([A-Za-z][\w]{3,31})$", re.I)


def message_text(msg) -> str:
    """Post matni + yashirin havolalar (text_url) manzillari."""
    text = msg.message or ""
    urls = []
    for ent in msg.entities or []:
        if isinstance(ent, types.MessageEntityTextUrl) and ent.url not in urls:
            urls.append(ent.url)
    if urls:
        text += "\n" + "\n".join(f"[havola: {u}]" for u in urls)
    return text


class LoginError(Exception):
    pass


class UserBot:
    def __init__(self, cfg: Config, db: DB, notify):
        self.cfg = cfg
        self.db = db
        self.notify = notify
        self.client: TelegramClient | None = None
        self.ready = False  # sessiya bor va hodisalar tinglanmoqda
        self.sources: dict[int, dict] = {}
        self.processor = None
        self.publisher = None
        self.last_error: str | None = None
        self._login: dict | None = None  # bot orqali ulanish jarayoni

    def credentials(self) -> tuple[int, str] | None:
        """api_id/api_hash: .env dan yoki bot orqali kiritilgani (bazadan)."""
        if self.cfg.api_id and self.cfg.api_hash:
            return self.cfg.api_id, self.cfg.api_hash
        api_id, api_hash = self.db.get("ub_api_id"), self.db.get("ub_api_hash")
        if api_id and api_hash:
            return int(api_id), str(api_hash)
        return None

    def _make_client(self, api_id: int, api_hash: str) -> TelegramClient:
        return TelegramClient(str(self.cfg.session_path), api_id, api_hash,
                              flood_sleep_threshold=120, catch_up=True)

    async def reload_sources(self) -> None:
        rows = await self.db.fetchall("SELECT * FROM sources WHERE chat_id IS NOT NULL")
        self.sources = {r["chat_id"]: dict(r) for r in rows}

    async def start(self, processor, publisher) -> None:
        """Sessiya bo'lsa ulanadi. Bo'lmasa tizim baribir ishlaydi va admin /ulash orqali ulaydi."""
        self.processor = processor
        self.publisher = publisher
        await self.reload_sources()
        creds = self.credentials()
        if not creds:
            log.warning("Userbot ulanmagan: api_id/api_hash yo'q")
            return
        self.client = self._make_client(*creds)
        try:
            await self.client.connect()
            authorized = await self.client.is_user_authorized()
        except Exception as e:  # noqa: BLE001
            log.warning("Userbot ulanmadi: %s", e)
            self.last_error = str(e)
            return
        if authorized:
            await self._activate()
        else:
            log.warning("Userbot sessiyasi yo'q — admin /ulash orqali ulashi kerak")

    async def _activate(self) -> None:
        self.client.add_event_handler(self._on_new, events.NewMessage())
        self.client.add_event_handler(self._on_edit, events.MessageEdited())
        self.client.add_event_handler(self._on_delete, events.MessageDeleted())
        me = await self.client.get_me()
        self.ready = True
        log.info("Userbot ishga tushdi: %s", me.first_name)

    async def run(self) -> None:
        while True:
            if not self.ready:
                await asyncio.sleep(5)  # bot orqali ulanishini kutamiz
                continue
            try:
                await self.client.run_until_disconnected()
            except errors.AuthKeyUnregisteredError:
                self.ready = False
                await self.notify("🚨 Userbot sessiyasi bekor qilingan! Botga /ulash deb yozib, profilni qayta ulang.",
                                  "session_dead", 3600)
                continue
            except Exception as e:  # noqa: BLE001
                log.exception("Userbot uzildi")
                self.last_error = str(e)
                await self.notify(f"⚠️ Userbot uzildi, qayta ulanmoqda: {e}", "ub_down", 1800)
                await asyncio.sleep(30)
            try:
                await self.client.connect()
            except Exception:  # noqa: BLE001
                await asyncio.sleep(60)

    # ---------------------------------------------------------------- bot orqali ulash (/ulash)
    async def login_start(self, api_id: int, api_hash: str, phone: str) -> None:
        """Telefonga kod yuboradi. Xatoda LoginError."""
        if self.ready:
            raise LoginError("userbot allaqachon ulangan")
        if self.client:
            try:
                await self.client.disconnect()
            except Exception:  # noqa: BLE001
                pass
        self.client = self._make_client(api_id, api_hash)
        try:
            await self.client.connect()
            await self.client.send_code_request(phone)
        except errors.ApiIdInvalidError:
            raise LoginError("api_id yoki api_hash noto'g'ri")
        except errors.PhoneNumberInvalidError:
            raise LoginError("telefon raqam noto'g'ri")
        except errors.PhoneNumberBannedError:
            raise LoginError("bu raqam Telegram tomonidan bloklangan")
        except errors.FloodWaitError as e:
            raise LoginError(f"Telegram cheklovi: {e.seconds} soniyadan keyin urinib ko'ring")
        except Exception as e:  # noqa: BLE001
            raise LoginError(str(e))
        self._login = {"api_id": api_id, "api_hash": api_hash, "phone": phone}

    async def login_code(self, code: str) -> str:
        """'ok' — ulandi; 'password' — 2FA parol kerak. Xatoda LoginError."""
        if not self._login:
            raise LoginError("avval /ulash ni boshlang")
        try:
            await self.client.sign_in(self._login["phone"], code)
        except errors.SessionPasswordNeededError:
            return "password"
        except errors.PhoneCodeInvalidError:
            raise LoginError("kod noto'g'ri, qaytadan yuboring")
        except errors.PhoneCodeExpiredError:
            raise LoginError("kod eskirgan yoki boshqa chatda ko'rinib qolgani uchun bekor qilingan. "
                             "/ulash bilan qaytadan boshlang va kodni harflar bilan ajratib yuboring")
        except errors.FloodWaitError as e:
            raise LoginError(f"Telegram cheklovi: {e.seconds} soniyadan keyin urinib ko'ring")
        except Exception as e:  # noqa: BLE001
            raise LoginError(str(e))
        await self._finish_login()
        return "ok"

    async def login_password(self, password: str) -> None:
        if not self._login:
            raise LoginError("avval /ulash ni boshlang")
        try:
            await self.client.sign_in(password=password)
        except errors.PasswordHashInvalidError:
            raise LoginError("2FA parol noto'g'ri, qaytadan yuboring")
        except errors.FloodWaitError as e:
            raise LoginError(f"Telegram cheklovi: {e.seconds} soniyadan keyin urinib ko'ring")
        except Exception as e:  # noqa: BLE001
            raise LoginError(str(e))
        await self._finish_login()

    async def _finish_login(self) -> None:
        if not (self.cfg.api_id and self.cfg.api_hash):
            await self.db.set("ub_api_id", self._login["api_id"])
            await self.db.set("ub_api_hash", self._login["api_hash"])
        self._login = None
        await self._activate()

    async def me_name(self) -> str:
        if not self.ready:
            return ""
        try:
            me = await self.client.get_me()
            return f"{me.first_name or ''} {('@' + me.username) if me.username else ''}".strip()
        except Exception:  # noqa: BLE001
            return ""

    # ---------------------------------------------------------------- hodisalar
    def _source(self, chat_id) -> dict | None:
        src = self.sources.get(chat_id)
        if src and src["active"]:
            return src
        return None

    async def _on_new(self, event) -> None:
        src = self._source(event.chat_id)
        if not src or not event.is_channel:
            return
        text = message_text(event.message)
        if not text.strip():
            return  # albomning matnsiz qismlari yoki faqat media
        await asyncio.sleep(random.uniform(2, 8))  # "odamga o'xshash" pauza
        try:
            await self.processor.handle_new(src, event.message.id, text)
        except Exception:  # noqa: BLE001
            log.exception("Postni qayta ishlashda xato")

    async def _on_edit(self, event) -> None:
        src = self._source(event.chat_id)
        if not src:
            return
        text = message_text(event.message)
        if not text.strip():
            return
        try:
            await self.publisher.on_source_edited(event.chat_id, event.message.id, text, self.processor)
        except Exception:  # noqa: BLE001
            log.exception("Tahrirni qayta ishlashda xato")

    async def _on_delete(self, event) -> None:
        if event.chat_id is None or event.chat_id not in self.sources:
            return
        try:
            await self.publisher.on_source_deleted(event.chat_id, list(event.deleted_ids))
        except Exception:  # noqa: BLE001
            log.exception("O'chirishni qayta ishlashda xato")

    # ---------------------------------------------------------------- kanalga qo'shilish
    @staticmethod
    def parse_ref(ref: str) -> tuple[str, str] | None:
        """('invite', hash) yoki ('public', username)."""
        ref = ref.strip()
        m = INVITE_RE.search(ref)
        if m:
            return "invite", m.group(1)
        m = PUBLIC_RE.match(ref)
        if m:
            return "public", (m.group(1) or m.group(2)).lower()
        return None

    async def join(self, ref: str) -> dict:
        """Kanalga obuna bo'ladi va {chat_id, username, title} qaytaradi. Xatoda ValueError."""
        if not self.ready:
            raise ValueError("userbot ulanmagan")
        parsed = self.parse_ref(ref)
        if not parsed:
            raise ValueError("havola tushunarsiz")
        kind, value = parsed
        try:
            if kind == "invite":
                try:
                    res = await self.client(functions.messages.ImportChatInviteRequest(value))
                    chat = res.chats[0]
                except errors.UserAlreadyParticipantError:
                    check = await self.client(functions.messages.CheckChatInviteRequest(value))
                    chat = check.chat
            else:
                entity = await self.client.get_entity(value)
                if not isinstance(entity, types.Channel):
                    raise ValueError("bu kanal emas")
                await self.client(functions.channels.JoinChannelRequest(entity))
                chat = entity
        except (errors.InviteHashExpiredError, errors.InviteHashInvalidError):
            raise ValueError("taklif havolasi eskirgan yoki noto'g'ri")
        except errors.UsernameNotOccupiedError:
            raise ValueError("bunday kanal topilmadi")
        except errors.UsernameInvalidError:
            raise ValueError("username noto'g'ri")
        except errors.ChannelsTooMuchError:
            raise ValueError("profil juda ko'p kanalga obuna bo'lgan (Telegram limiti)")
        except errors.InviteRequestSentError:
            raise ValueError("kanalga qo'shilish so'rovi yuborildi, kanal admini tasdiqlashi kerak")
        except errors.FloodWaitError as e:
            raise ValueError(f"Telegram cheklovi: {e.seconds} soniyadan keyin urinib ko'ring")
        except ValueError:
            raise
        except Exception as e:  # noqa: BLE001
            raise ValueError(str(e))
        return {
            "chat_id": int(f"-100{chat.id}"),
            "username": (getattr(chat, "username", None) or "").lower() or None,
            "title": getattr(chat, "title", "") or "",
        }

    async def join_pending(self) -> None:
        """Navbatdagi manbalarga asta-sekin obuna bo'lish ("qizdirish")."""
        if not self.ready:
            return
        start_of_day = int(datetime.now(self.cfg.tz).replace(hour=0, minute=0, second=0).timestamp())
        done_today = await self.db.fetchone(
            "SELECT COUNT(*) AS c FROM sources WHERE joined=1 AND added_at>=?", (start_of_day,))
        budget = int(self.db.get("joins_per_day")) - done_today["c"]
        if budget <= 0:
            return
        rows = await self.db.fetchall(
            "SELECT * FROM sources WHERE joined=0 AND join_error IS NULL ORDER BY id LIMIT ?", (min(budget, 3),))
        for r in rows:
            try:
                info = await self.join(r["invite"])
            except ValueError as e:
                await self.db.execute("UPDATE sources SET join_error=? WHERE id=?", (str(e), r["id"]))
                await self.notify(f"⚠️ Manbaga qo'shilib bo'lmadi: {r['invite']}\nSabab: {e}")
                continue
            dup = await self.db.fetchone("SELECT id, region FROM sources WHERE chat_id=? AND id<>?",
                                         (info["chat_id"], r["id"]))
            if dup:
                await self.db.execute("DELETE FROM sources WHERE id=?", (r["id"],))
                continue
            await self.db.execute(
                "UPDATE sources SET chat_id=?, username=?, title=?, joined=1, added_at=? WHERE id=?",
                (info["chat_id"], info["username"], info["title"], now(), r["id"]))
            await self.reload_sources()
            await asyncio.sleep(random.uniform(20, 60))

    # ---------------------------------------------------------------- ko'rishlar soni
    async def get_views(self, chat_id: int, ids: list[int], username: str | None = None) -> dict[int, int]:
        out: dict[int, int] = {}
        if not self.ready:
            return out
        try:
            entity = await self.client.get_entity(username or chat_id)
            for i in range(0, len(ids), 100):
                msgs = await self.client.get_messages(entity, ids=ids[i:i + 100])
                for m in msgs:
                    if m and m.views is not None:
                        out[m.id] = m.views
                await asyncio.sleep(1)
        except Exception as e:  # noqa: BLE001
            log.info("Ko'rishlar olinmadi (%s): %s", chat_id, e)
        return out

    async def ensure_member(self, username: str | None) -> None:
        """Statistika uchun userbot bizning ochiq kanallarimizga ham obuna bo'ladi."""
        if not username or not self.ready:
            return
        try:
            entity = await self.client.get_entity(username)
            await self.client(functions.channels.JoinChannelRequest(entity))
        except Exception as e:  # noqa: BLE001
            log.info("Kanalga obuna bo'linmadi (%s): %s", username, e)

    async def healthy(self) -> bool:
        if not self.ready:
            return False
        try:
            return self.client.is_connected() and await self.client.is_user_authorized()
        except Exception:  # noqa: BLE001
            return False
