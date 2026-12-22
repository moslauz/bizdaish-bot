// AI yo'naltirgich: bir nechta xizmat tartib bilan sinanadi (biri ishlamasa — keyingisi).
// Turlari: workers_ai (Cloudflare'ning o'z AI'si, kalitsiz), claude (Anthropic SDK), gemini va openai (OpenAI-mos API).
import Anthropic from "@anthropic-ai/sdk";
import { now } from "./db.js";
import { AD_SCHEMA, POST_SCHEMA, SYSTEM_PROMPT } from "./prompt.js";

export const KINDS = {
  workers_ai: { title: "Cloudflare Workers AI (bepul)", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", vision: false },
  claude: { title: "Claude (Anthropic)", model: "claude-opus-5-5", vision: true },
  gemini: { title: "Google Gemini", model: "gemini-3.5-flash-lite", vision: true, base: "https://generativelanguage.googleapis.com/v1beta/openai" },
  openai: { title: "OpenAI-mos API", model: "", vision: false },
};
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const CLAUDE_FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);
export const SAMPLE_VACANCY = "Namangan shahridagi \"Baraka\" non sexiga novvoy kerak. Ish vaqti 07:00-17:00. Oylik 4-5 mln so'm. Tel: +998 90 123 45 67";

export class AIError extends Error {}
export class ProviderError extends Error {
  constructor(msg, cooldown = 0, alert = false) {
    super(msg);
    this.cooldown = cooldown; // necha soniya chetlab o'tilsin
    this.alert = alert;       // adminni ogohlantirish (kalit/model noto'g'ri)
  }
}

export const maskKey = (k) => (k && k.length > 8 ? "…" + k.slice(-4) : "****");

// ======================================================================= javobni moslash
export function extractJson(text) {
  // "o'ylaydigan" modellar javob oldidan <think>…</think> yozadi — olib tashlanadi
  let t = (text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^[\s\S]*<\/think>/i, "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  let v;
  try { v = JSON.parse(t); } catch {
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a < 0 || b <= a) throw new Error("javobda JSON yo'q");
    v = JSON.parse(t.slice(a, b + 1));
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("JSON obyekt emas");
  return v;
}

function propType(p) {
  if (p.type) return p.type;
  const t = (p.anyOf || []).map((x) => x.type).find((x) => x && x !== "null");
  return t || "string";
}

/** Javobni sxemaga moslaydi. Majburiy bool maydon yo'q bo'lsa — xato. */
export function coerce(schema, data) {
  const out = {};
  for (const [name, p] of Object.entries(schema.properties)) {
    const type = propType(p);
    const nullable = !!p.anyOf;
    let v = data[name];
    if (type === "boolean") {
      if (typeof v === "string") v = ["true", "yes", "1", "ha"].includes(v.trim().toLowerCase());
      if (typeof v !== "boolean") throw new Error(`'${name}' maydoni yo'q`);
    } else if (type === "array") {
      if (v == null) v = [];
      else if (typeof v === "string") v = v.trim() ? [v] : [];
      else if (Array.isArray(v)) v = v.filter((x) => x != null && x !== "").map(String);
      else v = [];
    } else if (type === "number") {
      if (typeof v === "string") v = /^\s*-?[\d.]+\s*$/.test(v) ? parseFloat(v) : null;
      if (typeof v !== "number" || !isFinite(v)) v = null;
    } else {
      v = v == null ? (nullable ? null : "") : String(v);
    }
    const en = p.enum || (p.anyOf || []).find((x) => x.enum)?.enum;
    if (en && v != null && !en.includes(v)) v = nullable ? null : en[0];
    out[name] = v;
  }
  if (schema === POST_SCHEMA) {
    const lang = String(data.language || "").toLowerCase();
    out.language = lang.startsWith("ru") ? "ru" : "uz";
    let cur = String(data.salary_currency || "").toUpperCase();
    cur = { SUM: "UZS", SOM: "UZS", "SO'M": "UZS", "$": "USD" }[cur] || cur;
    out.salary_currency = ["UZS", "USD", "EUR", "RUB"].includes(cur) ? cur : null;
    if (!out.region_guess) out.region_guess = null;
  }
  return out;
}

const jsonInstruction = (schema) =>
  "\n\nOutput format: reply with ONLY one JSON object, no markdown and no extra text, matching this JSON schema:\n" + JSON.stringify(schema);

/** Bir so'rovda bir nechta post: {"results": [{id, ...POST_SCHEMA}]} */
export const BATCH_SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        ...POST_SCHEMA,
        properties: { id: { type: "integer" }, ...POST_SCHEMA.properties },
        required: ["id", ...POST_SCHEMA.required],
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};
export const batchContent = (items) =>
  `There are ${items.length} separate posts below. Analyze EACH post independently, exactly as the rules above say for one post `
  + "(one post never affects the decision about another). Return one JSON object {\"results\": [...]} with exactly one result per post, "
  + "in the same order, each result having \"id\" equal to the post's id attribute plus all the fields of the single-post schema.\n\n"
  + items.map((it, i) => `<post id="${i + 1}" source_region="${it.regionName}">\n${it.text}\n</post>`).join("\n\n");

