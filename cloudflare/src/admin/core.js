// Admin panel asosi: tugma va buyruq marshrutlari, xabarni yangilash, matn kiritish (FSM).
import { now } from "../db.js";
import { esc } from "../formatter.js";
import { REGIONS, SOURCE_GROUPS } from "../regions.js";
import { TgError, kb } from "../tg.js";

export { kb, esc };

const CALLBACKS = [];   // [kalit, handler, prefiks?]
const INPUTS = {};
const COMMANDS = {};

/** "rg" — aniq moslik; "rg:" — prefiks (argumentlar ":" bilan ajratiladi). */
export function on(key, fn) { CALLBACKS.push([key, fn]); }
export function onInput(action, fn) { INPUTS[action] = fn; }
export function onCommand(name, fn) { COMMANDS[name] = fn; }

export function findCallback(data) {
  for (const [key, fn] of CALLBACKS) {
    if (key.endsWith(":") ? data.startsWith(key) : data === key) {
      return [fn, key.endsWith(":") ? data.slice(key.length).split(":") : []];
    }
  }
  return [null, []];
}
export const inputHandler = (action) => INPUTS[action];
export const commandHandler = (name) => COMMANDS[name];

export const back = (to = "m") => [["⬅️ Orqaga", to]];
export const confirm = (yes, no) => kb([[["✅ Ha", yes], ["❌ Yo'q", no]]]);

export function mainMenu() {
  return kb([
    [["📍 Viloyatlar (manbalar)", "rg"], ["🔀 Yo'naltirish", "rt"]],
    [["📢 Mening kanallarim", "ch"], ["🧹 Filtrlar", "fl"]],
    [["🕌 Halollik filtri", "hl"], ["🚫 Rad etilganlar", "rj"]],
    [["📋 Navbat", "q"], ["💰 Reklama", "ad"]],
    [["📊 Statistika", "st"], ["⚙️ Sozlamalar", "se"]],
    [["🤖 AI xizmatlari", "ai"], ["🧭 Sozlash ro'yxati", "setup"]],
    [["👤 Ish izlovchilar boti", "sk"], ["🩺 Holat", "status"]],
    [["🎯 Potensial mijozlar", "ld"]],
  ]);
}

export function regionsGrid(prefix, counts = null, includeButun = true) {
  const rows = [];
  let row = [];
  for (const r of includeButun ? SOURCE_GROUPS : REGIONS) {
    row.push([r.name + (counts && counts[r.slug] ? ` (${counts[r.slug]})` : ""), `${prefix}:${r.slug}`]);
    if (row.length === 2) { rows.push(row); row = []; }
  }
  if (row.length) rows.push(row);
  return rows;
}

export function parseIntIn(text, lo, hi) {
  const t = String(text || "").trim();
  if (!/^-?\d+$/.test(t)) throw new UserError(`${lo} dan ${hi} gacha son kiriting`);
  const v = Number(t);
  if (v < lo || v > hi) throw new UserError(`${lo} dan ${hi} gacha son kiriting`);
  return v;
}

/** Foydalanuvchiga ko'rsatiladigan xato (texnik emas). */
export class UserError extends Error {}

export const fmtNum = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** Telegram entities -> HTML (imzo va tabrik matnlari uchun). */
export function toHtml(text, entities) {
  if (!text) return "";
  if (!entities || !entities.length) return escRaw(text);
  const tags = {
    bold: ["<b>", "</b>"], italic: ["<i>", "</i>"], underline: ["<u>", "</u>"], strikethrough: ["<s>", "</s>"],
    spoiler: ["<tg-spoiler>", "</tg-spoiler>"], code: ["<code>", "</code>"], blockquote: ["<blockquote>", "</blockquote>"],
    expandable_blockquote: ["<blockquote expandable>", "</blockquote>"],
  };
  const opens = new Map(), closes = new Map();
  const add = (m, i, s, front) => { if (!m.has(i)) m.set(i, []); front ? m.get(i).unshift(s) : m.get(i).push(s); };
  for (const e of entities) {
    let pair = tags[e.type];
    if (e.type === "pre") pair = e.language ? [`<pre><code class="language-${escRaw(e.language)}">`, "</code></pre>"] : ["<pre>", "</pre>"];
    if (e.type === "text_link") pair = [`<a href="${escRaw(e.url).replace(/"/g, "&quot;")}">`, "</a>"];
    if (e.type === "custom_emoji") pair = [`<tg-emoji emoji-id="${e.custom_emoji_id}">`, "</tg-emoji>"];
    if (!pair) continue;
    add(opens, e.offset, pair[0], false);
    add(closes, e.offset + e.length, pair[1], true);
  }
  let out = "";
  for (let i = 0; i <= text.length; i++) {
    if (closes.has(i)) out += closes.get(i).join("");
    if (opens.has(i)) out += opens.get(i).join("");
    if (i < text.length) out += escRaw(text[i]);
  }
  return out;
}
function escRaw(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

/** Bitta yangilanish konteksti. */
export class Ctx {
  constructor(app, update) {
    this.app = app;
    this.db = app.db;
    this.bot = app.bot;
    this.update = update;
    this.cb = update.callback_query || null;
    this.msg = this.cb ? this.cb.message : update.message;
    this.from = this.cb ? this.cb.from : update.message?.from;
    this.userId = this.from?.id;
    this.chatId = this.msg?.chat?.id ?? this.userId;
    this.answered = false;
  }

  /** Callback bo'lsa — xabarni tahrirlaydi, aks holda yangi xabar yuboradi. */
  async show(text, markup = undefined) {
    if (this.cb && this.msg?.text !== undefined) {
      try {
        await this.bot.call("editMessageText", {
          chat_id: this.chatId, message_id: this.msg.message_id, text, parse_mode: "HTML",
          reply_markup: markup, link_preview_options: { is_disabled: true },
        });
        await this.answer();
        return;
      } catch (e) {
        if (e instanceof TgError && e.notModified) { await this.answer(); return; }
      }
    }
    await this.reply(text, markup);
    await this.answer();
  }

  reply(text, markup = undefined, extra = {}) {
    return this.bot.send(this.chatId, text, { reply_markup: markup, ...extra });
  }

  async answer(text = undefined, alert = false) {
    if (!this.cb || this.answered) return;
    this.answered = true;
    try { await this.bot.call("answerCallbackQuery", { callback_query_id: this.cb.id, text, show_alert: alert || undefined }); } catch { /* eskirgan */ }
  }

  // ------------------------------------------------------------- FSM
  async state() {
    const r = await this.db.one("SELECT data FROM fsm WHERE user_id=?", this.userId);
    return r ? JSON.parse(r.data) : null;
  }
  async setState(data) {
    await this.db.run("INSERT INTO fsm(user_id, data, updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at",
      this.userId, JSON.stringify(data), now());
  }
  async updateState(patch) { await this.setState({ ...((await this.state()) || {}), ...patch }); }
  async clearState() { await this.db.run("DELETE FROM fsm WHERE user_id=?", this.userId); }

  async ask(action, prompt, data = {}) {
    await this.setState({ action, ...data });
    await this.reply(prompt + "\n\n<i>Bekor qilish: /cancel</i>");
    await this.answer();
  }

  /** Maxfiy ma'lumotli xabarni o'chiradi (kalit, parol). */
  async deleteIncoming() {
    if (!this.update.message) return;
    try { await this.bot.call("deleteMessage", { chat_id: this.chatId, message_id: this.update.message.message_id }); } catch { /* */ }
  }
}
