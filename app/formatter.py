"""Vakansiyani yagona shablonga keltirish (HTML)."""
from __future__ import annotations

import html
import re

from .filters import PHONE_RE, TME_RE, USERNAME_RE, hashtag, utf16_len
from .regions import REGION_BY_SLUG

CAPTION_LIMIT = 1024
TEXT_LIMIT = 4096


def esc(s: str) -> str:
    return html.escape((s or "").strip(), quote=False)


def visible_len(html_text: str) -> int:
    return utf16_len(html.unescape(re.sub(r"<[^>]+>", "", html_text)))


def _contacts(data: dict) -> str:
    parts: list[str] = []
    for p in data.get("phones") or []:
        parts.append(esc(p))
    for u in data.get("usernames") or []:
        u = u.strip()
        if u and not u.startswith("@") and not u.startswith("http") and "t.me" not in u:
            u = "@" + u
        parts.append(esc(u))
    for link in data.get("links") or []:
        parts.append(esc(link))
    return ", ".join(p for p in parts if p)


def render(data: dict, region: str, signature: str, closed: bool = False, salary_tag: str | None = None,
           limit: int = CAPTION_LIMIT) -> str:
    """data — AI natijasi (PostAnalysis.model_dump()) yoki qo'lda tiklangan post maydonlari."""
    reqs = [r for r in (data.get("requirements") or []) if r and r.strip()]

    def build(reqs_: list[str], req_len: int | None) -> str:
        lines: list[str] = []
        if closed:
            lines.append("❌ <b>VAKANSIYA YOPILDI</b>" if data.get("language") != "ru" else "❌ <b>ВАКАНСИЯ ЗАКРЫТА</b>")
            lines.append("")
        if data.get("raw_fallback"):
            raw = data["raw_fallback"]
            lines.append(esc(mask_contacts(raw) if closed else raw))
        else:
            if data.get("title"):
                lines.append(f"💼 <b>{esc(data['title'])}</b>")
            for emoji, key in (("🏢", "employer"), ("📍", "location"), ("💰", "salary_text"), ("🕘", "schedule")):
                if data.get(key):
                    lines.append(f"{emoji} {esc(data[key])}")
            if reqs_:
                lines.append("")
                lines.append("📋")
                lines.extend("• " + esc(_cut(r, req_len)) for r in reqs_)
            bens = [r for r in (data.get("benefits") or []) if r and r.strip()][:6]
            if bens:
                lines.append("")
                lines.append("✅")
                lines.extend("• " + esc(_cut(r, req_len)) for r in bens)
            contacts = _contacts(data)
            if contacts and not closed:
                lines.append("")
                lines.append(f"📞 {contacts}")
        tags = []
        reg = REGION_BY_SLUG.get(region)
        if reg:
            tags.append("#" + reg.hashtag)
        prof = hashtag(data.get("profession") or "")
        if prof:
            tags.append(prof)
        if salary_tag:
            tags.append(salary_tag)
        if tags:
            lines.append("")
            lines.append(" ".join(tags))
        if signature:
            lines.append("")
            lines.append(signature.strip())
        return "\n".join(lines)

    text = build(reqs, None)
    # Matn sig'maguncha talablarni qisqartiramiz; asosiy maydonlar hech qachon qisqartirilmaydi.
    for req_len in (120, 80, 50):
        if visible_len(text) <= limit:
            break
        text = build(reqs, req_len)
    while visible_len(text) > limit and reqs:
        reqs = reqs[:-1]
        text = build(reqs, 50)
    if visible_len(text) > limit and data.get("raw_fallback"):
        raw = data["raw_fallback"]
        overflow = visible_len(text) - limit + 2
        data = {**data, "raw_fallback": raw[: max(0, len(raw) - overflow)] + "…"}
        text = build([], None)
    return text


def mask_contacts(text: str) -> str:
    text = PHONE_RE.sub("—", text)
    text = TME_RE.sub("—", text)
    return USERNAME_RE.sub("—", text)


def _cut(s: str, n: int | None) -> str:
    s = s.strip()
    if n is None or len(s) <= n:
        return s
    return s[: n - 1].rstrip() + "…"


def strip_source_mentions(text: str, source_usernames: set[str]) -> str:
    """AI ishlamay qolganda: hamkor kanal havolalari va imzosini olib tashlash."""
    out_lines = []
    for line in (text or "").splitlines():
        low = line.lower()
        if any(("@" + u) in low or ("t.me/" + u) in low for u in source_usernames):
            continue
        out_lines.append(line)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out_lines)).strip()