/** Paket javobini postlarga ajratadi. Yaroqsiz yoki yo'q natija — undefined (keyin alohida so'raladi). */
export function splitBatch(data, n) {
  let list = null;
  if (Array.isArray(data)) list = data;
  else if (data && typeof data === "object") {
    let inner = data.results;
    if (typeof inner === "string") { try { inner = JSON.parse(inner); } catch { /* matn */ } }
    if (Array.isArray(inner)) list = inner;
    else if (inner && typeof inner === "object") list = Object.values(inner);
    else {
      // boshqa nomdagi ro'yxat ({"posts": [...]}), {"1": {...}, "2": {...}} yoki faqat bitta natija
      const arr = Object.values(data).find((v) => Array.isArray(v) && v.length && typeof v[0] === "object");
      if (arr) list = arr;
      else if ("is_vacancy" in data) list = [{ id: 1, ...data }];
      else if (Object.values(data).every((v) => v && typeof v === "object" && "is_vacancy" in v)) list = Object.values(data);
    }
  }
  if (!list) throw new Error("javobda results ro'yxati yo'q: " + JSON.stringify(data).slice(0, 160));
  const out = new Array(n).fill(undefined);
  list.forEach((r, i) => {
    if (!r || typeof r !== "object") return;
    const idx = Number.isInteger(Number(r.id)) && Number(r.id) >= 1 && Number(r.id) <= n ? Number(r.id) - 1 : (list.length === n ? i : -1);
    if (idx < 0 || out[idx] !== undefined) return;
    try { out[idx] = coerce(POST_SCHEMA, r); } catch { /* bitta natija buzuq — o'sha post alohida tekshiriladi */ }
  });
  if (out.every((x) => x === undefined)) throw new Error("paketdagi natijalarning birortasi ham yaroqli emas: " + JSON.stringify(list).slice(0, 160));
  return out;
}

const untilUtcMidnight = () => {
  const d = new Date();
  return Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - d.getTime()) / 1000) + 60;
};

// ======================================================================= yo'naltirgich
export class AI {
  constructor(db, env, notify = null, fetchImpl = fetch) {
    this.db = db;
    this.env = env;
    this.notify = notify;
    this.fetch = (...a) => fetchImpl(...a);
    this.providers = null;
  }

  async load() {
    if (this.providers) return this.providers;
    let rows = await this.db.all("SELECT * FROM ai_providers ORDER BY priority, id");
    if (!rows.length && !(await this.db.get("ai_seeded")) && this.env?.AI) {
      // Birinchi ishga tushishda bepul Cloudflare AI avtomatik qo'shiladi
      await this.add("workers_ai", "Cloudflare AI", "", KINDS.workers_ai.model);
      await this.db.set("ai_seeded", true);
      rows = await this.db.all("SELECT * FROM ai_providers ORDER BY priority, id");
    }
    this.providers = rows;
    return rows;
  }

