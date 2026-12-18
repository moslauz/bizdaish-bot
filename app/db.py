"""Ma'lumotlar bazasi (SQLite) va standart sozlamalar."""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import aiosqlite

SCHEMA = """
PRAGMA journal_mode=WAL;

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Hamkor kanallar (manbalar)
CREATE TABLE IF NOT EXISTS sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER UNIQUE,
    username TEXT,
    title TEXT,
    invite TEXT,                 -- yopiq kanal taklif havolasi yoki @username (qo'shilish uchun)
    region TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    joined INTEGER NOT NULL DEFAULT 0,  -- userbot obuna bo'lganmi
    join_error TEXT,
    added_at INTEGER NOT NULL,
    last_post_at INTEGER
);

-- Bizning kanallarimiz (bot admin bo'lgan)
CREATE TABLE IF NOT EXISTS channels (
    chat_id INTEGER PRIMARY KEY,
    username TEXT,
    title TEXT,
    signature TEXT,              -- bo'sh bo'lsa umumiy imzo ishlatiladi
    image_file_id TEXT,          -- bo'sh bo'lsa umumiy surat
    interval_sec INTEGER,        -- bo'sh bo'lsa standart interval
    daily_limit INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    bot_ok INTEGER NOT NULL DEFAULT 1,  -- bot hali admin ekanmi
    last_post_at INTEGER,
    added_at INTEGER NOT NULL
);

-- Yo'naltirish: viloyat -> kanal(lar)
CREATE TABLE IF NOT EXISTS routes (
    region TEXT NOT NULL,
    channel_id INTEGER NOT NULL,
    PRIMARY KEY (region, channel_id)
);

CREATE TABLE IF NOT EXISTS region_settings (
    region TEXT PRIMARY KEY,
    active INTEGER NOT NULL DEFAULT 1,
    to_general INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS region_words (
    region TEXT NOT NULL,
    word TEXT NOT NULL,
    PRIMARY KEY (region, word)
);

-- Har bir kelgan post
CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_chat_id INTEGER NOT NULL,
    source_msg_id INTEGER NOT NULL,
    region TEXT NOT NULL,
    status TEXT NOT NULL,        -- processing | queued | published | rejected | closed | expired
    reject_reason TEXT,
    reject_detail TEXT,
    raw_text TEXT,
    data_json TEXT,              -- AI chiqargan maydonlar
    text_hash TEXT,
    phones_key TEXT,
    title_key TEXT,
    profession TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (source_chat_id, source_msg_id)
);
CREATE INDEX IF NOT EXISTS posts_hash ON posts(text_hash, created_at);
CREATE INDEX IF NOT EXISTS posts_phones ON posts(phones_key, created_at);
CREATE INDEX IF NOT EXISTS posts_status ON posts(status, created_at);

-- Kanallarga joylash navbati
CREATE TABLE IF NOT EXISTS queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    channel_id INTEGER NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (post_id, channel_id)
);
CREATE INDEX IF NOT EXISTS queue_channel ON queue(channel_id, priority DESC, id);

-- Joylangan postlar
CREATE TABLE IF NOT EXISTS publications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    channel_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    region TEXT,
    profession TEXT,
    published_at INTEGER NOT NULL,
    closed INTEGER NOT NULL DEFAULT 0,
    has_photo INTEGER NOT NULL DEFAULT 0,
    views INTEGER
);
CREATE INDEX IF NOT EXISTS pub_post ON publications(post_id);
CREATE INDEX IF NOT EXISTS pub_time ON publications(published_at);

-- Reklama
CREATE TABLE IF NOT EXISTS ads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT,
    from_chat_id INTEGER NOT NULL,
    from_message_id INTEGER NOT NULL,
    buttons_json TEXT,
    channels_json TEXT NOT NULL,
    start_at INTEGER NOT NULL,
    pin_hours INTEGER NOT NULL DEFAULT 0,
    delete_hours INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,        -- scheduled | running | done | cancelled
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ad_publications (
    ad_id INTEGER NOT NULL,
    channel_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    published_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    unpinned INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0,
    views INTEGER,
    PRIMARY KEY (ad_id, channel_id)
);

CREATE TABLE IF NOT EXISTS blacklist (
    value TEXT PRIMARY KEY,      -- raqam (faqat raqamlar) yoki @username (kichik harfda)
    kind TEXT NOT NULL,
    added_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wordlists (
    kind TEXT NOT NULL,          -- stop | scam | halal
    word TEXT NOT NULL,
    PRIMARY KEY (kind, word)
);

CREATE TABLE IF NOT EXISTS events (
    ts INTEGER NOT NULL,
    kind TEXT NOT NULL,          -- received | rejected | duplicate | queued | published | expired | closed
    region TEXT,
    source_chat_id INTEGER,
    channel_id INTEGER,
    reason TEXT
);
CREATE INDEX IF NOT EXISTS events_ts ON events(ts);

CREATE TABLE IF NOT EXISTS holidays (
    key TEXT PRIMARY KEY,        -- ramazon_boshi | ramazon_hayiti | qurbon_hayiti
    year INTEGER NOT NULL,       -- milodiy yil
    date TEXT NOT NULL,          -- YYYY-MM-DD
    confirmed INTEGER NOT NULL DEFAULT 0,
    reminded INTEGER NOT NULL DEFAULT 0,
    posted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS search_posts (
    channel_id INTEGER PRIMARY KEY,
    message_id INTEGER NOT NULL,
    posted_at INTEGER NOT NULL
);

-- AI xizmatlari (admin panel orqali qo'shiladi). priority kichik = birinchi sinanadi.
CREATE TABLE IF NOT EXISTS ai_providers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,          -- claude | gemini | workers_ai | openai
    name TEXT NOT NULL,
    api_key TEXT NOT NULL,
    model TEXT NOT NULL,
    base_url TEXT,               -- openai turidagilar uchun (Groq, OpenRouter va h.k.)
    account_id TEXT,             -- Cloudflare Workers AI uchun
    priority INTEGER NOT NULL DEFAULT 100,
    active INTEGER NOT NULL DEFAULT 1,
    ok_count INTEGER NOT NULL DEFAULT 0,
    fail_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    last_error_at INTEGER,
    last_ok_at INTEGER,
    added_at INTEGER NOT NULL
);
"""

