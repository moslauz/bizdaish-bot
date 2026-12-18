"""Kelgan postni qayta ishlash: filtrlar → takrorlanish → AI → navbatga qo'yish."""
from __future__ import annotations

import json
import re
import logging
from typing import Awaitable, Callable

from . import filters as F
from .ai import AI, AIError
from .db import DB, now
from .formatter import strip_source_mentions
from .regions import REGION_BY_SLUG, REGIONS, detect_regions

log = logging.getLogger(__name__)

Notify = Callable[[str, str | None], Awaitable[None]]  # (matn, cooldown kaliti)

# Rad etish sabablari (kod -> o'qiladigan nom)
REASONS = {
    "short": "Matn juda qisqa",
    "stop": "Stop-so'z",
    "blacklist": "Qora ro'yxat",
    "scam": "Firibgarlik belgisi",
    "halal": "Halollik",
    "no_contact": "Aloqa ma'lumoti yo'q",
    "not_vacancy": "Vakansiya emas",
    "ai_refusal": "AI tekshira olmadi (shubhali)",
    "duplicate": "Takror",
    "error": "Texnik xato",
    "manual": "Admin navbatdan olib tashlagan",
}


class Processor:
    def __init__(self, db: DB, ai: AI, notify: Notify):
        self.db = db
        self.ai = ai
        self.notify = notify

    async def _source_usernames(self) -> set[str]:
        rows = await self.db.fetchall("SELECT username FROM sources WHERE username IS NOT NULL")
        return {r["username"].lower() for r in rows if r["username"]}

    async def _reject(self, post_id: int, region: str, source_chat_id: int, code: str, detail: str = "") -> None:
        status = "duplicate" if code == "duplicate" else "rejected"
        await self.db.execute(
            "UPDATE posts SET status=?, reject_reason=?, reject_detail=? WHERE id=?",
            (status, code, detail[:300], post_id),
        )
        await self.db.event("duplicate" if code == "duplicate" else "rejected", region, source_chat_id, reason=code)

    async def _is_duplicate(self, post_id: int, thash: str, pkey: str, tkey: str) -> bool:
        since = now() - int(self.db.get("dup_days")) * 86400
        row = await self.db.fetchone(
            "SELECT id FROM posts WHERE id<>? AND created_at>=? AND status IN ('processing','queued','published','closed','unrouted') "
            "AND (text_hash=? OR (?<>'' AND phones_key=? AND ?<>'' AND title_key=?)) LIMIT 1",
            (post_id, since, thash, pkey, pkey, tkey, tkey),
        )
        return row is not None

    async def check_text(self, text: str) -> tuple[str, str] | None:
        """Kalit so'z filtrlari. Rad etilsa (kod, tafsilot) qaytaradi."""
        if len((text or "").strip()) < int(self.db.get("min_text_len")):
            return "short", ""
        w = F.find_word(await self.db.words("stop"), text)
        if w:
            return "stop", w
        bl = await self.db.blacklist()
        for p in F.extract_phones(text):
            if p in bl:
                return "blacklist", p
        for u in F.extract_usernames(text):
            if "@" + u in bl:
                return "blacklist", "@" + u
        w = F.find_word(await self.db.words("scam"), text)
        if w:
            return "scam", w
        w = F.find_word(await self.db.words("halal"), text)
        if w:
            return "halal", w
        return None

    async def analyze(self, text: str, region: str, source_usernames: set[str]) -> tuple[dict | None, tuple[str, str] | None]:
        """AI tahlili. (data, rad_sababi) qaytaradi."""
        region_name = REGION_BY_SLUG[region].name if region in REGION_BY_SLUG else region
        use_ai = self.db.get("ai_enabled") and self.ai.available
        if use_ai:
            try:
                res = await self.ai.analyze(text, region_name)
            except AIError as e:
                log.warning("AI xatosi: %s", e)
                if self.ai.consecutive_failures >= 5:
                    await self.notify(
                        f"⚠️ AI ishlamayapti: {e}\nPostlar AIsiz (faqat kalit so'z filtri bilan) joylanmoqda.",
                        "ai_down")
                res = "error"
            if res is None:
                return None, ("ai_refusal", "")
            if res != "error":
                if not res.is_vacancy:
                    return None, ("not_vacancy", res.reject_reason)
                if not res.halal_ok:
                    return None, ("halal", res.reject_reason)
                if res.scam_suspected:
                    return None, ("scam", res.reject_reason)
                data = res.model_dump()
                self._verify_contacts(data, text, source_usernames)
                return data, None
        # AIsiz rejim: asl matn, hamkor imzosi olib tashlanadi
        return {
            "raw_fallback": strip_source_mentions(text, source_usernames),
            "language": "ru" if _looks_russian(text) else "uz",
            "phones": F.extract_phones(text),
            "usernames": [u for u in F.extract_usernames(text) if u not in source_usernames],
            "links": [],
            "profession": "",
            "title": F.first_line(text),
        }, None

    @staticmethod
    def _verify_contacts(data: dict, text: str, source_usernames: set[str]) -> None:
        """AI qaytargan aloqa ma'lumotlari asl matnda borligini tekshiradi (o'ylab topilmasin)."""
        orig_phones = set(F.extract_phones(text))
        phones = [p for p in data.get("phones") or [] if F.digits_of(p) in orig_phones]
        if not phones and orig_phones:
            phones = [_fmt_phone(p) for p in F.extract_phones(text)]
        data["phones"] = phones
        orig_users = set(F.extract_usernames(text))
        users = []
        for u in data.get("usernames") or []:
            key = u.lstrip("@").lower()
            if key in orig_users and key not in source_usernames:
                users.append("@" + u.lstrip("@"))
        data["usernames"] = users
        low = text.lower()
        links = []
        user_keys = {u.lstrip("@").lower() for u in users}
        for link in data.get("links") or []:
            l_low = link.lower().rstrip("/")
            if not l_low or l_low not in low or any(("t.me/" + s) in l_low for s in source_usernames):
                continue
            # papka (addlist), taklif havolalari — reklama; @username bilan takror — kerak emas
            if re.search(r"(?:t|telegram)\.me/(?:addlist/|\+|joinchat/)", l_low):
                continue
            m = re.search(r"(?:t|telegram)\.me/([a-z][\w]{3,31})$", l_low)
            if m and m.group(1) in user_keys:
                continue
            links.append(link)
        data["links"] = links[:2]

    async def handle_new(self, source: dict, msg_id: int, text: str) -> None:
        region = source["region"]
        src_chat = source["chat_id"]
        post_id = await self._insert(src_chat, msg_id, region, text)
        if post_id is None:
            return
        try:
            await self._process(post_id, region, src_chat, text)
        except Exception as e:  # noqa: BLE001
            log.exception("Post #%s qayta ishlanmadi", post_id)
            await self._reject(post_id, region, src_chat, "error", str(e))

    async def _process(self, post_id: int, region: str, src_chat: int, text: str) -> None:
        await self.db.execute("UPDATE sources SET last_post_at=? WHERE chat_id=?", (now(), src_chat))
        await self.db.event("received", region, src_chat)

        bad = await self.check_text(text)
        if bad:
            await self._reject(post_id, region, src_chat, *bad)
            return
        source_usernames = await self._source_usernames()
        phones = F.extract_phones(text)
        users = [u for u in F.extract_usernames(text) if u not in source_usernames]
        if self.db.get("require_contact") and not phones and not users:
            await self._reject(post_id, region, src_chat, "no_contact")
            return
        thash = F.text_hash(text)
        pkey = F.phones_key(phones)
        fkey = F.title_key(F.first_line(text))
        await self.db.execute("UPDATE posts SET text_hash=?, phones_key=?, title_key=? WHERE id=?",
                              (thash, pkey, fkey, post_id))
        if await self._is_duplicate(post_id, thash, pkey, fkey):
            await self._reject(post_id, region, src_chat, "duplicate")
            return

        data, bad = await self.analyze(text, region, source_usernames)
        if bad:
            await self._reject(post_id, region, src_chat, *bad)
            return
        if self.db.get("require_contact") and not (data.get("phones") or data.get("usernames") or data.get("links")):
            await self._reject(post_id, region, src_chat, "no_contact")
            return
        if data.get("title") and not data.get("raw_fallback"):
            tkey = F.title_key(data["title"])
            await self.db.execute("UPDATE posts SET title_key=? WHERE id=?", (tkey, post_id))
            if await self._is_duplicate(post_id, thash, pkey, tkey):
                await self._reject(post_id, region, src_chat, "duplicate")
                return
        await self.enqueue(post_id, region, src_chat, data, text)

    async def _insert(self, src_chat: int, msg_id: int, region: str, text: str) -> int | None:
        exists = await self.db.fetchone(
            "SELECT id FROM posts WHERE source_chat_id=? AND source_msg_id=?", (src_chat, msg_id))
        if exists:
            return None
        return await self.db.execute(
            "INSERT INTO posts(source_chat_id, source_msg_id, region, status, raw_text, created_at) "
            "VALUES(?,?,?,?,?,?)", (src_chat, msg_id, region, "processing", text, now()))

    async def target_regions(self, region: str, data: dict, text: str) -> list[str]:
        if region != "butun":
            return [region]
        guess = data.get("region_guess")
        if guess in REGION_BY_SLUG and guess != "butun":
            return [guess]
        return detect_regions(text, await self.db.region_words())

    async def enqueue(self, post_id: int, region: str, src_chat: int, data: dict, text: str) -> None:
        data["salary_tag"] = F.salary_tag(data.get("salary_min"), data.get("salary_max"),
                                          data.get("salary_currency"), data.get("salary_period"),
                                          float(self.db.get("usd_rate")))
        regions = await self.target_regions(region, data, text)
        effective = regions[0] if len(regions) == 1 else region
        channels: list[int] = []
        to_general = region == "butun"
        for r in regions:
            rs = await self.db.region_setting(r)
            if not rs["active"]:
                continue
            channels += await self.db.routes_for(r)
            to_general = to_general or bool(rs["to_general"])
        general = self.db.get("general_channel_id")
        if to_general and general:
            ch = await self.db.fetchone("SELECT active FROM channels WHERE chat_id=?", (general,))
            if ch and ch["active"]:
                channels.append(general)
        channels = list(dict.fromkeys(channels))
        status = "queued" if channels else "unrouted"
        await self.db.execute(
            "UPDATE posts SET status=?, region=?, data_json=?, profession=? WHERE id=?",
            (status, effective, json.dumps(data, ensure_ascii=False), data.get("profession") or "", post_id),
        )
        for ch in channels:
            await self.db.execute("INSERT OR IGNORE INTO queue(post_id, channel_id, created_at) VALUES(?,?,?)",
                                  (post_id, ch, now()))
        await self.db.event("queued" if channels else "unrouted", effective, src_chat)

    async def enqueue_unrouted(self, region: str) -> int:
        """Viloyat kanalga ulanganda, kutib turgan postlarni navbatga qo'yadi."""
        since = now() - int(self.db.get("queue_ttl_hours")) * 3600
        rows = await self.db.fetchall(
            "SELECT * FROM posts WHERE status='unrouted' AND region=? AND created_at>=?", (region, since))
        for r in rows:
            await self.enqueue(r["id"], r["region"], r["source_chat_id"], json.loads(r["data_json"]), r["raw_text"])
        return len(rows)

    async def restore(self, post_id: int) -> str:
        """Rad etilgan postni admin buyrug'i bilan tiklash (filtrlarsiz)."""
        row = await self.db.fetchone("SELECT * FROM posts WHERE id=?", (post_id,))
        if not row:
            return "Post topilmadi"
        text = row["raw_text"] or ""
        source_usernames = await self._source_usernames()
        data = json.loads(row["data_json"]) if row["data_json"] else None
        if not data:
            region_name = REGION_BY_SLUG.get(row["region"], REGIONS[0]).name
            data = None
            if self.db.get("ai_enabled") and self.ai.available:
                try:
                    res = await self.ai.analyze(text, region_name)
                    if res is not None:
                        data = res.model_dump()
                        self._verify_contacts(data, text, source_usernames)
                except AIError:
                    data = None
            if data is None:
                data = {
                    "raw_fallback": strip_source_mentions(text, source_usernames),
                    "language": "ru" if _looks_russian(text) else "uz",
                    "phones": F.extract_phones(text), "usernames": [], "links": [], "profession": "",
                }
        await self.enqueue(post_id, row["region"], row["source_chat_id"], data, text)
        await self.db.execute("UPDATE posts SET reject_reason=NULL WHERE id=?", (post_id,))
        return "✅ Post navbatga qo'yildi"


def _looks_russian(text: str) -> bool:
    cyr = sum(1 for ch in text if "а" <= ch.lower() <= "я" or ch.lower() == "ё")
    uz_cyr = sum(1 for ch in text if ch.lower() in "ўқғҳ")
    return cyr > 20 and uz_cyr == 0


def _fmt_phone(d9: str) -> str:
    return f"+998 {d9[:2]} {d9[2:5]} {d9[5:7]} {d9[7:]}"
