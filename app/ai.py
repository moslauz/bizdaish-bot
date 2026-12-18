"""AI orqali postni tekshirish va shablon maydonlariga ajratish.

Bir nechta AI xizmati (Claude, Gemini, Cloudflare Workers AI, OpenAI-mos API) admin panel orqali
qo'shiladi. Ular tartib bo'yicha sinanadi: biri ishlamasa — keyingisi."""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import re
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Literal, Optional, get_args, get_origin

import aiohttp
import anthropic
from pydantic import BaseModel, Field, ValidationError

from .regions import REGIONS

log = logging.getLogger(__name__)

FALLBACK_BETA = "server-side-fallback-2026-07-01"

HALAL_RULES = """\
The channel owner follows Islamic rules strictly. Policy: if in doubt whether the job falls into one of the
categories below, reject (halal_ok=false). Use halal_ok=false only for these categories; an unclear employer,
an unclear job or signs of fraud go to scam_suspected, not to halal_ok.
Not allowed (halal_ok=false) — the job, the employer's business, or the advertised product involves:
- alcohol (bars, liquor/wine/beer shops, production, serving alcohol);
- gambling: bookmakers, casinos, betting, lotteries;
- pork;
- night clubs, hostesses, escort, karaoke, dancers;
- massage of any kind (masseur/masseuse, "massajist", "massajiska"), spa, sauna, "wellness/health centres"
  (sog'lomlashtirish markazi) hiring young women, and any job with physical contact with clients or intimate services;
- jobs aimed at young women with late-night hours, appearance/age requirements and unusually high pay for vague work;
- fortune telling, magic, psychics;
- interest-based lending: banks (any job at a conventional bank), microfinance, microloans, pawnshops, credit/loan ads;
- tobacco, cigarettes, vapes, hookah, nos (naswar);
- restaurants or wedding halls with music/entertainment, concerts, music-related work;
- insurance companies;
- images of women (only relevant when an image is provided).
Ordinary halal jobs (shops, cafes without alcohol, construction, drivers, IT, teachers, factories, etc.) are fine."""

SYSTEM_PROMPT = f"""\
You process job-vacancy posts from partner Telegram channels in Uzbekistan for a job channel network.
For each post, decide whether it may be published and extract its fields for a fixed template.

Rules:
1. is_vacancy: true only if the post offers a job (an employer looking for workers). Resumes ("looking for a job"),
   ads, courses, news, promotions and giveaways are not vacancies.
2. {HALAL_RULES}
3. scam_suspected: true if the post shows fraud signs: upfront payment, fees for documents/training/visa,
   deposits, jobs abroad via intermediaries, unrealistic pay for little work, crypto/forex/investment,
   "earn from home" schemes, or no clear employer and job. Also: paid tasks such as liking, subscribing, writing
   reviews or watching videos for money; "online operator/manager" work with no company named and daily pay in
   dollars; agencies charging for placement, medical checks, uniforms or training; contact only through a bot that
   asks for registration or a fee. If in doubt, mark it as suspected.
4. reject_reason: if is_vacancy=false, halal_ok=false or scam_suspected=true, give a short reason in Uzbek (Latin),
   otherwise an empty string.
5. language: "ru" if the post is in Russian, otherwise "uz".
6. Field text: for "uz" posts write every field in Uzbek Latin script (convert Uzbek Cyrillic to Latin);
   for "ru" posts keep Russian. Correct obvious typos, keep it short and neutral, no emojis.
7. Never invent information. If a field is not in the post, return an empty string / empty list / null.
8. Contacts: copy phone numbers, @usernames and links exactly as in the post. Do not include the partner
   channel's own username, channel promo links, or "subscribe to our channel" lines.
9. requirements: at most 6 short items about the candidate and the work (requirements, duties, who is not accepted).
   benefits: at most 6 short items the employer offers (free transport, meals, dormitory, official employment,
   days off, training, bonuses). Do not drop such conditions: put each one in benefits.
10. profession: one Uzbek Latin word or two joined by underscore naming the profession category,
    e.g. Haydovchi, Sotuvchi, Oshpaz, Buxgalter, IT, Ofitsiant, Quruvchi, O'qituvchi, Tikuvchi, Kuryer, Menejer,
    Omborchi (warehouse, loading, order picking), Yuk_tashuvchi, Farrosh, Qorovul, Operator, Kassir, Shifokor,
    Hamshira, Usta, Elektrik, Payvandchi, Novvoy, Dizayner, Marketolog, HR, Ishchi. Pick the category of the
    actual work described, not a similar-sounding one; for several different positions use the first one.
11. salary: salary_min / salary_max as plain numbers in the stated currency (e.g. "5 mln" -> 5000000,
    "500$" -> 500 with USD). salary_period: month, day, hour, piece or other. salary_text: the salary as
    a short human-readable string, e.g. "5 000 000 – 7 000 000 so'm".
12. region_guess: the region slug the job is located in, if clear from the text; otherwise null.
    Slugs: {", ".join(f"{r.slug} ({r.name})" for r in REGIONS)}.
"""