DEFAULT_SETTINGS: dict[str, Any] = {
    "paused": False,
    "ai_enabled": True,
    "general_channel_id": None,
    "interval_region_sec": 180,
    "interval_general_sec": 60,
    "night_start": "00:00",
    "night_end": "07:00",
    "juma_enabled": True,
    "juma_start": "12:00",
    "juma_end": "13:30",
    "dup_days": 7,
    "min_text_len": 40,
    "require_contact": True,
    "queue_ttl_hours": 24,
    "silent_source_days": 3,
    "joins_per_day": 15,
    "rejected_ttl_days": 30,
    "ads_daily_limit": 3,
    "ads_gap_minutes": 60,
    "ad_price_per_1000": 0,
    "usd_rate": 12000,
    "signature": "",
    "image_file_id": None,
    "buttons": [
        [{"text": "↗️ Ulashish", "url": "{share}"}],
        [{"text": "📢 Boshqa viloyatlar", "url": ""}, {"text": "📝 E'lon berish", "url": ""}],
    ],
    "holidays_enabled": True,
    "holiday_post_time": "07:00",
    "holiday_texts": {
        "ramazon_boshi": "🌙 <b>Ramazon oyi muborak bo'lsin!</b>\n\nAlloh taolo ro'za va ibodatlaringizni qabul qilsin.",
        "ramazon_hayiti": "🌙 <b>Ramazon hayiti muborak bo'lsin!</b>\n\nAlloh taolo tutgan ro'zalaringizni va qilgan ibodatlaringizni qabul aylasin.",
        "qurbon_hayiti": "🐑 <b>Qurbon hayiti muborak bo'lsin!</b>\n\nAlloh taolo qilgan qurbonliklaringizni va ibodatlaringizni qabul aylasin.",
    },
    "holiday_image_file_id": None,
    "search_post_weekday": 0,     # 0 = dushanba
    "search_post_time": "08:00",
    "report_time": "23:30",
    "backup_time": "03:00",
    "emergency_requested_at": None,
    "emergency_active": False,
}

