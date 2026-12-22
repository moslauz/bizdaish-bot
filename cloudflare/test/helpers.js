// Sinov yordamchilari: D1 o'rnida node:sqlite, soxta t.me, Telegram Bot API va Workers AI.
import { DatabaseSync } from "node:sqlite";

class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.params = []; }
  bind(...p) { this.params = p.map((v) => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v)); return this; }
  prep() { return this.db.prepare(this.sql); }
  async all() { const st = this.prep(); const isW = !st.columns().length; if (isW) { const r = st.run(...this.params); return { results: [], meta: { rows_read: 0, rows_written: Number(r.changes) } }; } const results = st.all(...this.params); return { results, meta: { rows_read: results.length, rows_written: /^\s*(INSERT|UPDATE|DELETE)/i.test(this.sql) ? results.length : 0 } }; }
  async first() { return this.prep().get(...this.params) ?? null; }
  async run() {
    const r = this.prep().run(...this.params);
    return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes), rows_read: Number(r.changes), rows_written: Number(r.changes) } };
  }
}

export class FakeD1 {
  constructor() { this.db = new DatabaseSync(":memory:"); }
  prepare(sql) { return new Stmt(this.db, sql); }
  async batch(stmts) {
    this.db.exec("BEGIN");
    try {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}

const escHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&#39;");

/** Hamkor kanallar holati: {username: {title, posts: [{id, text}]}} */
export class FakeTme {
  constructor() { this.channels = {}; this.requests = []; this.closed = new Set(); }
  add(username, title) { this.channels[username] = { title, posts: [] }; return this; }
  post(username, id, text) { this.channels[username].posts.push({ id, text }); }
  edit(username, id, text) { this.channels[username].posts.find((p) => p.id === id).text = text; }
  remove(username, id) { const c = this.channels[username]; c.posts = c.posts.filter((p) => p.id !== id); }
  page(username, url) {
    const c = this.channels[username];
    const after = Number(url.searchParams.get("after") || 0);
    const before = Number(url.searchParams.get("before") || 0);
    let posts = [...c.posts].sort((a, b) => a.id - b.id);
    if (after) posts = posts.filter((p) => p.id > after).slice(0, 20);
    else if (before) posts = posts.filter((p) => p.id < before).slice(-20);
    else posts = posts.slice(-20);
    const items = posts.map((p) => `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message js-widget_message" data-post="${username}/${p.id}">`
      + `<div class="tgme_widget_message_text js-message_text" dir="auto">${escHtml(p.text).replace(/\n/g, "<br/>")}</div>`
      + `<span class="tgme_widget_message_views">1.5K</span><time datetime="${new Date().toISOString()}" class="time"></time></div></div>`).join("\n");
    return `<html><head><meta property="og:title" content="${escHtml(c.title)}"></head><body><div class="tgme_channel_info"></div>${items}</body></html>`;
  }
  handle(url) {
    this.requests.push(url.href);
    const username = url.pathname.split("/")[2];
    if (!this.channels[username] || this.closed.has(username)) return new Response("", { status: 302, headers: { location: "https://t.me/" + username } });
    return new Response(this.page(username, url), { status: 200 });
  }
}

/** Telegram Bot API soxtasi: chaqiriqlarni yozib boradi. */
export class FakeTelegram {
  constructor() { this.calls = []; this.nextId = 100; this.members = 1234; this.failNext = null; }
  byMethod(m) { return this.calls.filter((c) => c.method === m); }
  last(m) { const a = this.byMethod(m); return a[a.length - 1]; }
  clear() { this.calls = []; }
  handle(method, body, token = "") {
    this.calls.push({ method, token, ...body });
    if (this.failNext && this.failNext.method === method) {
      const f = this.failNext; this.failNext = null;
      return { ok: false, error_code: f.code, description: f.description, parameters: f.retry_after ? { retry_after: f.retry_after } : undefined };
    }
    switch (method) {
      case "getMe": return { ok: true, result: { id: 1, username: "bizdaish_test_bot" } };
      case "getWebhookInfo": return { ok: true, result: { url: "", pending_update_count: 0 } };
      case "sendMessage": case "sendPhoto": case "copyMessage":
        return { ok: true, result: { message_id: this.nextId++, chat: { id: body.chat_id } } };
      case "getChatMemberCount": return { ok: true, result: this.members };
      case "getChat": {
        const c = (this.chats || {})[String(body.chat_id).toLowerCase()];
        return c ? { ok: true, result: c } : { ok: false, error_code: 400, description: "Bad Request: chat not found" };
      }
      case "getChatMember": {
        if (this.memberOf && body.user_id !== 1) return { ok: true, result: { status: this.memberOf[body.chat_id]?.has(body.user_id) ? "member" : "left" } };
        const c = Object.values(this.chats || {}).find((x) => x.id === body.chat_id);
        return { ok: true, result: { status: c?.botStatus || "left", can_post_messages: true, can_edit_messages: true } };
      }
      case "getFile": return { ok: true, result: { file_path: "photos/x.jpg" } };
      default: return { ok: true, result: true };
    }
  }
}

/** Workers AI soxtasi: matnga qarab javob beradi. */
export class FakeAI {
  constructor() { this.calls = 0; this.quota = false; }
  async run(model, input) {
    this.calls++;
    if (this.quota) throw new Error("4006: you have used up your daily free allocation of 10,000 neurons");
    const text = input.messages[1].content;
    if (text.includes("<ad>")) {
      const bad = /pivo|aroq/i.test(text);
      return { choices: [{ message: { content: JSON.stringify({ halal_ok: !bad, reason: bad ? "spirtli ichimlik reklamasi" : "" }) }, finish_reason: "stop" }] };
    }
    const batch = [...text.matchAll(/<post id="(\d+)"[^>]*>\n([\s\S]*?)\n<\/post>/g)];
    if (batch.length) {
      this.batches = (this.batches || 0) + 1;
      let results = batch.map(([, id, body]) => ({ id: Number(id), ...this.answer(body) }));
      if (this.dropFromBatch) results = results.filter((r) => r.id !== this.dropFromBatch);
      return { choices: [{ message: { content: JSON.stringify({ results }) }, finish_reason: "stop" }] };
    }
    const data = this.answer(text.split("<post>\n")[1] || "");
    return { choices: [{ message: { content: JSON.stringify(data) }, finish_reason: "stop" }] };
  }

  answer(text) {
    const haram = /aroq|kazino/i.test(text);
    const phone = (/(\+?998[\d\s-]{9,15})/.exec(text) || [""])[0].trim();
    const ru = /[а-я]{4}/i.test(text) && !/[ўқғҳ]/i.test(text);
    const title = (/^([^\n.]+)/.exec(text) || ["", "Ishchi"])[1].slice(0, 40);
    return {
      is_vacancy: !/reklama emas|tabrik/i.test(text), halal_ok: !haram, scam_suspected: false,
      reject_reason: haram ? "spirtli ichimlik" : "", language: ru ? "ru" : "uz", title,
      employer: "Baraka", location: "Namangan", salary_text: "5 000 000 so'm", salary_min: 5000000, salary_max: 5000000,
      salary_currency: "UZS", salary_period: "month", schedule: "09:00-18:00", requirements: ["Tajriba"], benefits: ["Bepul tushlik"],
      phones: phone ? [phone] : [], usernames: [], links: [], profession: "Sotuvchi", region_guess: null,
    };
  }
}

export function makeEnv() {
  const tme = new FakeTme();
  const tg = new FakeTelegram();
  const ai = new FakeAI();
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.hostname === "t.me") return tme.handle(url);
    if (url.hostname === "api.telegram.org") {
      if (url.pathname.startsWith("/file/")) return new Response(new Uint8Array([255, 216, 255, 224, 1, 2, 3]));
      const method = url.pathname.split("/").pop();
      return Response.json(tg.handle(method, init.body ? JSON.parse(init.body) : {}, url.pathname.split("/")[1].slice(3)));
    }
    if (url.hostname === "cbu.uz") return Response.json([{ Rate: "12850.50" }]);
    return new Response("not found", { status: 404 });
  };
  const env = { DB: new FakeD1(), AI: ai, BOT_TOKEN: "123:TEST", PUBLIC_URL: "https://bizdaish.example.workers.dev" };
  return { env, tme, tg, ai, fetchImpl };
}

let upd = 1;
export const msg = (from, text, extra = {}) => ({ update_id: upd++, message: { message_id: upd, from: { id: from }, chat: { id: from, type: "private" }, date: 0, text, ...extra } });
export const cbq = (from, data) => ({ update_id: upd++, callback_query: { id: "cb" + upd, from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: "private" }, text: "menyu" } } });