class PostAnalysis(BaseModel):
    is_vacancy: bool
    halal_ok: bool
    scam_suspected: bool
    reject_reason: str
    language: Literal["uz", "ru"]
    title: str = Field(description="Lavozim / position")
    employer: str
    location: str
    salary_text: str
    salary_min: Optional[float]
    salary_max: Optional[float]
    salary_currency: Optional[Literal["UZS", "USD", "EUR", "RUB"]]
    salary_period: Optional[Literal["month", "day", "hour", "piece", "other"]]
    schedule: str
    requirements: list[str]
    benefits: list[str] = []
    phones: list[str]
    usernames: list[str]
    links: list[str]
    profession: str
    region_guess: Optional[str]


class AdCheck(BaseModel):
    halal_ok: bool
    reason: str




# ======================================================================= xizmat turlari
@dataclass(frozen=True)
class Kind:
    title: str
    default_model: str
    base_url: str          # OpenAI-mos manzil ({account_id} — Cloudflare uchun)
    vision: bool           # rasmni ko'ra oladimi (reklama tekshiruvi uchun)


KINDS: dict[str, Kind] = {
    "claude": Kind("Claude (Anthropic)", "claude-opus-5-5", "", True),
    "gemini": Kind("Google Gemini", "gemini-2.5-flash", "https://generativelanguage.googleapis.com/v1beta/openai", True),
    "workers_ai": Kind("Cloudflare Workers AI", "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
                       "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1", False),
    "openai": Kind("OpenAI-mos API", "", "", False),
}

# Claude modellari: server tomonidagi zaxira (fallbacks) faqat shularda ishlaydi
CLAUDE_FALLBACK_MODELS = {"claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"}

SAMPLE_VACANCY = ("Namangan shahridagi \"Baraka\" non sexiga novvoy kerak. Ish vaqti 07:00-17:00. "
                  "Oylik 4-5 mln so'm. Tel: +998 90 123 45 67")


class AIError(Exception):
    pass


class ProviderError(Exception):
    """Bitta xizmatdagi xato. cooldown — shu xizmat necha soniya chetlab o'tilsin."""

    def __init__(self, msg: str, cooldown: int = 0, alert: bool = False):
        super().__init__(msg)
        self.cooldown = cooldown
        self.alert = alert  # adminni ogohlantirish kerak (kalit/model noto'g'ri)


@dataclass
class Provider:
    id: int
    kind: str
    name: str
    api_key: str
    model: str
    base_url: str
    account_id: str
    priority: int
    active: bool

    @property
    def vision(self) -> bool:
        return KINDS.get(self.kind, KINDS["openai"]).vision

    @property
    def endpoint(self) -> str:
        if self.kind == "claude":
            return self.base_url or ""
        url = self.base_url or KINDS[self.kind].base_url
        return url.replace("{account_id}", self.account_id or "").rstrip("/")


def mask_key(key: str) -> str:
    return ("…" + key[-4:]) if len(key) > 8 else "****"


# ======================================================================= javobni moslash
def extract_json(text: str) -> dict:
    """AI javobidan JSON obyektni ajratib oladi (```json ...``` yoki ortiqcha matn bo'lsa ham)."""
    t = (text or "").strip()
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", t)
    try:
        v = json.loads(t)
    except json.JSONDecodeError:
        a, b = t.find("{"), t.rfind("}")
        if a < 0 or b <= a:
            raise ValueError("javobda JSON yo'q")
        v = json.loads(t[a:b + 1])
    if not isinstance(v, dict):
        raise ValueError("JSON obyekt emas")
    return v