DEFAULT_WORDS: dict[str, list[str]] = {
    # So'z oxirida bo'sh joy bo'lsa — faqat to'liq so'z; aks holda so'z boshi bo'yicha (qo'shimchalar bilan).
    "stop": [
        "rezyume", "резюме", "ish qidiryapman", "ish qidirayapman", "ищу работу", "#reklama", "#реклама",
        "konkurs", "розыгрыш", "giveaway",
    ],
    "scam": [
        "like bosib",
        "layk bosib",
        "лайк",
        "obuna bo'lib pul",
        "otziv yozib",
        "sharh yozib pul",
        "отзывы за деньги",
        "pul ishlash",
        "заработок без вложений",
        "ishga joylashtirish uchun",
        "forma uchun pul",
        "tibbiy ko'rik uchun pul",
        "o'qish pullik",
        "binance",
        "usdt",
        "трейдинг",
        "xorijga ish",
        "polshaga ish",
        "germaniyaga ish",
        "oldindan to'lov", "oldindan tolov", "предоплата", "hujjat uchun pul", "hujjatlar uchun to'lov",
        "depozit", "депозит", "viza ", "vizaga ", "виза ", "визу ", "визы ", "chet elga ish", "работа за границей", "koreya", "корея",
        "rossiyaga ish", "работа в россии", "uyda o'tirib", "работа на дому без вложений",
        "kuniga 1 mln", "kuniga 1 000 000", "пассивный доход", "passiv daromad", "kripto", "крипто",
        "forex", "форекс", "investitsiya kiriting", "вложения",
    ],
    "halal": [
        # spirtli ichimlik
        "aroq", "vino ", "vinolar", "pivo", "spirtli", "алкоголь", "водка", "вино", "пиво", "бар ", "barmen", "бармен",
        # qimor
        "bukmeker", "букмекер", "kazino", "казино", "sport stavka", "ставки на спорт", "lotereya", "лотерея", "1xbet",
        # cho'chqa go'shti
        "cho'chqa", "свинина", "свинин",
        # tungi klub, hostes, eskort
        "tungi klub", "ночной клуб", "hostes", "хостес", "eskort", "эскорт", "karaoke", "караоке",
        "massaj", "masaj", "массаж", "sauna", "сауна", "spa ", "spa-", "спа ", "spa-салон", "intim", "интим",
        "erotik", "эрот", "striptiz", "стриптиз", "raqqosa", "танцовщиц",
        # fol, sehr
        "folbin", "fol ochish", "гадалка", "ekstrasens", "экстрасенс", "sehr", "магия",
        # foizli kredit, banklar, mikromoliya
        "kredit", "кредит", "mikroqarz", "микрозайм", "mikromoliya", "микрофинанс", "bank", "банк",
        "lombard", "ломбард", "nasiya foiz",
        # tamaki, vape, nos
        "sigaret", "сигарет", "vape", "вейп", "kalyan", "кальян", "nos ", "tamaki", "табак",
        # musiqali restoran, to'yxona
        "to'yxona", "тойхона", "банкетный зал", "banket", "musiqa", "музык",
        # sug'urta
        "sug'urta", "sugurta", "страхов",
        # konsert
        "konsert", "концерт",
    ],
}


def now() -> int:
    return int(time.time())


