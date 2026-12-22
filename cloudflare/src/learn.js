// O'zini o'qitadigan model: AI qarorlaridan o'rganadi (so'zlar ehtimoli — Naive Bayes).
// Qoida: model postni hech qachon o'zi QABUL qilmaydi — faqat aniq chiqindini (vakansiya emas,
// harom, firibgarlik) rad etadi. Qabul qilish har doim AI orqali (halollik tekshiruvi uchun).
// Model sinovdan o'tmaguncha (oxirgi qarorlarda AI bilan ≥97% mos) faqat kuzatadi.
import * as F from "./filters.js";
import { now } from "./db.js";

export const LABELS = ["ok", "not_vacancy", "halal", "scam"];
export const LABEL_TEXT = { ok: "vakansiya", not_vacancy: "vakansiya emas", halal: "harom", scam: "firibgarlik" };
const MAX_FEATS = 160;      // bitta postdan olinadigan belgilar
const TRAIN_LIMIT = 4000;   // o'qitishda oxirgi misollar soni
const MIN_EXAMPLES = 300;   // shundan kam bo'lsa model ishlamaydi
const MIN_SHADOW = 150;     // o'zi qaror qilishdan oldin kuzatuvdagi ishonchli bashoratlar soni
const MIN_ACC = 0.97;       // ishonchli bashoratlar aniqligi (AI bilan mosligi)
export const CONF = 0.985;  // ishonchli bashorat chegarasi
const AUDIT_EVERY = 10;     // o'zi rad etadiganlarning har 10-tasi baribir AI'ga boradi (nazorat)

