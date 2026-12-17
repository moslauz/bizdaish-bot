"""Admin panel tugmalari."""
from __future__ import annotations

from aiogram.types import InlineKeyboardButton as B
from aiogram.types import InlineKeyboardMarkup

from ..regions import REGIONS, SOURCE_GROUPS


def kb(rows: list[list[tuple[str, str]]]) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[B(text=t, callback_data=d) for t, d in row] for row in rows if row])


def back(to: str = "m") -> list[tuple[str, str]]:
    return [("⬅️ Orqaga", to)]


def main_menu() -> InlineKeyboardMarkup:
    return kb([
        [("📍 Viloyatlar (manbalar)", "rg"), ("🔀 Yo'naltirish", "rt")],
        [("📢 Mening kanallarim", "ch"), ("🧹 Filtrlar", "fl")],
        [("🕌 Halollik filtri", "hl"), ("🚫 Rad etilganlar", "rj")],
        [("📋 Navbat", "q"), ("💰 Reklama", "ad")],
        [("📊 Statistika", "st"), ("⚙️ Sozlamalar", "se")],
        [("🤖 AI xizmatlari", "ai"), ("👤 Userbot", "ubl")],
        [("🧭 Sozlash ro'yxati", "setup")],
    ])


def regions_grid(prefix: str, counts: dict[str, str] | None = None, include_butun: bool = True) -> list[list[tuple[str, str]]]:
    groups = SOURCE_GROUPS if include_butun else REGIONS
    rows, row = [], []
    for r in groups:
        label = r.name + (f" ({counts[r.slug]})" if counts and r.slug in counts else "")
        row.append((label, f"{prefix}:{r.slug}"))
        if len(row) == 2:
            rows.append(row)
            row = []
    if row:
        rows.append(row)
    return rows


def holiday_kb(key: str, year: int) -> InlineKeyboardMarkup:
    return kb([[("✅ To'g'ri", f"hok:{key}:{year}"), ("📅 Sanani o'zgartirish", f"hed:{key}:{year}")]])


def confirm(yes: str, no: str) -> InlineKeyboardMarkup:
    return kb([[("✅ Ha", yes), ("❌ Yo'q", no)]])