  async reload() {
    this.providers = null;
    return this.load();
  }

  async add(kind, name, apiKey, model, baseUrl = "", maxBatch = 0) {
    const m = await this.db.one("SELECT COALESCE(MAX(priority), 0) AS m FROM ai_providers");
    const r = await this.db.run(
      "INSERT INTO ai_providers(kind, name, api_key, model, base_url, priority, added_at, max_batch) VALUES(?,?,?,?,?,?,?,?)",
      kind, name, apiKey || "", model, baseUrl || null, m.m + 10, now(), maxBatch || 0);
    this.providers = null;
    return r.lastId;
  }

  get(id) {
    return (this.providers || []).find((p) => p.id === id) || null;
  }

  get active() {
    return (this.providers || []).filter((p) => p.active);
  }

  get available() {
    return this.active.length > 0;
  }

  get label() {
    const a = this.active;
    if (!a.length) return "AI qo'shilmagan";
    return `${a[0].name}: ${a[0].model}` + (a.length > 1 ? ` (+${a.length - 1} zaxira)` : "");
  }

  // ----------------------------------------------------------------- umumiy tsikl
  async run(callOne, needsVision = false) {
    await this.load();
    const errors = [];
    // ketma-ket 5+ marta xato bergan xizmatlar navbat oxiriga (ishlayotganlari birinchi)
    const order = [...this.active].sort((a, b) => ((a.fail_streak || 0) >= 5) - ((b.fail_streak || 0) >= 5));
    for (const p of order) {
      if (needsVision && !(KINDS[p.kind] || KINDS.openai).vision) continue;
      if (p.skip_until > now()) continue;
      try {
        const res = await callOne(p);
        await this.markOk(p);
        await this.db.set("ai_fail_streak", 0);
        return res;
      } catch (e) {
        const pe = e instanceof ProviderError ? e : new ProviderError(String(e.message || e));
        await this.markFail(p, pe);
        errors.push(`${p.name}: ${pe.message}`);
      }
    }
    await this.db.set("ai_fail_streak", (this.db.get("ai_fail_streak") || 0) + 1);
    if (!errors.length) throw new AIError("ishlaydigan AI xizmati yo'q (hammasi vaqtincha to'xtatilgan yoki qo'shilmagan)");
    throw new AIError(errors.join("; "));
  }

  async markOk(p) {
    p.skip_until = 0;
    p.fail_streak = 0;
    await this.db.run("UPDATE ai_providers SET ok_count=ok_count+1, last_ok_at=?, skip_until=0, fail_streak=0 WHERE id=?", now(), p.id);
  }

  async markFail(p, e) {
    p.fail_streak = (p.fail_streak || 0) + 1;
    let until = e.cooldown ? now() + e.cooldown : 0;
    // surunkali ishlamayotgan xizmat (10+ ketma-ket xato, 6 soatdan beri javob yo'q) — 2 soat dam oladi, keyin o'zi qayta sinaladi
    if (p.fail_streak >= 10 && (!p.last_ok_at || now() - p.last_ok_at > 6 * 3600)) until = Math.max(until, now() + 2 * 3600);
    p.skip_until = until;
    await this.db.run(
      "UPDATE ai_providers SET fail_count=fail_count+1, last_error=?, last_error_at=?, skip_until=?, fail_streak=fail_streak+1 WHERE id=?",
      e.message.slice(0, 300), now(), until, p.id);
    if (e.alert && this.notify) {
      await this.notify(`🤖 AI xizmati ishlamayapti: <b>${p.name}</b>\n${e.message.slice(0, 300)}\n\nAdmin panel → 🤖 AI xizmatlari bo'limida tekshiring.`, `ai_alert_${p.id}`);
    }
  }

