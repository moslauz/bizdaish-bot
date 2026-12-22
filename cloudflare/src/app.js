// Barcha qismlarni bog'laydi: baza, bot, AI, qayta ishlash, joylash, kuzatish, rejali ishlar.
import { AI } from "./ai.js";
import { DB, now } from "./db.js";
import { Jobs } from "./jobs.js";
import { adminIds, makeNotifier } from "./notify.js";
import { Poller } from "./poller.js";
import { Processor } from "./processor.js";
import { Learner } from "./learn.js";
import { Publisher } from "./publisher.js";
import { Seekers } from "./seekers.js";
import { ensureSeekerWebhook } from "./seekersetup.js";
import { Bot } from "./tg.js";
import { budgetOf, fmtK, isLimitErr, usageLevel, utcDay, writeBudgetOf } from "./usage.js";

export const SCHEMA_VERSION = 18;
export const ALLOWED_UPDATES = ["message", "callback_query", "my_chat_member", "chat_member"];

export async function sha256hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Webhook so'rovlarini tekshirish uchun maxfiy kalit (tokendan hosil qilinadi). */
export async function webhookSecret(token) {
  return (await sha256hex("bizdaish-webhook:" + token)).slice(0, 48);
}

export async function makeApp(env, { fetchImpl = fetch, cacheMs = 0, migrate = false } = {}) {
  const db = new DB(env.DB, { cacheMs });
  let fresh = false;
  try {
    await db.load();
  } catch (e) {
    if (isLimitErr(e)) throw e;
    await db.migrate();
    fresh = true;
    db.settings = null;
    await db.load();
  }
  // sxema yangilanishi faqat taymerda (Scheduler) — bir vaqtda bir necha joyda ishlab yozish limitini yemasin
  if (db.get("schema_v") !== SCHEMA_VERSION && (fresh || cacheMs || migrate)) {
    if (!fresh) await db.migrate();
    await db.set("schema_v", SCHEMA_VERSION);
    if (!db.get("claim_code")) {
      const code = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await db.set("claim_code", code);
    }
  }
  const bot = new Bot(env.BOT_TOKEN, fetchImpl);
  const notify = makeNotifier(env, db, bot);
  const ai = new AI(db, env, notify, fetchImpl);
  const learner = new Learner(db, notify);
  const processor = new Processor(db, ai, notify, learner);
  processor.bot = bot;
  const publisher = new Publisher(db, bot, notify);
  const poller = new Poller(db, processor, publisher, notify, fetchImpl);
  const admins = () => adminIds(env, db);
  const jobs = new Jobs(db, bot, notify, publisher, { fetchImpl, admins, kq: env.KQ, learner });
  const app = { env, db, bot, notify, ai, learner, processor, publisher, poller, jobs, admins, fetch: (...a) => fetchImpl(...a) };
  processor.app = app;
  return app;
}

/** Webhook o'rnatilganini tekshiradi; kerak bo'lsa qayta o'rnatadi. */
export async function ensureWebhook(app, force = false) {
  const { env, db, bot } = app;
  if (!env.BOT_TOKEN || !env.PUBLIC_URL) return null;
  const url = env.PUBLIC_URL.replace(/\/$/, "") + "/tg";
  const secret = await webhookSecret(env.BOT_TOKEN);
  const key = (await sha256hex(url + secret + ALLOWED_UPDATES.join(","))).slice(0, 16);
  const st = db.get("webhook") || {};
  if (!force && st.key === key && now() - (st.checked || 0) < 6 * 3600) return st;
  if (!force && st.key === key) {
    try {
      const info = await bot.call("getWebhookInfo");
      if (info.url === url) {
        const out = { ...st, checked: now(), error: info.last_error_message || null, pending: info.pending_update_count };
        await db.set("webhook", out);
        return out;
      }
    } catch { /* qayta o'rnatamiz */ }
  }
  try {
    await bot.call("setWebhook", {
      url, secret_token: secret, allowed_updates: ALLOWED_UPDATES, max_connections: 10, drop_pending_updates: false,
    });
    const me = await bot.call("getMe");
    const out = { key, checked: now(), ok: true, bot_username: me.username, error: null };
    await db.set("webhook", out);
    await db.set("bot_username", me.username);
    return out;
  } catch (e) {
    const out = { key: null, checked: now(), ok: false, error: e.message };
    await db.set("webhook", out);
    return out;
  }
}