def _empty_for(annotation) -> Any:
    origin = get_origin(annotation)
    if origin is list:
        return []
    if annotation is str:
        return ""
    return None  # Optional[...]


def coerce(model: type[BaseModel], data: dict) -> BaseModel:
    """Claude'dan boshqa AI javobini sxemaga moslaydi. Majburiy bool maydon yo'q bo'lsa — xato."""
    out: dict[str, Any] = {}
    for name, field in model.model_fields.items():
        ann = field.annotation
        v = data.get(name)
        if ann is bool:
            if isinstance(v, str):
                v = v.strip().lower() in ("true", "yes", "1", "ha")
            if not isinstance(v, bool):
                raise ValueError(f"'{name}' maydoni yo'q")
        elif get_origin(ann) is list:
            if v is None:
                v = []
            elif isinstance(v, str):
                v = [v] if v.strip() else []
            elif isinstance(v, list):
                v = [str(x) for x in v if x not in (None, "")]
            else:
                v = []
        elif ann is str:
            v = "" if v is None else str(v)
        out[name] = v
    if model is PostAnalysis:
        lang = str(out.get("language") or "").lower()
        out["language"] = "ru" if lang.startswith("ru") else "uz"
        cur = str(out.get("salary_currency") or "").upper()
        cur = {"SUM": "UZS", "SOM": "UZS", "SO'M": "UZS", "$": "USD"}.get(cur, cur)
        out["salary_currency"] = cur if cur in ("UZS", "USD", "EUR", "RUB") else None
        per = str(out.get("salary_period") or "").lower()
        out["salary_period"] = per if per in ("month", "day", "hour", "piece", "other") else None
        rg = out.get("region_guess")
        out["region_guess"] = rg if isinstance(rg, str) and rg else None
    try:
        return model.model_validate(out)
    except ValidationError as e:
        # noto'g'ri qiymatli ixtiyoriy maydonlarni bo'shatib, yana bir bor urinib ko'ramiz
        for err in e.errors():
            name = err["loc"][0] if err["loc"] else None
            if name in model.model_fields and model.model_fields[name].annotation is not bool:
                out[name] = _empty_for(model.model_fields[name].annotation)
        return model.model_validate(out)


def json_instruction(model: type[BaseModel]) -> str:
    schema = json.dumps(model.model_json_schema(), ensure_ascii=False)
    return ("\n\nOutput format: reply with ONLY one JSON object, no markdown and no extra text, "
            f"matching this JSON schema:\n{schema}")