  // ----------------------------------------------------------------- xizmatlar
  async callWorkers(p, text, image, schema, maxTokens) {
    if (!this.env?.AI) throw new ProviderError("Workers AI ulanmagan", 3600, true);
    let res;
    try {
      res = await this.env.AI.run(p.model, {
        messages: [{ role: "system", content: SYSTEM_PROMPT + jsonInstruction(schema) }, { role: "user", content: text }],
        // paketda JSON rejimi buzuq javob beradi — oddiy matn, JSON keyin ajratib olinadi
        ...(schema === BATCH_SCHEMA ? {} : { response_format: { type: "json_object" } }),
        max_tokens: maxTokens,
        temperature: 0,
      });
    } catch (e) {
      const msg = String(e.message || e);
      if (/daily free allocation|neurons|4006/i.test(msg)) throw new ProviderError("bugungi bepul limit tugadi", untilUtcMidnight());
      if (/model|not found|5007/i.test(msg)) throw new ProviderError(`Model topilmadi: ${p.model}`, 3600, true);
      throw new ProviderError(`Workers AI xatosi: ${msg.slice(0, 200)}`, 60);
    }
    let content = res?.choices?.[0]?.message?.content ?? res?.response;
    if (res?.choices?.[0]?.finish_reason === "content_filter") return null;
    if (content && typeof content === "object") return this.shape(schema, content);
    try { return this.shape(schema, extractJson(content || "")); } catch (e) {
      throw new ProviderError(`javobni o'qib bo'lmadi: ${String(e.message).slice(0, 150)}`);
    }
  }

  async callClaude(p, text, image, schema, maxTokens) {
    const client = new Anthropic({ apiKey: p.api_key, baseURL: p.base_url || undefined, maxRetries: 2, timeout: 120000, fetch: this.fetch });
    const content = image
      ? [{ type: "image", source: { type: "base64", media_type: image.mediaType, data: image.base64 } }, { type: "text", text }]
      : text;
    const params = {
      model: p.model,
      max_tokens: maxTokens,
      system: SYSTEM_PROMPT,
      cache_control: { type: "ephemeral" },
      messages: [{ role: "user", content }],
      output_config: { format: { type: "json_schema", schema } },
    };
    if (!/claude-(3|haiku-4|sonnet-4-5|opus-4-1|opus-4-0|sonnet-4-0)/.test(p.model)) params.output_config.effort = "low";
    if (CLAUDE_FALLBACK_MODELS.has(p.model)) {
      params.betas = [FALLBACK_BETA];
      params.fallbacks = "default";
    }
    let resp;
    try {
      resp = await client.beta.messages.create(params);
    } catch (e) {
      const st = e.status || 0;
      if (st === 401 || st === 403) throw new ProviderError(`API kaliti noto'g'ri yoki ruxsat yo'q (${st})`, 3600, true);
      if (st === 404) throw new ProviderError(`Model topilmadi: ${p.model}`, 3600, true);
      if (st === 429) throw new ProviderError("limit tugadi (429)", 600);
      if (st === 400 && /credit/i.test(String(e.message))) throw new ProviderError("hisobda mablag' tugagan", 3600, true);
      if (st) throw new ProviderError(`API xatosi ${st}: ${String(e.message).slice(0, 200)}`, st >= 500 ? 60 : 600);
      throw new ProviderError(`aloqa yo'q: ${String(e.message || e).slice(0, 100)}`, 60);
    }
    if (resp.stop_reason === "refusal") return null;
    if (resp.stop_reason === "max_tokens") throw new ProviderError("javob to'liq emas (max_tokens)");
    const out = (resp.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    try { return this.shape(schema, extractJson(out)); } catch (e) {
      throw new ProviderError(`javobni o'qib bo'lmadi: ${String(e.message).slice(0, 150)}`);
    }
  }

  /** Paket javobi xom holda qaytadi (splitBatch ajratadi), qolganlari sxemaga moslanadi. */
  shape(schema, data) {
    return schema === BATCH_SCHEMA ? data : coerce(schema, data);
  }

  endpoint(p) {
    return (p.base_url || KINDS[p.kind]?.base || "").replace(/\/+$/, "");
  }

  headers(p) {
    const h = { "Content-Type": "application/json" };
    if (p.api_key) h.Authorization = `Bearer ${p.api_key}`; // ba'zi bepul xizmatlar kalitsiz ishlaydi
    return h;
  }

  async postOpenai(p, body, timeout = 30000) {
    try {
      const r = await this.fetch(this.endpoint(p) + "/chat/completions", {
        method: "POST",
        headers: this.headers(p),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout), // sekin javob — keyingi xizmatga o'tiladi
      });
      return [r.status, await r.text()];
    } catch (e) {
      throw new ProviderError(`aloqa yo'q (${String(e.message || e).slice(0, 80)})`, 60);
    }
  }