/** Bitta qadam: joylash + navbat bo'yicha (kuzatish | qayta ishlash | tekshirish va rejali ishlar). */
export async function step(app, n) {
  const out = { n, at: now(), phase: n % 3, errors: [] };
  const run = async (name, fn) => {
    try {
      out[name] = await fn();
    } catch (e) {
      console.error(name, e);
      out.errors.push(`${name}: ${String(e.message || e).slice(0, 200)}`);
    }
  };
  if (!app.env.BOT_TOKEN) {
    out.errors.push("BOT_TOKEN yo'q");
    return out;
  }
  const { db } = app;
  // baza o'qishlari: 60% — ogohlantirish, 80% — tejamkor rejim (00:00 UTC da o'zi oddiy rejimga qaytadi)
  const today = app.usage && app.usage.day === utcDay();
  const u = today ? app.usage.reads : 0;
  const wr = today ? app.usage.writes || 0 : 0;
  const lvl = Math.max(usageLevel(u, budgetOf(db)), usageLevel(wr, writeBudgetOf(db)));
  if (lvl) {
    out.lvl = lvl;
    await run("usage", () => usageWarn(app, u, lvl, wr));
  }
  const eco = lvl >= 2;
  await run("webhook", async () => (await ensureWebhook(app))?.ok ?? null);
  await run("published", () => app.publisher.tick(6));
  if (out.phase !== 2 && db.get("seeker_token") && (!eco || out.phase === 0)) {
    await run("seekers", async () => {
      if (out.phase === 0) await ensureSeekerWebhook(app);
      return new Seekers(app).tick(10);
    });
  }
  if (out.phase === 0) {
    // tejamkor rejimda manbalar 2 baravar siyrak o'qiladi (eng ko'p yozadigan ish)
    if (!eco || n % 6 === 0) await run("polled", () => app.poller.pollDue(Number(db.get("poll_batch")) || 8));
  } else if (out.phase === 1) {
    await run("processed", () => app.processor.processPending(Number(db.get("process_batch")) || 10));
  } else {
    // tejamkor rejimda: tahrir/o'chirish tekshiruvi to'xtaydi, rejali ishlar 15 daqiqada bir
    if (!eco) await run("checked", () => app.poller.checkChanges(2));
    app.jobs.used = app.poller.requests;
    if (!eco || n % 45 === 2) await run("jobs", () => app.jobs.run());
  }
  out.tg_calls = app.bot.calls;
  out.tme = app.poller.requests;
  return out;
}

/** Kuniga bir marta har bosqich uchun adminga xabar. */
async function usageWarn(app, reads, lvl, writes = 0) {
  const { db } = app;
  const key = `${utcDay()}:${lvl}`;
  const prev = String(db.get("usage_warned") || "");
  if (prev >= key) return false;
  await db.set("usage_warned", key);
  const b = budgetOf(db), wb = writeBudgetOf(db);
  const byWrites = writes / wb > reads / b;
  const pct = Math.round((byWrites ? writes / wb : reads / b) * 100);
  const what = byWrites ? `yozishlar ${pct}% (${fmtK(writes)} / ${fmtK(wb)})` : `o'qishlar ${pct}% (${fmtK(reads)} / ${fmtK(b)})`;
  const text = lvl >= 2
    ? `🟠 <b>Tejamkor rejim yoqildi.</b> Bugun baza ${what}.\n`
      + "Postlar chiqishda davom etadi; tahrir/o'chirish tekshiruvi to'xtatildi, rejali ishlar siyraklashdi. "
      + "Soat 05:00 da (Toshkent) o'zi oddiy rejimga qaytadi."
    : `🟡 Bugun baza ${what}. Hozircha hammasi joyida, kuzatib turibman.`;
  await app.notify(text);
  return true;
}