# ======================================================================= AI router
class AI:
    """Bir nechta AI xizmatini tartib bilan sinaydigan yo'naltirgich.

    analyze()/check_ad() natijasi: model obyekti; None — AI tekshirishni rad etdi (shubhali);
    AIError — hech bir xizmat ishlamadi (tizim AIsiz rejimga o'tadi)."""

    def __init__(self, db, seed_key: str = "", seed_model: str = ""):
        self.db = db
        self.seed_key = seed_key
        self.seed_model = seed_model or KINDS["claude"].default_model
        self.providers: list[Provider] = []
        self.consecutive_failures = 0
        self.notify: Callable[[str, str | None], Awaitable[None]] | None = None
        self._sem = asyncio.Semaphore(3)  # bir vaqtda ko'pi bilan 3 ta so'rov
        self._skip_until: dict[int, float] = {}
        self._no_json_mode: set[int] = set()
        self._claude: dict[int, tuple[str, anthropic.AsyncAnthropic]] = {}
        self._http: aiohttp.ClientSession | None = None

    # ----------------------------------------------------------------- ro'yxat
    async def load(self) -> None:
        """.env dagi ANTHROPIC_API_KEY bo'lsa — bir marta Claude xizmati sifatida qo'shiladi."""
        if self.seed_key:
            import hashlib
            h = hashlib.sha256(self.seed_key.encode()).hexdigest()[:16]
            if self.db.get("ai_env_seed") != h:
                exists = await self.db.fetchone(
                    "SELECT id FROM ai_providers WHERE kind='claude' AND api_key=?", (self.seed_key,))
                if not exists:
                    await self.add("claude", "Claude (.env)", self.seed_key, self.seed_model)
                await self.db.set("ai_env_seed", h)
        await self.reload()

    async def reload(self) -> None:
        rows = await self.db.fetchall("SELECT * FROM ai_providers ORDER BY priority, id")
        self.providers = [
            Provider(r["id"], r["kind"], r["name"], r["api_key"], r["model"], r["base_url"] or "",
                     r["account_id"] or "", r["priority"], bool(r["active"]))
            for r in rows
        ]
        alive = {p.id for p in self.providers}
        for pid in list(self._claude):
            if pid not in alive:
                self._claude.pop(pid)

    async def add(self, kind: str, name: str, api_key: str, model: str, base_url: str = "",
                  account_id: str = "") -> int:
        row = await self.db.fetchone("SELECT COALESCE(MAX(priority), 0) AS m FROM ai_providers")
        from .db import now
        pid = await self.db.execute(
            "INSERT INTO ai_providers(kind, name, api_key, model, base_url, account_id, priority, added_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (kind, name, api_key, model, base_url or None, account_id or None, row["m"] + 10, now()))
        await self.reload()
        return pid

    def get(self, pid: int) -> Provider | None:
        return next((p for p in self.providers if p.id == pid), None)

    @property
    def active(self) -> list[Provider]:
        return [p for p in self.providers if p.active]

    @property
    def available(self) -> bool:
        return bool(self.active)

    @property
    def model(self) -> str:
        act = self.active
        if not act:
            return "AI qo'shilmagan"
        label = f"{act[0].name}: {act[0].model}"
        return label + (f" (+{len(act) - 1} zaxira)" if len(act) > 1 else "")

    def skipped_for(self, pid: int) -> int:
        """Xizmat yana necha soniya chetlab o'tiladi (0 — yo'q)."""
        return max(0, int(self._skip_until.get(pid, 0) - time.time()))

    async def close(self) -> None:
        if self._http:
            await self._http.close()
        for _, c in self._claude.values():
            await c.close()

    # ----------------------------------------------------------------- umumiy tsikl
    async def _run(self, call: Callable[[Provider], Awaitable[Any]], needs_vision: bool = False) -> Any:
        async with self._sem:
            errors: list[str] = []
            for p in list(self.active):
                if needs_vision and not p.vision:
                    continue
                if self.skipped_for(p.id):
                    continue
                try:
                    res = await call(p)
                except ProviderError as e:
                    await self._mark_fail(p, e)
                    errors.append(f"{p.name}: {e}")
                    continue
                await self._mark_ok(p)
                self.consecutive_failures = 0
                return res
            self.consecutive_failures += 1
            if not errors:
                raise AIError("ishlaydigan AI xizmati yo'q (hammasi vaqtincha to'xtatilgan yoki qo'shilmagan)")
            raise AIError("; ".join(errors))

    async def _mark_ok(self, p: Provider) -> None:
        from .db import now
        self._skip_until.pop(p.id, None)
        await self.db.execute("UPDATE ai_providers SET ok_count=ok_count+1, last_ok_at=? WHERE id=?", (now(), p.id))

    async def _mark_fail(self, p: Provider, e: ProviderError) -> None:
        from .db import now
        log.warning("AI %s xatosi: %s", p.name, e)
        if e.cooldown:
            self._skip_until[p.id] = time.time() + e.cooldown
        await self.db.execute(
            "UPDATE ai_providers SET fail_count=fail_count+1, last_error=?, last_error_at=? WHERE id=?",
            (str(e)[:300], now(), p.id))
        if e.alert and self.notify:
            await self.notify(f"🤖 AI xizmati ishlamayapti: <b>{p.name}</b>\n{str(e)[:300]}\n\n"
                              "Admin panel → 🤖 AI xizmatlari bo'limida tekshiring.", f"ai_alert_{p.id}")

    # ----------------------------------------------------------------- Claude
    def _claude_client(self, p: Provider) -> anthropic.AsyncAnthropic:
        cached = self._claude.get(p.id)
        sig = f"{p.api_key}|{p.base_url}"
        if cached and cached[0] == sig:
            return cached[1]
        client = anthropic.AsyncAnthropic(api_key=p.api_key, base_url=p.base_url or None, max_retries=2, timeout=120)
        self._claude[p.id] = (sig, client)
        return client

    async def _call_claude(self, p: Provider, content, output_format, max_tokens: int):
        kwargs: dict[str, Any] = {}
        if p.model in CLAUDE_FALLBACK_MODELS:
            kwargs.update(betas=[FALLBACK_BETA], fallbacks="default")
        if not re.match(r"claude-(3|haiku-4|sonnet-4-5|opus-4-1|opus-4-0|sonnet-4-0)", p.model):
            kwargs["output_config"] = {"effort": "low"}
        try:
            resp = await self._claude_client(p).beta.messages.parse(
                model=p.model,
                max_tokens=max_tokens,
                system=SYSTEM_PROMPT,
                cache_control={"type": "ephemeral"},
                messages=[{"role": "user", "content": content}],
                output_format=output_format,
                **kwargs,
            )
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as e:
            raise ProviderError(f"API kaliti noto'g'ri yoki ruxsat yo'q ({e.status_code})", 3600, alert=True) from e
        except anthropic.NotFoundError as e:
            raise ProviderError(f"Model topilmadi: {p.model}", 3600, alert=True) from e
        except anthropic.RateLimitError as e:
            raise ProviderError("limit tugadi (429)", 600) from e
        except anthropic.APIStatusError as e:
            if e.status_code == 400 and "credit" in str(e.message).lower():
                raise ProviderError("hisobda mablag' tugagan", 3600, alert=True) from e
            raise ProviderError(f"API xatosi {e.status_code}: {str(e.message)[:200]}",
                                60 if e.status_code >= 500 else 600) from e
        except anthropic.APIConnectionError as e:
            raise ProviderError("aloqa yo'q", 60) from e
        except Exception as e:  # noqa: BLE001 — masalan, javob sxemaga mos kelmasa
            raise ProviderError(f"javobni o'qib bo'lmadi: {e}") from e
        if resp.stop_reason == "refusal":
            return None
        if resp.stop_reason == "max_tokens" or resp.parsed_output is None:
            raise ProviderError(f"javob to'liq emas ({resp.stop_reason})")
        return resp.parsed_output

    # ----------------------------------------------------------------- OpenAI-mos (Gemini, Cloudflare, Groq…)
    def _session(self) -> aiohttp.ClientSession:
        if self._http is None or self._http.closed:
            self._http = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=120), trust_env=True)
        return self._http

    async def _post(self, p: Provider, body: dict) -> tuple[int, str]:
        url = p.endpoint + "/chat/completions"
        headers = {"Authorization": f"Bearer {p.api_key}", "Content-Type": "application/json"}
        try:
            async with self._session().post(url, json=body, headers=headers) as r:
                return r.status, await r.text()
        except (aiohttp.ClientError, asyncio.TimeoutError) as e:
            raise ProviderError(f"aloqa yo'q ({type(e).__name__})", 60) from e

    async def _call_openai(self, p: Provider, text: str, image: tuple[bytes, str] | None,
                           output_format: type[BaseModel], max_tokens: int):
        if not p.endpoint.startswith("http"):
            raise ProviderError("manzil (base URL) ko'rsatilmagan", 3600, alert=True)
        user: Any = text
        if image:
            data = base64.b64encode(image[0]).decode()
            user = [{"type": "text", "text": text},
                    {"type": "image_url", "image_url": {"url": f"data:{image[1]};base64,{data}"}}]
        body: dict[str, Any] = {
            "model": p.model,
            "messages": [{"role": "system", "content": SYSTEM_PROMPT + json_instruction(output_format)},
                         {"role": "user", "content": user}],
            "temperature": 0,
            "max_tokens": max_tokens,
        }
        if p.id not in self._no_json_mode:
            body["response_format"] = {"type": "json_object"}
        status, raw = await self._post(p, body)
        if status == 400 and "response_format" in body and re.search(r"response_format|json", raw, re.I):
            self._no_json_mode.add(p.id)  # bu xizmat JSON rejimini bilmaydi — usiz qayta so'raymiz
            body.pop("response_format")
            status, raw = await self._post(p, body)
        if status in (401, 403):
            raise ProviderError(f"API kaliti noto'g'ri yoki ruxsat yo'q ({status})", 3600, alert=True)
        if status == 404:
            raise ProviderError(f"Model yoki manzil topilmadi (404): {raw[:150]}", 3600, alert=True)
        if status == 429:
            raise ProviderError("limit tugadi (429)", 600)
        if status == 402:
            raise ProviderError("hisobda mablag' tugagan (402)", 3600, alert=True)
        if status >= 400:
            raise ProviderError(f"API xatosi {status}: {raw[:200]}", 60 if status >= 500 else 600)
        try:
            resp = json.loads(raw)
            choice = resp["choices"][0]
        except (ValueError, KeyError, IndexError, TypeError) as e:
            raise ProviderError(f"kutilmagan javob: {raw[:150]}") from e
        if choice.get("finish_reason") == "content_filter":
            return None  # Claude'dagi refusal kabi: shubhali
        content = (choice.get("message") or {}).get("content")
        if isinstance(content, list):
            content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
        try:
            return coerce(output_format, extract_json(content or ""))
        except (ValueError, ValidationError) as e:
            raise ProviderError(f"javobni o'qib bo'lmadi: {str(e)[:150]}") from e

    # ----------------------------------------------------------------- bitta xizmatga so'rov
    async def _call(self, p: Provider, text: str, image: tuple[bytes, str] | None,
                    output_format: type[BaseModel], max_tokens: int):
        if p.kind == "claude":
            content: Any = text
            if image:
                content = [{"type": "image", "source": {"type": "base64", "media_type": image[1],
                                                        "data": base64.b64encode(image[0]).decode()}},
                           {"type": "text", "text": text}]
            return await self._call_claude(p, content, output_format, max_tokens)
        return await self._call_openai(p, text, image, output_format, max_tokens)

    # ----------------------------------------------------------------- tashqi funksiyalar
    async def analyze(self, text: str, region_name: str) -> PostAnalysis | None:
        """None — AI tekshirishni rad etdi (refusal): post shubhali deb hisoblanadi."""
        content = f"Source channel region: {region_name}\n\n<post>\n{text}\n</post>"
        return await self._run(lambda p: self._call(p, content, None, PostAnalysis, 4000))

    async def check_ad(self, text: str, image: bytes | None, media_type: str = "image/jpeg") -> AdCheck | None:
        content = ("This is an advertisement (not a vacancy) to be published in the channels. "
                   "Check it only against the halal rules above (and the image, if any). "
                   "Return halal_ok and a short reason in Uzbek (Latin).\n\n<ad>\n" + (text or "(matn yo'q)") + "\n</ad>")
        img = (image, media_type) if image else None
        return await self._run(lambda p: self._call(p, content, img, AdCheck, 2000), needs_vision=bool(image))

    async def test(self, pid: int) -> str:
        """Bitta xizmatni namunaviy vakansiya bilan sinaydi. Xato bo'lsa AIError."""
        p = self.get(pid)
        if not p:
            raise AIError("xizmat topilmadi")
        t0 = time.monotonic()
        content = f"Source channel region: Namangan\n\n<post>\n{SAMPLE_VACANCY}\n</post>"
        try:
            res = await self._call(p, content, None, PostAnalysis, 4000)
        except ProviderError as e:
            await self._mark_fail(p, ProviderError(str(e), 0))
            raise AIError(str(e)) from e
        await self._mark_ok(p)
        dt = time.monotonic() - t0
        if res is None:
            return f"⚠️ Javob keldi ({dt:.1f} s), lekin AI namunani tekshirishni rad etdi."
        ok = res.is_vacancy and res.halal_ok and not res.scam_suspected
        return (f"{'✅' if ok else '⚠️'} Ishlayapti ({dt:.1f} s)\n"
                f"Lavozim: {res.title or '—'} · Oylik: {res.salary_text or '—'} · "
                f"Tel: {', '.join(res.phones) or '—'}\n"
                f"Vakansiya: {'ha' if res.is_vacancy else 'yo`q'} · Halol: {'ha' if res.halal_ok else 'yo`q'}")

    async def list_models(self, pid: int) -> list[str]:
        p = self.get(pid)
        if not p:
            raise AIError("xizmat topilmadi")
        try:
            if p.kind == "claude":
                page = await self._claude_client(p).models.list(limit=50)
                return [m.id for m in page.data]
            async with self._session().get(p.endpoint + "/models",
                                           headers={"Authorization": f"Bearer {p.api_key}"}) as r:
                raw = await r.text()
                if r.status >= 400:
                    raise AIError(f"{r.status}: {raw[:150]}")
            data = json.loads(raw)
            items = data.get("data") or data.get("result") or data.get("models") or []
            return sorted(str(m.get("id") or m.get("name")) for m in items if isinstance(m, dict))
        except AIError:
            raise
        except Exception as e:  # noqa: BLE001
            raise AIError(f"ro'yxatni olib bo'lmadi: {e}") from e
