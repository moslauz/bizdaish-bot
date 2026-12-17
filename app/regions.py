"""14 ta hudud va "Butun O'zbekiston" manbalar guruhi.

KEYWORDS faqat "Butun O'zbekiston" guruhidagi manbalar uchun ishlatiladi:
matnda shahar/tuman nomi topilsa, post o'sha viloyatga ham yuboriladi.
Admin paneldan qo'shimcha so'zlar qo'shish mumkin (region_words jadvali).
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Region:
    slug: str
    name: str
    hashtag: str
    keywords: tuple[str, ...] = field(default_factory=tuple)


REGIONS: list[Region] = [
    Region("toshkent_sh", "Toshkent shahri", "Toshkent", (
        "toshkent shahri", "toshkent sh", "chilonzor", "yunusobod", "mirzo ulug'bek", "mirzo ulugbek",
        "yakkasaroy", "shayxontohur", "olmazor", "uchtepa", "sergeli", "yashnobod", "mirobod", "bektemir",
        "yangihayot", "чиланзар", "юнусабад", "мирзо улугбек", "яккасарай", "шайхантахур", "алмазар",
        "учтепа", "сергели", "яшнабад", "мирабад", "бектемир", "ташкент", "тошкент",
    )),
    Region("toshkent_v", "Toshkent viloyati", "Toshkent_viloyati", (
        "toshkent viloyati", "chirchiq", "olmaliq", "angren", "bekobod", "nurafshon", "yangiyo'l", "yangiyul",
        "zangiota", "qibray", "parkent", "bo'stonliq", "bostonliq", "g'azalkent", "ohangaron", "piskent",
        "chinoz", "ташкентская область", "чирчик", "алмалык", "ангрен", "бекабад", "нурафшан", "янгиюль",
        "зангиата", "кибрай", "паркент", "бостанлык", "газалкент", "ахангаран", "пскент", "чиназ",
    )),
    Region("andijon", "Andijon", "Andijon", (
        "andijon", "asaka", "xonobod", "shahrixon", "qo'rg'ontepa", "андижан", "андижон", "асака",
        "ханабад", "шахрихан", "кургантепа",
    )),
    Region("buxoro", "Buxoro", "Buxoro", (
        "buxoro", "kogon", "g'ijduvon", "gijduvon", "qorako'l", "vobkent", "бухара", "бухоро", "каган",
        "гиждуван", "каракуль", "вабкент",
    )),
    Region("fargona", "Farg'ona", "Fargona", (
        "farg'ona", "fargona", "farg‘ona", "qo'qon", "qoqon", "marg'ilon", "margilon", "quvasoy", "rishton",
        "oltiariq", "beshariq", "фергана", "фаргона", "коканд", "маргилан", "кувасай", "риштан",
    )),
    Region("jizzax", "Jizzax", "Jizzax", (
        "jizzax", "zomin", "g'allaorol", "gallaorol", "джизак", "жиззах", "зомин", "галляарал",
    )),
    Region("xorazm", "Xorazm", "Xorazm", (
        "xorazm", "urganch", "xiva", "xonqa", "hazorasp", "shovot", "хорезм", "хоразм", "ургенч", "урганч",
        "хива", "ханка", "хазарасп",
    )),
    Region("namangan", "Namangan", "Namangan", (
        "namangan", "chust", "kosonsoy", "to'raqo'rg'on", "uchqo'rg'on", "chortoq", "наманган",
        "чуст", "касансай", "туракурган", "учкурган", "чартак",
    )),
    Region("navoiy", "Navoiy", "Navoiy", (
        "navoiy", "zarafshon", "uchquduq", "karmana", "nurota", "навои", "навоий", "зарафшан", "учкудук",
        "кармана", "нурата",
    )),
    Region("qashqadaryo", "Qashqadaryo", "Qashqadaryo", (
        "qashqadaryo", "qarshi", "shahrisabz", "g'uzor", "koson", "кашкадарья",
        "қашқадарё", "карши", "шахрисабз", "китаб", "гузар", "касан", "мубарек",
    )),
    Region("qoraqalpogiston", "Qoraqalpog'iston", "Qoraqalpogiston", (
        "qoraqalpog'iston", "qoraqalpogiston", "nukus", "xo'jayli", "beruniy", "to'rtko'l", "chimboy",
        "mo'ynoq", "каракалпак", "нукус", "ходжейли", "беруни", "турткуль", "чимбай", "муйнак",
    )),
    Region("samarqand", "Samarqand", "Samarqand", (
        "samarqand", "kattaqo'rg'on", "kattaqorgon", "urgut", "bulung'ur", "jomboy", "pastdarg'om",
        "самарканд", "самарқанд", "каттакурган", "ургут", "булунгур", "джамбай",
    )),
    Region("sirdaryo", "Sirdaryo", "Sirdaryo", (
        "sirdaryo", "guliston", "yangiyer", "boyovut", "сырдарья", "сирдарё", "гулистан",
        "янгиер", "баяут",
    )),
    Region("surxondaryo", "Surxondaryo", "Surxondaryo", (
        "surxondaryo", "termiz", "denov", "sherobod", "boysun", "jarqo'rg'on", "сурхандарья", "сурхондарё",
        "термез", "денау", "шерабад", "байсун", "джаркурган",
    )),
]

# Manbalar uchun maxsus guruh: postlar umumiy kanalga chiqadi,
# matnda shahar nomi topilsa, o'sha viloyat kanaliga ham yuboriladi.
BUTUN = Region("butun", "🌐 Butun O'zbekiston", "Ozbekiston")

REGION_BY_SLUG: dict[str, Region] = {r.slug: r for r in REGIONS}
REGION_BY_SLUG[BUTUN.slug] = BUTUN

SOURCE_GROUPS: list[Region] = REGIONS + [BUTUN]


def detect_regions(text: str, extra_words: dict[str, list[str]] | None = None) -> list[str]:
    """Matndan viloyatlarni kalit so'zlar bo'yicha aniqlaydi (butun guruhi uchun)."""
    low = text.lower().replace("ʻ", "'").replace("ʼ", "'").replace("‘", "'").replace("’", "'")
    found: list[str] = []
    for r in REGIONS:
        words = list(r.keywords) + (extra_words or {}).get(r.slug, [])
        for w in words:
            if _word_in(w.lower(), low):
                found.append(r.slug)
                break
    return found


def _word_in(word: str, text: str) -> bool:
    import re

    return re.search(r"(?<![\w'])" + re.escape(word) + r"(?![\w'])", text) is not None