  async callOpenai(p, text, image, schema, maxTokens) {
    if (!/^https?:\/\//.test(this.endpoint(p))) throw new ProviderError("manzil (base URL) ko'rsatilmagan", 3600, true);
    const user = image
      ? [{ type: "text", text }, { type: "image_url", image_url: { url: `data:${image.mediaType};base64,${image.base64}` } }]
      : text;
    const body = {
      model: p.model,
      messages: [{ role: "system", content: SYSTEM_PROMPT + jsonInstruction(schema) }, { role: "user", content: user }],
      temperature: 0,
      max_tokens: maxTokens,
    };
    if (!p.no_json_mode) body.response_format = { type: "json_object" };
    const timeout = schema === BATCH_SCHEMA ? 90000 : 30000;
    let [status, raw] = await this.postOpenai(p, body, timeout);
    if (status === 400 && body.response_format && /response_format|json/i.test(raw)) {
      delete body.response_format;
      p.no_json_mode = 1;
      await this.db.run("UPDATE ai_providers SET no_json_mode=1 WHERE id=?", p.id);
      [status, raw] = await this.postOpenai(p, body, timeout);
    }
    if (status === 400 && /developer instruction|system (role|message|instruction)/i.test(raw)) {
      // model tizim ko'rsatmasini qabul qilmaydi — ko'rsatma foydalanuvchi xabariga qo'shiladi
      const sys = body.messages.shift().content;
      const u = body.messages[0];
      u.content = Array.isArray(u.content) ? [{ type: "text", text: sys }, ...u.content] : sys + "\n\n" + u.content;
      [status, raw] = await this.postOpenai(p, body, timeout);
    }
    if (status === 401 || status === 403) throw new ProviderError(`API kaliti noto'g'ri yoki ruxsat yo'q (${status})`, 3600, true);
    if (status === 404) throw new ProviderError(`Model yoki manzil topilmadi (404): ${raw.slice(0, 150)}`, 3600, true);
    if (status === 429) {
      const daily = /per.?day|daily|\bRPD\b|\bTPD\b|free-models-per-day/i.test(raw);
      const why = raw.replace(/\s+/g, " ").slice(0, 160);
      throw new ProviderError((daily ? "kunlik limit tugadi (429)" : "limit tugadi (429)") + (why ? `: ${why}` : ""), daily ? Math.min(untilUtcMidnight(), 6 * 3600) : 600);
    }
    if (status === 413 || (status === 400 && /too large|context length|maximum context|tokens? limit/i.test(raw))) {
      throw new ProviderError(`so'rov bu xizmat uchun juda katta (${status})`);
    }
    if (status === 402) throw new ProviderError("hisobda mablag' tugagan (402)", 3600, true);
    if (status === 503 || status === 524 || status === 529) throw new ProviderError(`xizmat band (${status}), 5 daqiqadan keyin qayta uriniladi`, 300);
    if (status >= 400) throw new ProviderError(`API xatosi ${status}: ${raw.slice(0, 200)}`, status >= 500 ? 60 : 600);
    let choice;
    try { choice = JSON.parse(raw).choices[0]; } catch { throw new ProviderError(`kutilmagan javob: ${raw.slice(0, 150)}`); }
    if (choice.finish_reason === "content_filter") return null;
    let content = choice.message?.content;
    if (Array.isArray(content)) content = content.map((x) => x?.text || "").join("");
    if (choice.finish_reason === "length") throw new ProviderError("javob to'liq emas (uzunlik chegarasi)", 300);
    try { return this.shape(schema, extractJson(content || "")); } catch (e) {
      throw new ProviderError(`javobni o'qib bo'lmadi: ${String(e.message).slice(0, 150)}`);
    }
  }

  callProvider(p, text, image, schema, maxTokens) {
    if (p.kind === "workers_ai") return this.callWorkers(p, text, image, schema, maxTokens);
    if (p.kind === "claude") return this.callClaude(p, text, image, schema, maxTokens);
    return this.callOpenai(p, text, image, schema, maxTokens);
  }

  // ----------------------------------------------------------------- tashqi funksiyalar
  /** null — AI tekshirishni rad etdi (shubhali). AIError — hech bir xizmat ishlamadi. */
  analyze(text, regionName) {
    const content = `Source channel region: ${regionName}\n\n<post>\n${text}\n</post>`;
    return this.run((p) => this.callProvider(p, content, null, POST_SCHEMA, 2000));
  }

  /**
   * Bir nechta postni bitta so'rovda tekshiradi. items: [{text, regionName}].
   * Natija: har post uchun ob'ekt yoki undefined (paketda chiqmadi — alohida tekshirish kerak).
   * null qaytsa — AI paketni tekshirishni rad etdi (postlar alohida tekshiriladi).
   */
  async analyzeMany(items) {
    if (items.length === 1) return [await this.analyze(items[0].text, items[0].regionName)];
    const one = async (p, part) => {
      const maxTokens = Math.min(16000, 1300 * part.length + 1000);
      let raw;
      try {
        raw = await this.callProvider(p, batchContent(part), null, BATCH_SCHEMA, maxTokens);
      } catch (e) {
        // javob uzunlik chegarasida kesildi — paketni kichraytirib qayta so'raymiz (har safar xato bermasin)
        if (!(e instanceof ProviderError) || !/to'liq emas/.test(e.message) || part.length < 2) throw e;
        raw = undefined;
      }
      if (raw === null) return null;
      try {
        if (raw === undefined) throw new Error("javob kesildi");
        return splitBatch(raw, part.length);
      } catch (e) {
        if (part.length < 2) throw new ProviderError(`paket javobini o'qib bo'lmadi: ${String(e.message).slice(0, 120)}`);
        // xizmat bu hajmdagi paketni uddalay olmadi: paket o'zi kichraytiriladi (eslab qolinadi) va bo'laklab qayta so'raladi
        const half = Math.max(1, Math.floor(part.length / 2));
        p.max_batch = half;
        await this.db.run("UPDATE ai_providers SET max_batch=? WHERE id=?", half, p.id);
        const out = [];
        for (let i = 0; i < part.length; i += half) {
          const sub = part.slice(i, i + half);
          const r = sub.length === 1 ? [await single(p, sub[0])] : await one(p, sub);
          out.push(...(r || new Array(sub.length).fill(undefined)));
        }
        return out;
      }
    };
    const single = (p, it) => this.callProvider(p, `Source channel region: ${it.regionName}\n\n<post>\n${it.text}\n</post>`, null, POST_SCHEMA, 2000);
    return this.run(async (p) => {
      // ba'zi xizmatlarda javob uzunligi kichik — paket bo'laklarga bo'linadi
      const size = p.max_batch > 0 ? p.max_batch : items.length;
      if (size >= items.length) return one(p, items);
      const out = [];
      for (let i = 0; i < items.length; i += size) {
        const part = items.slice(i, i + size);
        const r = part.length === 1 ? [await single(p, part[0])] : await one(p, part);
        out.push(...(r || new Array(part.length).fill(undefined)));
      }
      return out;
    });
  }

  /** image: {base64, mediaType} yoki null */
  checkAd(text, image) {
    const content = "This is an advertisement (not a vacancy) to be published in the channels. "
      + "Check it only against the halal rules above (and the image, if any). "
      + "Return halal_ok and a short reason in Uzbek (Latin).\n\n<ad>\n" + (text || "(matn yo'q)") + "\n</ad>";
    return this.run((p) => this.callProvider(p, content, image, AD_SCHEMA, 1000), !!image);
  }

  async test(id) {
    await this.load();
    const p = this.get(id);
    if (!p) throw new AIError("xizmat topilmadi");
    const t0 = Date.now();
    let res;
    try {
      res = await this.callProvider(p, `Source channel region: Namangan\n\n<post>\n${SAMPLE_VACANCY}\n</post>`, null, POST_SCHEMA, 2000);
    } catch (e) {
      await this.markFail(p, new ProviderError(String(e.message || e), 0));
      throw new AIError(String(e.message || e));
    }
    await this.markOk(p);
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    if (res == null) return `⚠️ Javob keldi (${dt} s), lekin AI namunani tekshirishni rad etdi.`;
    const ok = res.is_vacancy && res.halal_ok && !res.scam_suspected;
    return `${ok ? "✅" : "⚠️"} Ishlayapti (${dt} s)\nLavozim: ${res.title || "—"} · Oylik: ${res.salary_text || "—"} · `
      + `Tel: ${(res.phones || []).join(", ") || "—"}\nVakansiya: ${res.is_vacancy ? "ha" : "yo'q"} · Halol: ${res.halal_ok ? "ha" : "yo'q"}`;
  }

  async listModels(id) {
    await this.load();
    const p = this.get(id);
    if (!p) throw new AIError("xizmat topilmadi");
    try {
      if (p.kind === "workers_ai") {
        return ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct-fast",
          "@cf/meta/llama-4-scout-17b-16e-instruct", "@cf/qwen/qwen2.5-coder-32b-instruct", "@cf/openai/gpt-oss-20b"];
      }
      if (p.kind === "claude") {
        const client = new Anthropic({ apiKey: p.api_key, baseURL: p.base_url || undefined, fetch: this.fetch });
        const page = await client.models.list({ limit: 50 });
        return page.data.map((m) => m.id);
      }
      const r = await this.fetch(this.endpoint(p) + "/models", { headers: this.headers(p) });
      const raw = await r.text();
      if (r.status >= 400) throw new AIError(`${r.status}: ${raw.slice(0, 150)}`);
      const d = JSON.parse(raw);
      const items = d.data || d.models || [];
      let names = items.map((m) => String(m.id || m.name).replace(/^models\//, ""));
      if (p.kind === "gemini") {
        // faqat matn yozadigan Gemini modellari; tavsiya etilganlar birinchi
        names = names.filter((n) => /^gemini-/.test(n) && !/embedding|tts|image|audio|live|veo|imagen/.test(n));
        const rank = (n) => (n === "gemini-2.5-flash" ? 0 : n === "gemini-2.5-flash-lite" ? 1 : /flash/.test(n) && !/preview|exp/.test(n) ? 2 : /preview|exp/.test(n) ? 4 : 3);
        return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
      }
      return names.sort();
    } catch (e) {
      if (e instanceof AIError) throw e;
      throw new AIError(`ro'yxatni olib bo'lmadi: ${e.message || e}`);
    }
  }
}