/** Matn belgilari: so'zlar, so'z juftlari va bir nechta umumiy belgi. */
export function features(text) {
  const raw = text || "";
  const low = F.cyrToLat(F.norm(raw)).replace(/https?:\/\/\S+/g, " __url ").replace(/@\w+/g, " __user ")
    .replace(/\+?\d[\d\s\-()]{6,}\d/g, " __phone ");
  const words = low.split(/[^\p{L}\p{N}'_]+/u).filter((w) => w.length >= 2 && w.length <= 30);
  const out = new Set();
  for (let i = 0; i < words.length && out.size < MAX_FEATS; i++) {
    out.add(words[i]);
    if (i + 1 < words.length) out.add(words[i] + "_" + words[i + 1]);
  }
  if (F.extractPhones(raw).length) out.add("__has_phone");
  if (/\d[\d\s.,]*\s*(mln|million|ming|so'?m|сум|\$|usd|dollar)/i.test(raw)) out.add("__has_money");
  if (/(t\.me\/\+|joinchat|addlist)/i.test(raw)) out.add("__invite");
  out.add("__len_" + Math.min(6, Math.floor(raw.length / 300)));
  return [...out];
}

/** Misollardan model tuzadi (multinomial NB, so'z bir postda bir marta sanaladi). */
export function train(examples) {
  const docs = Object.fromEntries(LABELS.map((l) => [l, 0]));
  const counts = new Map();
  for (const ex of examples) {
    const li = LABELS.indexOf(ex.label);
    if (li < 0) continue;
    docs[ex.label]++;
    for (const t of ex.feats) {
      let c = counts.get(t);
      if (!c) counts.set(t, (c = [0, 0, 0, 0]));
      c[li]++;
    }
  }
  const t = {};
  const totals = [0, 0, 0, 0];
  for (const [tok, c] of counts) {
    if (c[0] + c[1] + c[2] + c[3] < 2) continue; // bir marta uchragan so'z — shovqin
    t[tok] = c;
    for (let i = 0; i < 4; i++) totals[i] += c[i];
  }
  return { v: 1, n: examples.length, docs, totals, vocab: Object.keys(t).length, t, at: now() };
}

/** Bashorat: {label, p} yoki null (model yo'q/kam). */
export function predict(model, feats) {
  if (!model || model.n < MIN_EXAMPLES) return null;
  const total = LABELS.reduce((s, l) => s + model.docs[l], 0);
  const V = model.vocab + 1;
  const scores = LABELS.map((l, i) => {
    if (!model.docs[l]) return -Infinity;
    let s = Math.log(model.docs[l] / total);
    for (const f of feats) {
      const c = model.t[f];
      if (!c) continue;
      s += Math.log((c[i] + 1) / (model.totals[i] + V));
    }
    return s;
  });
  const m = Math.max(...scores);
  const ex = scores.map((s) => Math.exp(s - m));
  const z = ex.reduce((a, b) => a + b, 0);
  let best = 0;
  for (let i = 1; i < 4; i++) if (ex[i] > ex[best]) best = i;
  return { label: LABELS[best], p: ex[best] / z };
}

/** AI natijasidan yorliq. */
export function labelOf(res) {
  if (!res) return null;
  if (!res.is_vacancy) return "not_vacancy";
  if (!res.halal_ok) return "halal";
  if (res.scam_suspected) return "scam";
  return "ok";
}

let cache = null; // {at, model} — Durable Object xotirasida saqlanadi

export class Learner {
  constructor(db, notify = null) {
    this.db = db;
    this.notify = notify;
  }

  async model() {
    const row = await this.db.one("SELECT trained_at FROM ml_model WHERE id=1");
    if (!row) return null;
    if (cache && cache.at === row.trained_at) return cache.model;
    const full = await this.db.one("SELECT data FROM ml_model WHERE id=1");
    try { cache = { at: row.trained_at, model: JSON.parse(full.data) }; } catch { return null; }
    return cache.model;
  }

  async predictText(text) {
    if (this.db.get("ml_mode") === "off") return null;
    const feats = features(text);
    const pred = predict(await this.model(), feats);
    return pred ? { ...pred, feats } : { feats };
  }

  /** Misolni saqlaydi. source: ai | rule | admin. pred — AI'dan oldingi bashorat (kuzatuv uchun). */
  async record(postId, label, text, source = "ai", pred = null, feats = null) {
    if (!LABELS.includes(label)) return;
    const f = (feats || features(text)).join(" ");
    await this.db.run(
      "INSERT INTO ml_examples(post_id, label, feats, source, pred, pred_p, created_at) VALUES(?,?,?,?,?,?,?) "
      + "ON CONFLICT(post_id) DO UPDATE SET label=excluded.label, source=excluded.source",
      postId, label, f, source, pred?.label || null, pred?.p ?? null, now());
  }

  /** Model o'zi qaror qilishi mumkinmi: oxirgi ishonchli bashoratlar AI bilan qanchalik mos. */
  async stats() {
    const rows = await this.db.all(
      "SELECT label, pred, pred_p FROM ml_examples WHERE source='ai' AND pred IS NOT NULL ORDER BY created_at DESC LIMIT 400");
    const sure = rows.filter((r) => r.pred_p >= CONF && r.pred !== "ok");
    // xavfsizlik o'lchovi: model rad etmoqchi bo'lgan postni AI ham rad etganmi (sababi boshqa bo'lsa ham)
    const ok = sure.filter((r) => r.label !== "ok").length;
    const all = rows.filter((r) => r.pred === r.label).length;
    // misollar soni butun jadvalni sanaydi — 3 soatda bir marta (natija sozlamada saqlanadi)
    let cnt = this.db.get("ml_counts");
    if (!cnt || now() - cnt.at > 3 * 3600) {
      const r = await this.db.one("SELECT COUNT(*) AS n, SUM(source='admin') AS a FROM ml_examples");
      cnt = { n: r?.n || 0, a: r?.a || 0, at: now() };
      await this.db.set("ml_counts", cnt);
    }
    const rejects = rows.filter((r) => r.label !== "ok").length;
    return {
      examples: cnt.n || 0,
      admin: cnt.a || 0,
      checked: rows.length,
      agree: rows.length ? all / rows.length : null,
      sure: sure.length,
      sureAcc: sure.length ? ok / sure.length : null,
      coverage: rejects ? sure.length / rejects : 0, // AI rad etgan postlardan qanchasini model ishonch bilan topgan
    };
  }

  /** Model hozir o'zi rad eta oladimi (sozlama + sinov natijasi). */
  async trusted() {
    if (this.db.get("ml_mode") !== "auto") return false;
    const s = this.db.get("ml_trust");
    return !!(s && s.ok);
  }

  /** Bashorat bo'yicha AI'siz rad etish kerakmi. */
  async decide(pred) {
    if (!pred || !pred.label || pred.label === "ok" || pred.p < CONF) return false;
    if (!(await this.trusted())) return false;
    const n = (this.db.get("ml_auto_n") || 0) + 1;
    await this.db.set("ml_auto_n", n);
    return n % AUDIT_EVERY !== 0; // har 10-tasi nazorat uchun AI'ga boradi
  }

  /** Davriy ish: yangi misollar bo'lsa qayta o'qitish va ishonchni yangilash. */
  async maintain() {
    const last = await this.db.one("SELECT trained_at, n FROM ml_model WHERE id=1");
    const cnt = await this.db.one("SELECT COUNT(*) AS n, MAX(created_at) AS t FROM ml_examples");
    let trained = false;
    if (cnt.n >= 50 && (!last || cnt.t > last.trained_at)) {
      const rows = await this.db.all("SELECT label, feats FROM ml_examples ORDER BY created_at DESC LIMIT ?", TRAIN_LIMIT);
      const model = train(rows.map((r) => ({ label: r.label, feats: (r.feats || "").split(" ").filter(Boolean) })));
      await this.db.run("INSERT INTO ml_model(id, data, n, trained_at) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, n=excluded.n, trained_at=excluded.trained_at",
        JSON.stringify(model), model.n, model.at);
      trained = true;
    }
    // ishonch: kuzatuvda yetarli ishonchli bashorat va aniqlik ≥97%
    const s = await this.stats();
    const ok = s.examples >= MIN_EXAMPLES && s.sure >= MIN_SHADOW && s.sureAcc >= MIN_ACC;
    const prev = this.db.get("ml_trust") || {};
    await this.db.set("ml_trust", { ok, acc: s.sureAcc, sure: s.sure, at: now() });
    if (this.notify && this.db.get("ml_mode") === "auto" && ok !== !!prev.ok) {
      await this.notify(ok
        ? `🧠 <b>Bot o'zi o'rgandi.</b> Oxirgi ${s.sure} ta ishonchli bashoratda AI bilan ${(s.sureAcc * 100).toFixed(1)}% mos.\n`
          + "Endi aniq chiqindini (reklama, rezyume, harom, firibgarlik) AI'ga yubormasdan o'zi rad etadi — AI limiti tejaladi.\n"
          + "Vakansiyani qabul qilish baribir AI orqali. Har 10-tasi nazorat uchun AI'ga yuboriladi."
        : `🧠 Model aniqligi pasaydi (${s.sureAcc == null ? "—" : (s.sureAcc * 100).toFixed(1) + "%"}). U yana faqat kuzatuvchi rejimida — hamma post AI orqali.`, "ml_trust_" + (ok ? 1 : 0), 3600);
    }
    return { trained, ...s, trusted: ok };
  }
}