class DB:
    def __init__(self, path: Path):
        self.path = path
        self.conn: aiosqlite.Connection | None = None
        self._settings: dict[str, Any] = {}

    async def connect(self) -> None:
        self.conn = await aiosqlite.connect(self.path)
        self.conn.row_factory = aiosqlite.Row
        await self.conn.executescript(SCHEMA)
        await self.conn.commit()
        await self._init_defaults()

    async def close(self) -> None:
        if self.conn:
            await self.conn.close()

    async def _init_defaults(self) -> None:
        rows = await self.fetchall("SELECT key, value FROM settings")
        stored = {r["key"]: json.loads(r["value"]) for r in rows}
        for k, v in DEFAULT_SETTINGS.items():
            if k not in stored:
                await self.execute("INSERT INTO settings(key, value) VALUES(?, ?)", (k, json.dumps(v)))
                stored[k] = v
        self._settings = stored
        cnt = await self.fetchone("SELECT COUNT(*) AS c FROM wordlists")
        if cnt["c"] == 0:
            for kind, words in DEFAULT_WORDS.items():
                for w in words:
                    await self.execute("INSERT OR IGNORE INTO wordlists(kind, word) VALUES(?, ?)", (kind, w))

    # --- umumiy yordamchilar ---
    async def execute(self, sql: str, params: tuple | list = ()) -> int:
        cur = await self.conn.execute(sql, params)
        await self.conn.commit()
        return cur.lastrowid

    async def fetchone(self, sql: str, params: tuple | list = ()) -> aiosqlite.Row | None:
        cur = await self.conn.execute(sql, params)
        return await cur.fetchone()

    async def fetchall(self, sql: str, params: tuple | list = ()) -> list[aiosqlite.Row]:
        cur = await self.conn.execute(sql, params)
        return list(await cur.fetchall())

    # --- sozlamalar ---
    def get(self, key: str) -> Any:
        if key in self._settings:
            return self._settings[key]
        return DEFAULT_SETTINGS.get(key)

    async def set(self, key: str, value: Any) -> None:
        self._settings[key] = value
        await self.execute(
            "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, json.dumps(value)),
        )

    # --- so'z ro'yxatlari ---
    async def words(self, kind: str) -> list[str]:
        rows = await self.fetchall("SELECT word FROM wordlists WHERE kind=? ORDER BY word", (kind,))
        return [r["word"] for r in rows]

    async def region_words(self) -> dict[str, list[str]]:
        rows = await self.fetchall("SELECT region, word FROM region_words")
        out: dict[str, list[str]] = {}
        for r in rows:
            out.setdefault(r["region"], []).append(r["word"])
        return out

    async def blacklist(self) -> set[str]:
        rows = await self.fetchall("SELECT value FROM blacklist")
        return {r["value"] for r in rows}

    # --- statistika hodisalari ---
    async def event(self, kind: str, region: str | None = None, source_chat_id: int | None = None,
                    channel_id: int | None = None, reason: str | None = None) -> None:
        await self.execute(
            "INSERT INTO events(ts, kind, region, source_chat_id, channel_id, reason) VALUES(?,?,?,?,?,?)",
            (now(), kind, region, source_chat_id, channel_id, reason),
        )

    # --- viloyat sozlamalari ---
    async def region_setting(self, region: str) -> dict[str, int]:
        row = await self.fetchone("SELECT active, to_general FROM region_settings WHERE region=?", (region,))
        if row is None:
            return {"active": 1, "to_general": 1}
        return {"active": row["active"], "to_general": row["to_general"]}

    async def set_region_setting(self, region: str, field: str, value: int) -> None:
        assert field in ("active", "to_general")
        await self.execute("INSERT OR IGNORE INTO region_settings(region) VALUES(?)", (region,))
        await self.execute(f"UPDATE region_settings SET {field}=? WHERE region=?", (value, region))

    async def routes_for(self, region: str) -> list[int]:
        rows = await self.fetchall(
            "SELECT r.channel_id FROM routes r JOIN channels c ON c.chat_id=r.channel_id "
            "WHERE r.region=? AND c.active=1", (region,))
        return [r["channel_id"] for r in rows]

    async def backup_to(self, dest: Path) -> None:
        async with aiosqlite.connect(dest) as target:
            await self.conn.backup(target)
            # Zaxira nusxa Telegramga yuboriladi — AI kalitlari unga tushmasin
            await target.execute("UPDATE ai_providers SET api_key=''")
            await target.execute("DELETE FROM settings WHERE key='ub_api_hash'")
            await target.commit()
