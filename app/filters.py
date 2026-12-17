"""Matnni tekshirish: kalit so'zlar, aloqa ma'lumotlari, takrorlanish va maosh heshteglari."""
from __future__ import annotations

import hashlib
import re

APOSTROPHES = str.maketrans({"ʻ": "'", "ʼ": "'", "‘": "'", "’": "'", "`": "'", "´": "'"})

PHONE_RE = re.compile(
    r"(?<!\d)(?:\+?\s?998[\s\-.]?)?\(?(\d{2})\)?[\s\-.]?(\d{3})[\s\-.]?(\d{2})[\s\-.]?(\d{2})(?!\d)"
)
USERNAME_RE = re.compile(r"(?<![\w@])@([A-Za-z][A-Za-z0-9_]{3,31})\b")
TME_RE = re.compile(r"(?:https?://)?(?:t|telegram)\.me/(?:s/)?([A-Za-z][A-Za-z0-9_]{3,31})\b", re.I)
URL_RE = re.compile(r"https?://\S+|(?:t|telegram)\.me/\S+", re.I)


def norm(text: str) -> str:
    return (text or "").translate(APOSTROPHES).lower()


def match_word(word: str, low_text: str) -> bool:
    """So'z oxirida bo'sh joy bo'lsa — to'liq so'z; aks holda so'z boshi (qo'shimchalar bilan) mos keladi."""
    w = norm(word)
    whole = w.endswith(" ")
    w = w.strip()
    if not w:
        return False
    pattern = r"(?<![\w'])" + re.escape(w) + (r"(?![\w'])" if whole else "")
    return re.search(pattern, low_text) is not None


def find_word(words: list[str], text: str) -> str | None:
    low = norm(text)
    for w in words:
        if match_word(w, low):
            return w.strip()
    return None


def extract_phones(text: str) -> list[str]:
    """Telefon raqamlarini 9 xonali ko'rinishda qaytaradi (masalan, 901234567)."""
    out: list[str] = []
    for m in PHONE_RE.finditer(text or ""):
        digits = "".join(m.groups())
        if digits not in out:
            out.append(digits)
    return out


def extract_usernames(text: str) -> list[str]:
    out: list[str] = []
    for m in list(USERNAME_RE.finditer(text or "")) + list(TME_RE.finditer(text or "")):
        u = m.group(1).lower()
        if u not in out and not u.startswith("joinchat") and u not in ("addlist", "share"):
            out.append(u)
    return out


def digits_of(s: str) -> str:
    d = re.sub(r"\D", "", s or "")
    return d[-9:] if len(d) >= 9 else d


def phones_key(phones: list[str]) -> str:
    return ",".join(sorted({digits_of(p) for p in phones if len(digits_of(p)) == 9}))


def text_hash(text: str) -> str:
    low = norm(text)
    low = URL_RE.sub(" ", low)
    low = USERNAME_RE.sub(" ", low)
    low = re.sub(r"[^\w]+", " ", low)
    low = re.sub(r"\s+", " ", low).strip()
    return hashlib.sha1(low[:500].encode()).hexdigest()


def title_key(title: str) -> str:
    low = re.sub(r"[^\w]+", " ", norm(title))
    return re.sub(r"\s+", " ", low).strip()[:60]


def first_line(text: str) -> str:
    for line in (text or "").splitlines():
        line = re.sub(r"[^\w\s']", " ", line).strip()
        if len(line) >= 3:
            return line
    return ""


def utf16_len(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def salary_tag(smin: float | None, smax: float | None, currency: str | None, period: str | None,
               usd_rate: float) -> str | None:
    """Oylik maoshni so'mga keltirib, oraliq heshtegini qaytaradi."""
    value = smax or smin
    if not value or (period and period != "month"):
        return None
    rate = {"UZS": 1, None: 1, "USD": usd_rate, "EUR": usd_rate * 1.08, "RUB": usd_rate / 90}.get(currency, None)
    if rate is None:
        return None
    uzs = value * rate
    if uzs < 300_000:  # "5" yoki "5 mln" kabi qisqa yozuvlar
        if value < 1000 and currency in (None, "UZS"):
            uzs = value * 1_000_000
        else:
            return None
    if uzs < 3_000_000:
        return "#3mlngacha"
    if uzs < 5_000_000:
        return "#3_5mln"
    if uzs < 10_000_000:
        return "#5_10mln"
    return "#10mlndan"


def hashtag(word: str) -> str | None:
    w = re.sub(r"[^\w]+", "_", (word or "").translate(APOSTROPHES).replace("'", "")).strip("_")
    if not w or len(w) > 30:
        return None
    return "#" + w[0].upper() + w[1:]
