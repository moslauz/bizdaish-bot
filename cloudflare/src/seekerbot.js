// Ish izlovchilar boti. Chatda doim bitta «jonli kartochka» turadi: barcha tugmalar xabar ostida (inline), bosilganda shu kartochka
// o'zgaradi. Savol-javobsiz boshlash: viloyat kanal havolasidan, joylashuvdan yoki bir bosishda; obuna e'lonlardan oldin
// (kanalga qo'shilganini asosiy bot o'zi sezadi va lenta o'zi ochiladi); kasb 👍/👎 dan o'zi o'rganiladi.
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { regionByLocation } from "./geo.js";
import { REGIONS, rname } from "./regions.js";
import {
  buildList, checkSubs, fmtSum, getSeeker, learn, logQuery, NOT_HIDDEN, parseQuery, profKey, pushList, saveSeeker, seekerDislikes,
  seekerPoint, seekerRegions, seekerWords, vacancyCard,
} from "./seekers.js";
import { PLACE_BY_KEY, placeByLocation, placesIn } from "./geo.js";
import { Bot, kb, TgError } from "./tg.js";
import { EMPLOYER_INPUTS, employerCallback, employerCard } from "./employer.js";
import { markPhones, phonesOf } from "./phonerep.js";
import { AD_INPUTS, adCallback, adsOn } from "./adorder.js";
import { LIMIT_TEXT_USER, isLimitErr } from "./usage.js";
import { TALENT_INPUTS, applyExtraRow, talentCallback } from "./talent.js";
import {
  applyText, contactsOf, ivTypeFor, ivTypeText, IV_TYPES, logApply, OUTCOMES, resumeText, salaryByProfession, salaryOverview, similarPosts,
  simLabel, USEFUL,
} from "./seekextra.js";

const BUTUN = { slug: "butun", name: "🌐 Butun O'zbekiston" };
const REGION_CHOICES = [...REGIONS, BUTUN];
const SALARIES = [0, 2e6, 3e6, 4e6, 5e6, 7e6, 10e6];
const EXPERIENCE = ["Tajribasiz", "1 yilgacha", "1–3 yil", "3 yildan ko'p"];
const LIST_TTL = 30 * 60;
const LEGACY = { "🔎 Qidirish": "s", "⚙️ Sozlamalar": "st", "📄 Rezyume": "rz0", "ℹ️ Yordam": "hp" };

const HELP = [
  "ℹ️ <b>Bot qanday ishlaydi</b>", "",
  "• Vakansiyalar bitta kartochkada: ⬅️ ➡️ bilan varaqlang.",
  "• <b>👍 Mos</b> bossangiz — shu kasb bo'yicha yangi e'lonlar chiqishi bilan sizga yozaman. <b>👎 Mos emas</b> — bunday e'lonlarni ko'rsatmayman.",
  "• Istalgan so'zni yozing (masalan <code>sotuvchi</code> yoki <code>haydovchi Toshkent</code>) — oxirgi 7 kundagi barcha e'lonlardan qidiraman.",
  "• Kanalimizda chiqqan e'lonlar kanalga olib boradi, qolganlari shu yerning o'zida ochiladi.",
  "• <b>📨 Murojaat qilish</b> — ish beruvchiga tayyor xabar (rezyumengiz bilan) yoki telefon raqami.",
  "• <b>☰ Menyu</b>da: 💰 maoshlar, 📚 suhbatga tayyorlanish va foydali maslahatlar.",
  "• Xabarlar o'zi sozlanadi: kuniga bir nechta eng mosi darhol, qolgani kechqurun bitta ro'yxatda. Botga kirmay qo'ysangiz — kamroq yozaman.", "",
  "⚠️ Ish uchun oldindan pul so'rashsa — bu firibgarlik. Shubhali e'lon ostidagi «⚠️» tugmasini bosing.",
].join("\n");

const regionLabel = (s) => (seekerRegions(s).length ? seekerRegions(s).map(rname).join(", ") : "tanlanmagan");

class SCtx {
  constructor(app, sb, update, userId = null) {
    this.app = app; this.db = app.db; this.bot = sb; this.update = update || {};
    this.cb = this.update.callback_query || null;
    this.msg = this.cb ? this.cb.message : this.update.message;
    this.from = this.cb ? this.cb.from : this.update.message?.from;
    this.userId = userId ?? this.from?.id;
    this.preferEdit = false;
  }
  get fromCard() { return !!(this.cb && this.msg && this.s?.ui_msg === this.msg.message_id); }
  async del(id) {
    if (!id) return;
    try { await this.bot.call("deleteMessage", { chat_id: this.userId, message_id: id }); } catch { /* eski yoki o'chirilgan */ }
  }
  async edit(id, text, markup) {
    try {
      await this.bot.call("editMessageText", { chat_id: this.userId, message_id: id, text, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true } });
      return true;
    } catch (e) { return e instanceof TgError && e.notModified; }
  }
  /**
   * Jonli kartochkani ko'rsatadi: kartochkadagi tugma bosilsa — o'sha xabar o'zgaradi; boshqa xabardagi tugma yoki yozilgan matn bo'lsa —
   * yangi kartochka pastda chiqadi va eskisi o'chiriladi (chatda doim bitta kartochka).
   */
  async card(text, markup) {
    const s = this.s;
    const target = this.fromCard ? this.msg.message_id : this.preferEdit ? s?.ui_msg : null;
    if (target && (await this.edit(target, text, markup))) return;
    const m = await this.bot.send(this.userId, text, { reply_markup: markup });
    if (s?.ui_msg && s.ui_msg !== m.message_id) await this.del(s.ui_msg);
    if (s) s.ui_msg = m.message_id;
    await saveSeeker(this.db, this.userId, { ui_msg: m.message_id });
  }
  reply(text, markup) { return this.bot.send(this.userId, text, { reply_markup: markup }); }
  /** Pastdagi oddiy klaviaturani olib tashlaydi (yordamchi xabar darhol o'chiriladi). */
  async removeKb() {
    try {
      const m = await this.bot.send(this.userId, "⏳", { reply_markup: { remove_keyboard: true } });
      await this.del(m.message_id);
    } catch { /* */ }
  }
  async answer(text, alert = false) {
    if (!this.cb || this.answered) return;
    this.answered = true;
    try { await this.bot.call("answerCallbackQuery", { callback_query_id: this.cb.id, text, show_alert: alert || undefined }); } catch { /* */ }
  }
  async state() { const r = await this.db.one("SELECT data FROM seek_fsm WHERE user_id=?", this.userId); return r ? JSON.parse(r.data) : {}; }
  async setState(patch, replace = false) {
    const d = replace ? patch : { ...(await this.state()), ...patch };
    for (const k of Object.keys(d)) if (d[k] == null) delete d[k];
    if (!Object.keys(d).length) return this.db.run("DELETE FROM seek_fsm WHERE user_id=?", this.userId);
    return this.db.run("INSERT INTO seek_fsm(user_id, data, at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, at=excluded.at", this.userId, JSON.stringify(d), now());
  }
}

export function seekerBot(app) {
  const token = app.db.get("seeker_token");
  return token ? new Bot(token, app.fetch) : null;
}

export async function handleSeekerUpdate(app, update) {
  const sb = seekerBot(app);
  if (!sb) return;
  if (update.inline_query) {
    if (app.db.get("seeker_enabled") === false) return;
    const { onInline } = await import("./inline.js");
    return onInline(app, sb, update.inline_query);
  }
  if (update.my_chat_member) {
    const st = update.my_chat_member.new_chat_member?.status;
    const uid = update.my_chat_member.chat?.id;
    if (uid && st === "kicked") await saveSeeker(app.db, uid, { blocked: 1, active: 0 });
    if (uid && st === "member") await saveSeeker(app.db, uid, { blocked: 0 });
    return;
  }
  const ctx = new SCtx(app, sb, update);
  if (!ctx.userId || !ctx.msg || ctx.msg.chat?.type !== "private") return;
  if (app.db.get("seeker_enabled") === false) return ctx.reply("Bot vaqtincha ishlamayapti. Birozdan keyin urinib ko'ring.");
  try {
    let s = await getSeeker(app.db, ctx.userId);
    if (!s) {
      // do'sti taklif qilgan bo'lsa (/start ref<id>) — yangi foydalanuvchiga taklif qilgan kishi yoziladi
      const ref = Number(/^\/start\s+ref(\d+)$/.exec(update.message?.text || "")?.[1]) || null;
      const refBy = ref && ref !== ctx.userId && (await getSeeker(app.db, ref)) ? ref : null;
      await app.db.run("INSERT OR IGNORE INTO seekers(user_id, first_name, username, mode, v2, joined_at, last_seen, ref_by) VALUES(?,?,?,'auto',1,?,?,?)",
        ctx.userId, (ctx.from.first_name || "").slice(0, 64), ctx.from.username || null, now(), now(), refBy);
      s = await getSeeker(app.db, ctx.userId);
    } else {
      await saveSeeker(app.db, ctx.userId, { last_seen: now(), blocked: 0, ...(s.v2 ? {} : { v2: 1 }) });
      // eski versiyadagi pastki klaviatura bir marta olib tashlanadi
      if (!s.v2) await ctx.removeKb();
      s.blocked = 0; s.v2 = 1;
    }
    ctx.s = s;
    if (ctx.cb) { await onCallback(ctx, s, ctx.cb.data || ""); await ctx.answer(); return; }
    return await onMessage(ctx, s, update.message);
  } catch (e) {
    console.error("seeker", e);
    if (isLimitErr(e)) {
      // baza vaqtincha yozmayapti — foydalanuvchiga tushunarli javob (kartochka o'zgarmaydi)
      if (ctx.cb) { try { await ctx.bot.call("answerCallbackQuery", { callback_query_id: ctx.cb.id, text: LIMIT_TEXT_USER, show_alert: true }); } catch { /* */ } return; }
      try { await ctx.reply(LIMIT_TEXT_USER); } catch { /* */ }
      return;
    }
    await ctx.answer();
    try { await ctx.reply("⚠️ Xatolik yuz berdi, /start bosib qaytadan urinib ko'ring."); } catch { /* */ }
  }
}

/** Asosiy bot kanal a'zoligi o'zgarishini oladi: obuna bo'lgan foydalanuvchiga lenta o'zi ochiladi. */
export async function onChannelMember(app, cm) {
  const user = cm.new_chat_member?.user;
  if (!user || user.is_bot) return;
  const st = cm.new_chat_member.status;
  const joined = ["member", "administrator", "creator"].includes(st) || (st === "restricted" && cm.new_chat_member.is_member);
  const s = await getSeeker(app.db, user.id);
  if (!s) return;
  if (!joined) {
    if (s.sub_ok_at) await saveSeeker(app.db, user.id, { sub_ok_at: null });
    return;
  }
  const sb = seekerBot(app);
  if (!sb || app.db.get("seeker_enabled") === false) return;
  const ctx = new SCtx(app, sb, null, user.id);
  ctx.s = s;
  ctx.preferEdit = true;
  const fsm = await ctx.state();
  if (!fsm.gate) return;
  const r = await checkSubs(app, s, true);
  if (!r.ok) return;
  await ctx.setState({ gate: null, pending: null });
  return afterGate(ctx, s, fsm.pending, "✅ <b>Rahmat, obuna tasdiqlandi!</b>");
}

// ------------------------------------------------------------------ xabarlar
async function onMessage(ctx, s, msg) {
  if (msg.location) return onLocation(ctx, s, msg.location);
  const text = (msg.text || "").trim();
  const cmd = /^\/(\w+)(?:@\w+)?(?:\s+(.*))?$/.exec(text);
  if (cmd) {
    const [, name, arg] = cmd;
    if (name === "start") return start(ctx, s, (arg || "").trim());
    await ctx.del(msg.message_id);
    if (name === "stop") {
      await saveSeeker(ctx.db, ctx.userId, { active: 0 });
      return ctx.card("🔕 Xabarlar to'xtatildi. Vakansiyalarni baribir shu yerda ko'rishingiz mumkin.", kb([[["▶️ Xabarlarni yoqish", "nt"]], [["📋 Vakansiyalar", "fd"]]]));
    }
    if (name === "help" || name === "yordam") return helpCard(ctx);
    if (name === "sozlamalar") return settingsCard(ctx, s);
    if (name === "rezyume") return resumeCard(ctx, s);
    if (name === "qidirish") return searchPrompt(ctx, s);
    return start(ctx, s, "");
  }
  const st = await ctx.state();
  if (st.action && INPUTS[st.action]) {
    await ctx.del(msg.message_id);
    ctx.preferEdit = true;
    return INPUTS[st.action](ctx, s, msg, st);
  }
  if (LEGACY[text]) { await ctx.del(msg.message_id); return onCallback(ctx, s, LEGACY[text]); }
  if (!seekerRegions(s).length) return askRegion(ctx, s);
  if (!text) return;
  await ctx.del(msg.message_id);
  return doSearch(ctx, s, text);
}

// ------------------------------------------------------------------ boshlash: viloyat → obuna → lenta
async function start(ctx, s, arg) {
  const st = await ctx.state();
  await ctx.setState({ list: st.list }, true);
  // kanaldagi «E'lon berish» tugmasi: ish beruvchilar bo'limi to'g'ridan-to'g'ri
  if (arg === "e" && ctx.db.get("employer_enabled") !== false) {
    if (!s.src) await saveSeeker(ctx.db, ctx.userId, { src: "e" });
    return employerCard(ctx);
  }
  let pending = null;
  const patch = {};
  const v = /^v(\d+)$/.exec(arg);
  if (v) {
    pending = Number(v[1]);
    const p = await ctx.db.one("SELECT region FROM posts WHERE id=?", pending);
    if (!seekerRegions(s).length && p?.region && p.region !== "butun") patch.regions = p.region;
  }
  const r = /^r_(\w+)$/.exec(arg);
  if (r && REGION_CHOICES.some((x) => x.slug === r[1]) && !seekerRegions(s).length) patch.regions = r[1];
  if (!s.src && arg) patch.src = arg.slice(0, 20);
  if (!s.active) patch.active = 1;
  if (Object.keys(patch).length) { await saveSeeker(ctx.db, ctx.userId, patch); Object.assign(s, patch); }
  if (!seekerRegions(s).length) return askRegion(ctx, s, pending);
  return gate(ctx, s, pending);
}

function regionGrid(sel, prefix) {
  const rows = [];
  for (let i = 0; i < REGION_CHOICES.length; i += 2) {
    rows.push(REGION_CHOICES.slice(i, i + 2).map((r) => [(sel.includes(r.slug) ? "✅ " : "") + r.name, `${prefix}${r.slug}`]));
  }
  return rows;
}

async function askRegion(ctx, s, pending = null) {
  // joylashuv tugmasi faqat pastki klaviaturada bo'lishi mumkin (Telegram cheklovi) — u viloyat tanlangach o'zi yo'qoladi
  const hint = await ctx.reply("📍 Joylashuvingizni yuborsangiz, viloyatni o'zim aniqlayman 👇", {
    keyboard: [[{ text: "📍 Joylashuvimni yuborish", request_location: true }]], resize_keyboard: true, one_time_keyboard: true,
    input_field_placeholder: "yoki yuqoridan viloyatni tanlang",
  });
  await ctx.setState({ pending, kbmsg: hint.message_id });
  ctx.preferEdit = false;
  return ctx.card(["👋 <b>Assalomu alaykum!</b> Men <b>Bizda ish</b> botiman — O'zbekiston bo'yicha eng yangi vakansiyalarni topib beraman.", "",
    "📍 <b>Qaysi viloyatda ish qidiryapsiz?</b> Bir bosish kifoya."].join("\n"), kb(regionGrid([], "r1:")));
}

async function clearKb(ctx) {
  const st = await ctx.state();
  if (!st.kbmsg) return;
  await ctx.del(st.kbmsg);
  await ctx.removeKb();
  await ctx.setState({ kbmsg: null });
}

async function onLocation(ctx, s, loc) {
  await ctx.del(ctx.msg.message_id);
  const slug = regionByLocation(loc.latitude, loc.longitude);
  await clearKb(ctx);
  if (!slug) {
    return ctx.card("📍 Joylashuvingiz O'zbekistondan tashqarida ko'rinyapti. Viloyatni tanlang:", kb(regionGrid([], "r1:")));
  }
  // aniq joy ham saqlanadi — yaqin ishlar oldinga chiqadi
  const pl = placeByLocation(loc.latitude, loc.longitude);
  const st0 = await ctx.state();
  if (st0.nearOnly) {
    await saveSeeker(ctx.db, ctx.userId, { lat: loc.latitude, lon: loc.longitude, near: pl?.key || null });
    Object.assign(s, { lat: loc.latitude, lon: loc.longitude, near: pl?.key || null });
    await ctx.setState({ nearOnly: null });
    ctx.preferEdit = true;
    return settingsCard(ctx, s, `📍 Joylashuv saqlandi${pl ? ` (${esc(pl.name)} yaqini)` : ""} — yaqin ishlar oldinda chiqadi.`);
  }
  await saveSeeker(ctx.db, ctx.userId, { regions: slug, sub_ok_at: null, lat: loc.latitude, lon: loc.longitude, near: pl?.key || null });
  Object.assign(s, { regions: slug, lat: loc.latitude, lon: loc.longitude, near: pl?.key || null });
  const st = await ctx.state();
  ctx.preferEdit = true;
  return gate(ctx, s, st.pending, `📍 Viloyatingiz: <b>${esc(rname(slug))}</b> (o'zgartirish — ⚙️ Sozlamalarda)`);
}

/** Majburiy obuna — e'lonlardan oldin. Obuna bo'lishi bilan (asosiy bot sezadi) lenta o'zi ochiladi. */
async function gate(ctx, s, pending = null, note = "") {
  const r = await checkSubs(ctx.app, s, true);
  if (!r.ok) {
    await ctx.setState({ gate: 1, pending });
    const names = r.missing.map((c) => `«${esc(c.title || "@" + c.username)}»`).join(", ");
    const rows = r.missing.map((c) => [[`📢 ${c.title || "@" + c.username} — obuna bo'lish`, c.username ? `https://t.me/${c.username}` : "https://t.me"]]);
    rows.push([["✅ Obuna bo'ldim", "chk"]], [["📍 Boshqa viloyat", "rch"]]);
    return ctx.card([note, note ? "" : null, "📢 <b>Bir qadam qoldi!</b>",
      `Vakansiyalarni ko'rish uchun ${names} kanalimizga obuna bo'ling — u yerda har kuni yangi ish e'lonlari chiqadi.`, "",
      "Obuna bo'lishingiz bilan vakansiyalar shu yerda <b>o'zi ochiladi</b>."].filter((x) => x != null).join("\n"), kb(rows));
  }
  await ctx.setState({ gate: null, pending: null });
  return afterGate(ctx, s, pending, note);
}

async function afterGate(ctx, s, pending, note) {
  await creditRef(ctx, s);
  if (pending) return openVacancy(ctx, s, pending, note);
  return openFeed(ctx, s, { note });
}

// ------------------------------------------------------------------ lenta, qidiruv, kartochka
async function makeList(ctx, s, spec) {
  const regs = spec.all ? [] : seekerRegions(s).filter((r) => r !== "butun");
  if (spec.kind === "q") {
    const q = parseQuery(spec.q);
    return buildList(ctx.db, { regions: q.regions.length ? q.regions : regs, words: q.words, near: seekerPoint(s) });
  }
  if (spec.kind === "one" || spec.kind === "sim") return spec.ids;
  return buildList(ctx.db, { regions: regs, likes: seekerWords(s), dislikes: seekerDislikes(s), near: seekerPoint(s) });
}

function listLabel(s, L) {
  if (L.kind === "q") {
    const q = parseQuery(L.q);
    const where = q.regions.length ? q.regions.map(rname).join(", ") : L.all ? "Butun O'zbekiston" : regionLabel(s);
    return `🔎 ${L.q.slice(0, 40)} · ${where}`;
  }
  if (L.kind === "one") return "";
  if (L.kind === "sim") return "🔁 o'xshash vakansiyalar";
  return L.all ? "Butun O'zbekiston" : regionLabel(s);
}

async function openFeed(ctx, s, { note = "", all = false } = {}) {
  const L = { kind: "feed", all, i: 0, at: now() };
  L.ids = await makeList(ctx, s, L);
  if (!L.ids.length) {
    await ctx.setState({ list: null });
    return ctx.card([note, note ? "" : null, `📭 ${all ? "Oxirgi 7 kunda" : esc(regionLabel(s)) + " bo'yicha oxirgi 7 kunda"} hozircha vakansiya yo'q.`,
      "Yangilari chiqishi bilan xabar beraman."].filter((x) => x != null).join("\n"),
    kb([all ? [] : [["🌐 Butun O'zbekiston bo'yicha", "fa"]], [["🔎 Qidirish", "s"], ["⚙️ Sozlamalar", "st"]]]));
  }
  await ctx.setState({ list: L });
  return showAt(ctx, s, 0, note);
}

async function openVacancy(ctx, s, postId, note = "") {
  const st = await ctx.state();
  const L = st.list;
  const i = L?.ids?.findIndex((x) => x[0] === postId) ?? -1;
  if (i >= 0) return showAt(ctx, s, i, note);
  const p = await ctx.db.one(`SELECT p.id, p.profession, json_extract(p.data_json, '$.title') AS title FROM posts p WHERE p.id=? AND p.data_json IS NOT NULL
    AND p.status IN ('queued','published','unrouted','expired','closed')`, postId);
  if (!p) return openFeed(ctx, s, { note: [note, "Bu vakansiya topilmadi yoki o'chirilgan. Mana boshqalari:"].filter(Boolean).join("\n\n") });
  await ctx.setState({ list: { kind: "one", ids: [[p.id, profKey(p.profession, p.title)]], i: 0, at: now() } });
  return showAt(ctx, s, 0, note);
}

async function showAt(ctx, s, i, note = "") {
  const st = await ctx.state();
  let L = st.list;
  if (!L?.ids) return openFeed(ctx, s, { note });
  if (now() - (L.at || 0) > LIST_TTL && L.kind !== "one") {
    const cur = L.ids[i]?.[0];
    L = { ...L, ids: await makeList(ctx, s, L), at: now() };
    const j = L.ids.findIndex((x) => x[0] === cur);
    i = j >= 0 ? j : 0;
  }
  for (let guard = 0; guard < 5 && L.ids.length; guard++) {
    i = Math.max(0, Math.min(i, L.ids.length - 1));
    const post = await ctx.db.one(`SELECT p.* FROM posts p WHERE p.id=? AND p.data_json IS NOT NULL AND ${NOT_HIDDEN}`, L.ids[i][0]);
    if (post) {
      const c = await vacancyCard(ctx.app, post, s, { mode: "list", pos: i, total: L.ids.length, label: listLabel(s, L) });
      await ctx.setState({ list: { ...L, i } });
      if (L.kind === "one") {
        const mk = c.markup.inline_keyboard.filter((row) => !row.some((b) => b.callback_data === "noop" || b.callback_data === "rf"));
        mk.push([{ text: "📋 Boshqa vakansiyalar", callback_data: "fd" }]);
        return ctx.card((note ? note + "\n\n" : "") + c.text.replace(/\n\n<i>1 \/ 1<\/i>$/, ""), { inline_keyboard: mk });
      }
      return ctx.card((note ? note + "\n\n" : "") + c.text, c.markup);
    }
    L.ids.splice(i, 1); // o'chirilgan yoki yashirilgan
  }
  return openFeed(ctx, s, { note });
}

async function doSearch(ctx, s, text, all = false) {
  const q = parseQuery(text);
  if (!q.words.length && !q.regions.length) {
    return ctx.card("🔎 Kasb yoki lavozim nomini yozing, masalan: <code>sotuvchi</code>, <code>haydovchi Toshkent</code>.", kb([[["📋 Vakansiyalar", "fd"]]]));
  }
  await saveSeeker(ctx.db, ctx.userId, { last_query: text.slice(0, 200) });
  s.last_query = text.slice(0, 200);
  await logQuery(ctx.db, q.words);
  const L = { kind: "q", q: text.slice(0, 100), all, i: 0, at: now() };
  L.ids = await makeList(ctx, s, L);
  if (!L.ids.length) {
    const rows = [];
    if (!all && !q.regions.length && seekerRegions(s).some((r) => r !== "butun")) rows.push([["🌐 Butun O'zbekiston bo'yicha", "qa"]]);
    rows.push([["🔎 Boshqa so'z", "s"], ["📋 Vakansiyalar", "fd"]]);
    return ctx.card(`🔎 «${esc(text)}» bo'yicha oxirgi 7 kunda vakansiya topilmadi.\nKasbning qisqaroq nomini yozib ko'ring (masalan, <code>sotuv</code>).`, kb(rows));
  }
  // qidirilgan kasb qiziqishlarga qo'shiladi — yangi e'lonlar ham shu bo'yicha keladi
  let note = `🔎 <b>«${esc(text)}»</b> — ${L.ids.length}${L.ids.length >= 100 ? "+" : ""} ta vakansiya`;
  const fresh = q.words.slice(0, 2).filter((w) => !seekerWords(s).includes(w));
  if (fresh.length) {
    let likes = seekerWords(s);
    for (const w of fresh) likes = pushList(likes, w, 8).split(",");
    await saveSeeker(ctx.db, ctx.userId, { keywords: likes.join(","), dislikes: seekerDislikes(s).filter((x) => !fresh.includes(x)).join(",") });
    s.keywords = likes.join(",");
    note += "\n🔔 Shu kasb bo'yicha yangi e'lonlar chiqishi bilan ham xabar beraman.";
  }
  await ctx.setState({ list: L });
  return showAt(ctx, s, 0, note);
}

async function topProfessions(db, s) {
  const regs = seekerRegions(s).filter((r) => r !== "butun");
  const rows = await db.all(`SELECT profession, COUNT(*) AS c FROM posts WHERE status IN ('queued','published','expired','unrouted') AND profession<>''
    AND created_at>=? ${regs.length ? `AND region IN (${regs.map(() => "?").join(",")})` : ""} GROUP BY lower(profession) ORDER BY c DESC LIMIT 10`,
  now() - 14 * 86400, ...regs);
  const out = rows.map((r) => r.profession.trim()).filter((p) => p.length >= 3 && p.length <= 24).slice(0, 8);
  return out.length >= 4 ? out : ["Sotuvchi", "Haydovchi", "Oshpaz", "Ofitsiant", "Kassir", "Operator", "Kuryer", "Menejer"];
}

async function searchPrompt(ctx, s) {
  const profs = await topProfessions(ctx.db, s);
  await ctx.setState({ profs });
  const rows = [];
  for (let i = 0; i < profs.length; i += 2) rows.push(profs.slice(i, i + 2).map((p, j) => [p, `qp:${i + j}`]));
  rows.push([["⬅️ Vakansiyalarga", "bk"]]);
  return ctx.card("🔎 <b>Nima qidiramiz?</b>\nKasb nomini shu chatga yozing, masalan: <code>sotuvchi</code> yoki <code>haydovchi Toshkent</code>.\n\nYoki ko'p qidiriladiganlardan tanlang:", kb(rows));
}

async function rate(ctx, s, postId, like) {
  const p = await ctx.db.one("SELECT id, profession, json_extract(data_json, '$.title') AS title FROM posts WHERE id=?", postId);
  if (!p) return ctx.answer();
  const key = profKey(p.profession, p.title);
  const name = String(p.profession || p.title || "").slice(0, 40);
  const first = like && !seekerWords(s).length;
  const ns = await learn(ctx.db, s, key, like);
  Object.assign(s, ns);
  await ctx.answer(like ? `👍 «${name}» — shunday yangi e'lonlar chiqishi bilan yuboraman` : "👎 Tushunarli, bunday e'lonlarni boshqa ko'rsatmayman");
  if (!ctx.fromCard) {
    // xabar (bildirishnoma) ostida: baholash tugmalari olib tashlanadi, xabar joyida qoladi
    const mk = (ctx.msg.reply_markup?.inline_keyboard || []).filter((row) => !row.some((b) => /^[lx]:/.test(b.callback_data || "")));
    try { await ctx.bot.call("editMessageReplyMarkup", { chat_id: ctx.userId, message_id: ctx.msg.message_id, reply_markup: { inline_keyboard: mk } }); } catch { /* */ }
    return;
  }
  const st = await ctx.state();
  const L = st.list;
  if (!L?.ids) return openFeed(ctx, s);
  let i = L.i ?? 0;
  if (!like && L.kind === "feed") {
    L.ids = L.ids.filter((x, j) => j <= i || x[1] !== key);
    L.ids.splice(i, 1);
  } else i++;
  if (!L.ids.length) return openFeed(ctx, s);
  await ctx.setState({ list: L });
  const note = first ? `🔔 Endi «${esc(name)}» bo'yicha yangi vakansiyalar chiqishi bilan sizga yozaman.` : "";
  return showAt(ctx, s, Math.min(i, L.ids.length - 1), note);
}

// ------------------------------------------------------------------ sozlamalar
const notifyLabel = (s) => (!s.active ? "o'chiq" : s.mode === "daily" ? "faqat kechqurun" : "avtomatik");

async function settingsCard(ctx, s, note = "") {
  const words = seekerWords(s);
  const digest = ctx.db.get("seeker_digest_time") || "19:00";
  const lines = [note, note ? "" : null, "⚙️ <b>Sozlamalar</b>", "",
    `📍 Viloyat: <b>${esc(regionLabel(s))}</b>`,
    `🏠 Yaqin joy: ${s.lat != null ? "📍 joylashuvim" + (PLACE_BY_KEY[s.near] ? ` (${esc(PLACE_BY_KEY[s.near].name)})` : "") : PLACE_BY_KEY[s.near] ? esc(PLACE_BY_KEY[s.near].name) : "tanlanmagan"} <i>(yaqin ishlar oldinda)</i>`,
    `💼 Qiziqishlar: ${words.length ? esc(words.join(", ")) : "hali yo'q"} <i>(👍 bossangiz o'zi qo'shiladi)</i>`,
    `💰 Eng kam maosh: ${s.min_salary ? fmtSum(s.min_salary) : "farqi yo'q"}`,
    `🔔 Xabarlar: <b>${notifyLabel(s)}</b>`,
    s.active && s.mode !== "daily" ? `<i>Kuniga ${ctx.db.get("seeker_instant_cap") || 3} tagacha eng mosi darhol, qolgani ${digest} da bitta ro'yxatda.</i>`
      : s.active ? `<i>Har kuni ${digest} da bitta ro'yxat.</i>` : null,
  ].filter((x) => x != null);
  const rows = [[["📍 Viloyat", "rg"], ["🏠 Yaqin joy", "nr"]], [["💰 Maosh", "ms"], [`🔔 ${notifyLabel(s)} ▸`, "nt"]]];
  if (words.length || seekerDislikes(s).length) rows.push([["🧹 Qiziqishlarni tozalash", "kc"]]);
  rows.push([["📄 Rezyume", "rz0"], ["ℹ️ Yordam", "hp"]], [["🗑 Ma'lumotlarimni o'chirish", "del"]], [["⬅️ Vakansiyalarga", "bk"]]);
  return ctx.card(lines.join("\n"), kb(rows));
}

function helpCard(ctx) {
  return ctx.card(HELP, kb([[["⬅️ Vakansiyalarga", "bk"], ["⚙️ Sozlamalar", "st"]]]));
}

// ------------------------------------------------------------------ tugmalar
async function onCallback(ctx, s, data) {
  const [key, ...args] = data.split(":");
  if (await employerCallback(ctx, s, key, args)) return;
  if (await adCallback(ctx, s, key, args)) return;
  if (await talentCallback(ctx, s, key, args)) return;
  switch (key) {
    case "noop": return ctx.answer();
    case "r1": {
      if (!REGION_CHOICES.some((r) => r.slug === args[0])) return ctx.answer();
      await saveSeeker(ctx.db, ctx.userId, { regions: args[0], sub_ok_at: null });
      s.regions = args[0];
      await clearKb(ctx);
      const st = await ctx.state();
      ctx.preferEdit = true;
      return gate(ctx, s, st.pending);
    }
    case "rch": return ctx.card("📍 <b>Qaysi viloyatda ish qidiryapsiz?</b>", kb(regionGrid(seekerRegions(s), "r1:")));
    case "chk": {
      const r = await checkSubs(ctx.app, s, true);
      if (!r.ok) return ctx.answer("Hali obuna bo'lmagansiz. Kanalni ochib «Qo'shilish» (Join) ni bosing.", true);
      await ctx.answer("✅ Rahmat!");
      const st = await ctx.state();
      await ctx.setState({ gate: null, pending: null });
      return afterGate(ctx, s, st.pending, "✅ <b>Rahmat, obuna tasdiqlandi!</b>");
    }
    case "fd": case "bk": {
      if (!seekerRegions(s).length) return askRegion(ctx, s);
      if (!(await checkSubs(ctx.app, s)).ok) return gate(ctx, s);
      const st = await ctx.state();
      if (key === "bk" && st.list?.ids?.length) return showAt(ctx, s, st.list.i || 0);
      return openFeed(ctx, s);
    }
    case "fa": return openFeed(ctx, s, { all: true });
    case "n": {
      if (!(await checkSubs(ctx.app, s)).ok) return gate(ctx, s);
      return showAt(ctx, s, Number(args[0]) || 0);
    }
    case "rf": {
      const st = await ctx.state();
      const L = st.list;
      await ctx.answer("🔄 Yangilandi");
      if (!L || L.kind === "feed") return openFeed(ctx, s, { all: !!L?.all });
      if (L.kind === "q") return doSearch(ctx, s, L.q, L.all);
      return showAt(ctx, s, 0);
    }
    case "l": case "x": return rate(ctx, s, Number(args[0]), key === "l");
    case "v": {
      if (!(await checkSubs(ctx.app, s)).ok) return gate(ctx, s, Number(args[0]));
      return openVacancy(ctx, s, Number(args[0]));
    }
    case "s": return searchPrompt(ctx, s);
    case "qp": {
      const st = await ctx.state();
      const p = (st.profs || [])[Number(args[0])];
      return p ? doSearch(ctx, s, p) : searchPrompt(ctx, s);
    }
    case "qa": return doSearch(ctx, s, s.last_query || "", true);
    case "sh": return complain(ctx, s, Number(args[0]));
    // ---- sozlamalar
    case "st": return settingsCard(ctx, s);
    case "hp": return helpCard(ctx);
    case "rg": {
      await ctx.setState({ rsel: seekerRegions(s) });
      return ctx.card("📍 <b>Viloyatlar</b>\nBir nechtasini tanlashingiz mumkin, keyin «✅ Saqlash» ni bosing.", kb([...regionGrid(seekerRegions(s), "rgt:"), [["✅ Saqlash", "rgok"]]]));
    }
    case "rgt": {
      const st = await ctx.state();
      const sel = new Set(st.rsel || []);
      sel.has(args[0]) ? sel.delete(args[0]) : sel.add(args[0]);
      const list = [...sel].filter((r) => REGION_CHOICES.some((x) => x.slug === r));
      await ctx.setState({ rsel: list });
      return ctx.card("📍 <b>Viloyatlar</b>\nBir nechtasini tanlashingiz mumkin, keyin «✅ Saqlash» ni bosing.", kb([...regionGrid(list, "rgt:"), [["✅ Saqlash", "rgok"]]]));
    }
    case "rgok": {
      const st = await ctx.state();
      if (!(st.rsel || []).length) return ctx.answer("Kamida bitta viloyatni tanlang", true);
      s.regions = st.rsel.join(",");
      await saveSeeker(ctx.db, ctx.userId, { regions: s.regions, sub_ok_at: null });
      await ctx.setState({ rsel: null, list: null });
      return gate(ctx, s, null, `📍 Saqlandi: <b>${esc(regionLabel(s))}</b>`);
    }
    case "ms": return ctx.card("💰 <b>Eng kam oylik maosh</b>\nShundan past maoshli vakansiyalar haqida xabar bermayman (maoshi yozilmaganlar baribir keladi).",
      kb([...[0, 2, 4].map((i) => SALARIES.slice(i, i + 2).map((v) => [(Number(s.min_salary || 0) === v ? "✅ " : "") + (v ? fmtSum(v) + " dan" : "Farqi yo'q"), `msv:${v}`])),
        [[(Number(s.min_salary || 0) === SALARIES[6] ? "✅ " : "") + fmtSum(SALARIES[6]) + " dan", `msv:${SALARIES[6]}`]], [["⬅️ Orqaga", "st"]]]));
    case "msv": s.min_salary = Number(args[0]) || null; await saveSeeker(ctx.db, ctx.userId, { min_salary: s.min_salary }); return settingsCard(ctx, s);
    case "nt": {
      // avtomatik → faqat kechqurun → o'chiq → avtomatik
      const patch = !s.active ? { active: 1, mode: "auto" } : s.mode === "daily" ? { active: 0 } : { mode: "daily" };
      Object.assign(s, patch);
      await saveSeeker(ctx.db, ctx.userId, patch);
      return settingsCard(ctx, s);
    }
    case "kc":
      s.keywords = ""; s.dislikes = "";
      await saveSeeker(ctx.db, ctx.userId, { keywords: "", dislikes: "" });
      await ctx.setState({ list: null });
      return settingsCard(ctx, s, "🧹 Qiziqishlar tozalandi — yangidan o'rganaman.");
    case "del": return ctx.card("🗑 Barcha ma'lumotlaringiz (sozlamalar, qiziqishlar va rezyume) o'chirilsinmi?", kb([[["✅ Ha, o'chirish", "dely"], ["❌ Yo'q", "st"]]]));
    case "dely":
      await ctx.db.batch([["DELETE FROM seekers WHERE user_id=?", ctx.userId], ["DELETE FROM seek_match WHERE user_id=?", ctx.userId], ["DELETE FROM seek_fsm WHERE user_id=?", ctx.userId]]);
      ctx.s = null;
      return ctx.card("✅ Ma'lumotlaringiz o'chirildi. Qaytadan boshlash: /start");
    // ---- rezyume (ixtiyoriy)
    case "rz0": return resumeCard(ctx, s);
    case "rz":
      await ctx.setState({ action: "rz_prof", resume: {} });
      return ctx.card("📄 <b>Rezyume · 1/5</b>\n💼 Kasbingiz yoki qidirayotgan lavozimingizni shu chatga yozing. Masalan: <code>sotuvchi-konsultant</code>",
        kb([[["❌ Bekor qilish", "rz0"]]]));
    case "rze": {
      const st = await ctx.state();
      await ctx.setState({ action: "rz_salary", resume: { ...(st.resume || {}), exp: EXPERIENCE[Number(args[0])] || "" } });
      return ctx.card("📄 <b>Rezyume · 3/5</b>\n💰 Qancha oylik kutyapsiz? Tanlang yoki yozing (masalan <code>4.5 mln</code>):",
        kb([[["2 mln", "rzs:2000000"], ["3 mln", "rzs:3000000"], ["4 mln", "rzs:4000000"]], [["5 mln", "rzs:5000000"], ["7 mln", "rzs:7000000"], ["10 mln+", "rzs:10000000"]],
          [["🤝 Kelishiladi", "rzs:0"]], [["❌ Bekor qilish", "rz0"]]]));
    }
    case "rzs": {
      const st = await ctx.state();
      return resumeAbout(ctx, { ...(st.resume || {}), salary: Number(args[0]) || null });
    }
    case "rzab": { const st = await ctx.state(); return resumePhone(ctx, { ...(st.resume || {}), about: "" }); }
    case "rzph": { const st = await ctx.state(); return resumeSave(ctx, s, { ...(st.resume || {}), phone: null }); }
    case "rzx": return ctx.card("Rezyume o'chirilsinmi?", kb([[["✅ Ha", "rzxy"], ["❌ Yo'q", "rz0"]]]));
    case "rzo": return resumeCard(ctx, s);
    case "rzxy": s.resume = null; await saveSeeker(ctx.db, ctx.userId, { resume: null }); return resumeCard(ctx, s);
    case "rzkw": {
      const r = s.resume ? JSON.parse(s.resume) : null;
      if (!r?.prof) return ctx.answer();
      const key = profKey(r.prof, "");
      let likes = seekerWords(s);
      if (key) likes = pushList(likes, key, 8).split(",");
      const patch = { keywords: likes.join(",") };
      if (r.salary && !s.min_salary) patch.min_salary = Math.round(r.salary * 0.8 / 500000) * 500000 || null;
      Object.assign(s, patch);
      await saveSeeker(ctx.db, ctx.userId, patch);
      return settingsCard(ctx, s, "✅ Kasbingiz qiziqishlarga qo'shildi.");
    }
    // ---- menyu
    case "mn": return menuCard(ctx, s);
    case "inv": return inviteCard(ctx, s);
    case "nr": {
      const reg = seekerRegions(s).find((r) => r !== "butun");
      const pls = reg ? placesIn(reg) : [];
      const rows = [];
      for (let i = 0; i < pls.length; i += 3) rows.push(pls.slice(i, i + 3).map((p) => [(s.near === p.key && s.lat == null ? "✅ " : "") + p.name, `nrs:${p.key}`]));
      rows.push([["📍 Joylashuvimni yuborish", "nrl"]], [["Farqi yo'q", "nrs:-"]], [["⬅️ Orqaga", "st"]]);
      return ctx.card("🏠 <b>Qayerda ishlash qulay?</b>\nShahar yoki tumanni tanlang — o'sha joydagi ishlar ro'yxatda oldinda chiqadi va kartochkada masofa ko'rinadi.", kb(rows));
    }
    case "nrs": {
      const key = args[0] === "-" ? null : PLACE_BY_KEY[args[0]] ? args[0] : null;
      Object.assign(s, { near: key, lat: null, lon: null });
      await saveSeeker(ctx.db, ctx.userId, { near: key, lat: null, lon: null });
      await ctx.setState({ list: null });
      return settingsCard(ctx, s, key ? `🏠 Saqlandi: ${esc(PLACE_BY_KEY[key].name)}` : "🏠 Joy tanlovi olib tashlandi.");
    }
    case "nrl": {
      const hint = await ctx.reply("📍 Pastdagi tugma orqali joylashuvingizni yuboring 👇", {
        keyboard: [[{ text: "📍 Joylashuvimni yuborish", request_location: true }]], resize_keyboard: true, one_time_keyboard: true });
      await ctx.setState({ nearOnly: 1, kbmsg: hint.message_id, list: null });
      return ctx.answer();
    }
    // ---- murojaat
    case "ap": return applyCard(ctx, s, Number(args[0]));
    case "ao": return applyOutcome(ctx, s, args[0], Number(args[1]));
    case "nt0":
      s.active = 0;
      await saveSeeker(ctx.db, ctx.userId, { active: 0 });
      return ctx.card("🔕 Xabarlar to'xtatildi. Yana ish kerak bo'lsa — ⚙️ Sozlamalardan yoqasiz.\n\nYangi ishingiz muborak bo'lsin! 🤲", kb([[["⚙️ Sozlamalar", "st"]]]));
    case "sim": return openSimilar(ctx, s, Number(args[0]));
    // ---- maoshlar
    case "mx": {
      const o = await salaryOverview(ctx.db, s);
      return ctx.card(o.text, kb([[["🔎 Kasb bo'yicha", "mxq"]], [["⬅️ Menyu", "mn"]]]));
    }
    case "mxq":
      await ctx.setState({ action: "mx_q" });
      return ctx.card("💰 Qaysi kasbning maoshini bilmoqchisiz? Nomini yozing, masalan: <code>oshpaz</code>", kb([[["⬅️ Orqaga", "mx"]]]));
    // ---- foydali
    case "fy": return usefulCard(ctx, s);
    case "fyk": return ctx.card(USEFUL[args[0]] || "—", kb([...(args[0] === "iv" ? [[["🎯 Kasbim bo'yicha savollar", "ivt"]]] : []),
      ...(args[0] === "cv" ? [[["📄 Rezyumemni tayyor matn qilib olish", "rzt"]]] : []), [["⬅️ Foydali", "fy"]]]));
    case "ivt": {
      const r = s.resume ? JSON.parse(s.resume) : null;
      const t = IV_TYPES.find((x) => x.id === args[0]) || ivTypeFor(r?.prof || seekerWords(s).join(" "));
      if (t) return ctx.card(ivTypeText(t), kb([[["🔁 Boshqa kasb turi", "ivl"]], [["⬅️ Foydali", "fy"]]]));
      return ctx.card("🎯 Kasb turini tanlang:", kb([...IV_TYPES.map((x) => [[x.name, `ivt:${x.id}`]]), [["⬅️ Foydali", "fy"]]]));
    }
    case "ivl": return ctx.card("🎯 Kasb turini tanlang:", kb([...IV_TYPES.map((x) => [[x.name, `ivt:${x.id}`]]), [["⬅️ Foydali", "fy"]]]));
    case "rzt": {
      const t = resumeText(s);
      if (!t) return ctx.card("📄 Avval rezyumeni to'ldiring — 1 daqiqa.", kb([[["✍️ To'ldirish", "rz"]], [["⬅️ Foydali", "fy"]]]));
      await ctx.answer("Pastdagi xabarni ish beruvchiga uzating (Forward)");
      await ctx.reply(esc(t));
      return;
    }
    default: return ctx.answer();
  }
}

// ------------------------------------------------------------------ do'stlarni taklif qilish
const REF_BONUS = 3;

/** Taklif qilingan do'st kanalga obuna bo'lgach (bir marta) — taklif qilganga hisoblanadi va xabar boradi. */
async function creditRef(ctx, s) {
  if (!s.ref_by || s.ref_ok) return;
  const r = await ctx.db.run("UPDATE seekers SET ref_ok=1 WHERE user_id=? AND ref_ok=0", ctx.userId);
  s.ref_ok = 1;
  if (!r.changes) return;
  await ctx.db.run("UPDATE seekers SET ref_n=ref_n+1 WHERE user_id=?", s.ref_by);
  const p = await getSeeker(ctx.db, s.ref_by);
  if (!p || p.blocked) return;
  const n = p.ref_n || 0;
  const bonus = n === REF_BONUS ? `\n\n🎁 <b>${REF_BONUS} ta do'st!</b> Endi sizga mos vakansiyalardan kuniga 2 tasi ko'proq darhol keladi.` : "";
  try {
    await ctx.bot.send(s.ref_by, `🎉 Taklifingiz bo'yicha do'stingiz qo'shildi! Jami: <b>${n}</b> ta.${bonus}`, { reply_markup: kb([[["👥 Yana taklif qilish", "inv"]]]) });
  } catch { /* */ }
}

async function inviteCard(ctx, s) {
  const bot = ctx.db.get("seeker_username");
  if (!bot) return ctx.answer();
  const link = `https://t.me/${bot}?start=ref${ctx.userId}`;
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent("Ish qidiryapsizmi? Bu bot viloyatingizdagi yangi vakansiyalarni topib, kasbingiz bo'yicha darhol xabar beradi 👇")}`;
  const n = s.ref_n || 0;
  return ctx.card(["👥 <b>Do'stlarni taklif qilish</b>", "",
    "Ish qidirayotgan do'stlaringizga botni yuboring — ular ham ishsiz qolmasin.", "",
    `Taklifingiz bilan qo'shilganlar: <b>${n}</b> ta`,
    n >= REF_BONUS ? "🎁 Bonus faol: mos vakansiyalardan kuniga 2 tasi ko'proq darhol keladi."
      : `🎁 ${REF_BONUS} ta do'st qo'shilsa — mos vakansiyalardan kuniga 2 tasi ko'proq darhol keladi (yana ${REF_BONUS - n} ta).`, "",
    "Sizning havolangiz:", `<code>${link}</code>`, "",
    "<i>Do'stingiz kanalga obuna bo'lgach hisoblanadi.</i>"].join("\n"),
  kb([[["📤 Do'stlarga yuborish", share]], [["⬅️ Menyu", "mn"]]]));
}

// ------------------------------------------------------------------ menyu, murojaat, foydali
async function menuCard(ctx, s) {
  await ctx.setState({ action: null });
  const rows = [[["📋 Vakansiyalar", "fd"], ["🔎 Qidirish", "s"]], [["💰 Maoshlar", "mx"], ["📚 Foydali", "fy"]],
    [["📄 Rezyume", "rz0"], ["⚙️ Sozlamalar", "st"]], [["👥 Do'stlarni taklif qilish", "inv"]]];
  if (ctx.db.get("employer_enabled") !== false) rows.push([["🏢 Ish beruvchilar uchun", "em"]]);
  if (adsOn(ctx.db)) rows.push([["📣 Kanallarda reklama", "rk0"]]);
  rows.push([["ℹ️ Yordam", "hp"]]);
  return ctx.card("☰ <b>Menyu</b>", kb(rows));
}

async function applyCard(ctx, s, postId) {
  const post = await ctx.db.one("SELECT * FROM posts WHERE id=? AND data_json IS NOT NULL", postId);
  if (!post) return ctx.answer("Vakansiya topilmadi", true);
  if (post.status === "closed") return ctx.answer("Bu vakansiya yopilgan", true);
  const d = JSON.parse(post.data_json);
  const c = contactsOf(d);
  await logApply(ctx.db, ctx.userId, postId);
  const msg = applyText(s, d);
  const rows = c.users.map((u) => [[`✍️ @${u} ga yozish`, `https://t.me/${u}?text=${encodeURIComponent(msg)}`]]);
  const lines = [`📨 <b>Murojaat — ${esc(String(d.title || d.profession || "vakansiya").slice(0, 80))}</b>`, ""];
  if (c.users.length) lines.push("1️⃣ Pastdagi tugmani bosing — tayyor xabar bilan yozish oynasi ochiladi.");
  if (c.phones.length) lines.push(`${c.users.length ? "2️⃣" : "1️⃣"} Qo'ng'iroq qiling: ${c.phones.map((p) => `<code>${esc(p)}</code>`).join(", ")}`,
    "   «Bizda ish kanalidan ko'rdim» deb ayting.");
  lines.push("", "✉️ <b>Tayyor xabar</b> (bosib nusxa oling):", `<code>${esc(msg)}</code>`);
  if (!s.resume) {
    lines.push("", "💡 Rezyume to'ldirsangiz, u xabarga o'zi qo'shiladi va javob olish ehtimoli oshadi.");
    rows.push([["📄 Rezyume to'ldirish", "rz"]]);
  }
  const extra = await applyExtraRow(ctx.db, post, s);
  if (extra) { rows.unshift(extra); lines.push("", "📄 Bu e'lon bot orqali berilgan — rezyumengizni ish beruvchiga bir bosishda yuborishingiz mumkin."); }
  lines.push("", "🗣 Suhbatga tayyorlanish bo'yicha maslahatlar — «📚 Foydali» bo'limida.");
  rows.push([["🗣 Suhbatga tayyorlanish", "fyk:iv"]], [["⬅️ Vakansiyaga qaytish", "bk"]]);
  return ctx.card(lines.join("\n"), kb(rows));
}

async function applyOutcome(ctx, s, code, postId) {
  if (!OUTCOMES[code]) return ctx.answer();
  const r = await ctx.db.run("UPDATE seek_apply SET outcome=?, outcome_at=? WHERE user_id=? AND post_id=?", code, now(), ctx.userId, postId);
  if (!r.changes) return ctx.answer();
  // bog'lanib bo'lmayotgan vakansiya: 2 kishidan keyin adminga (faqat ogohlantirish — post o'chirilmaydi)
  if (code === "n") {
    const c = await ctx.db.one("SELECT COUNT(*) AS c FROM seek_apply WHERE post_id=? AND outcome='n'", postId);
    if (c.c === 2) {
      const p = await ctx.db.one("SELECT json_extract(data_json,'$.title') AS title, region FROM posts WHERE id=?", postId);
      const markup = kb([[["🗑 Kanallardan olib tashlash", `cmp:rm:${postId}`]], [["✅ Hammasi joyida", `cmp:ok:${postId}`]]]);
      for (const id of ctx.app.admins()) {
        try { await ctx.app.bot.send(id, `📵 <b>2 ta ish izlovchi bog'lana olmadi</b> — post #${postId}\n💼 ${esc(p?.title || "")} · ${esc(rname(p?.region))}\n<i>Vakansiya yopilgan yoki raqam noto'g'ri bo'lishi mumkin.</i>`, { reply_markup: markup }); } catch { /* */ }
      }
    }
  }
  if (code === "h") {
    return ctx.bot.call("editMessageText", { chat_id: ctx.userId, message_id: ctx.msg.message_id, parse_mode: "HTML",
      text: "🎉 <b>Tabriklaymiz!</b> Yangi ishingiz muborak bo'lsin!\n\nYangi vakansiyalar haqidagi xabarlarni to'xtataymi?",
      reply_markup: kb([[["🔕 Ha, to'xtat", "nt0"]], [["🔔 Yo'q, davom etsin", "fd"]]]) }).catch(() => {});
  }
  const text = code === "w" ? "⏳ Tushunarli. Ish beruvchiga o'zingiz yana bir bor qo'ng'iroq qilib ko'ring — bu qiziqishingizni ko'rsatadi."
    : code === "r" ? "💪 Taslim bo'lmang — har bir suhbat tajriba. Mana shunga o'xshash boshqa vakansiyalar:"
      : "📵 Rahmat, xabar berganingiz uchun — biz tekshiramiz. Mana boshqa vakansiyalar:";
  await ctx.bot.call("editMessageText", { chat_id: ctx.userId, message_id: ctx.msg.message_id, text, parse_mode: "HTML",
    reply_markup: kb([[["🔁 O'xshash vakansiyalar", `sim:${postId}`]], [["📋 Barcha vakansiyalar", "fd"]]]) }).catch(() => {});
}

async function openSimilar(ctx, s, postId) {
  const post = await ctx.db.one("SELECT * FROM posts WHERE id=? AND data_json IS NOT NULL", postId);
  if (!post) return openFeed(ctx, s);
  const sims = await similarPosts(ctx.db, post, JSON.parse(post.data_json), seekerRegions(s), Number(ctx.db.get("usd_rate")) || 12800, 30);
  if (!sims.length) return openFeed(ctx, s, { note: "🔁 Hozircha shu kasbda boshqa ochiq vakansiya yo'q. Mana barcha vakansiyalar:" });
  const L = { kind: "sim", ids: sims.map((x) => [x.r.id, ""]), i: 0, at: now() };
  await ctx.setState({ list: L });
  return showAt(ctx, s, 0, `🔁 <b>Shunga o'xshash ${sims.length} ta ochiq vakansiya</b> (maoshi yuqorilari birinchi)`);
}

async function usefulCard(ctx, s) {
  await ctx.setState({ action: null });
  return ctx.card(["📚 <b>Foydali</b>", "", "Ish topish va ishga kirishda yordam beradigan qisqa qo'llanmalar."].join("\n"),
    kb([[["🗣 Suhbatga tayyorlanish", "fyk:iv"]], [["🎯 Kasbim bo'yicha savollar", "ivt"]], [["📄 Yaxshi rezyume", "fyk:cv"]],
      [["🛡 Firibgarlikdan saqlanish", "fyk:sc"]], [["⚖️ Huquqlaringiz", "fyk:lw"]], [["💰 Maoshlar", "mx"]], [["⬅️ Menyu", "mn"]]]));
}

// ------------------------------------------------------------------ matn kiritish (rezyume)
const INPUTS = {
  ...EMPLOYER_INPUTS,
  ...AD_INPUTS,
  ...TALENT_INPUTS,
  mx_q: async (ctx, s, msg) => {
    await ctx.setState({ action: null });
    const t = await salaryByProfession(ctx.db, String(msg.text || ""));
    if (!t) {
      await ctx.setState({ action: "mx_q" });
      return ctx.card(`💰 «${esc(String(msg.text || "").slice(0, 40))}» bo'yicha maosh ma'lumoti hali yetarli emas. Boshqa nom bilan yozib ko'ring (masalan <code>sotuvchi</code>).`,
        kb([[["⬅️ Maoshlar", "mx"]]]));
    }
    return ctx.card(t, kb([[["🔎 Boshqa kasb", "mxq"], ["⬅️ Maoshlar", "mx"]], [["📋 Vakansiyalar", "fd"]]]));
  },
  rz_prof: async (ctx, s, msg, st) => {
    const v = String(msg.text || "").trim();
    if (v.length < 3 || v.length > 80) return ctx.card("📄 <b>Rezyume · 1/5</b>\n💼 3–80 belgi yozing. Masalan: <code>sotuvchi-konsultant</code>", kb([[["❌ Bekor qilish", "rz0"]]]));
    await ctx.setState({ action: null, resume: { ...(st.resume || {}), prof: v } });
    return ctx.card(`📄 <b>Rezyume · 2/5</b>\n💼 ${esc(v)}\n\n📅 Tajribangiz qancha?`, kb([...EXPERIENCE.map((e, i) => [[e, `rze:${i}`]]), [["❌ Bekor qilish", "rz0"]]]));
  },
  rz_salary: async (ctx, s, msg, st) => {
    const salary = parseMoney(msg.text);
    if (!salary) return ctx.card("📄 <b>Rezyume · 3/5</b>\n💰 Masalan <code>4 mln</code> yoki <code>4000000</code> deb yozing, yoki tugmani bosing.",
      kb([[["🤝 Kelishiladi", "rzs:0"]], [["❌ Bekor qilish", "rz0"]]]));
    return resumeAbout(ctx, { ...(st.resume || {}), salary });
  },
  rz_about: async (ctx, s, msg, st) => resumePhone(ctx, { ...(st.resume || {}), about: String(msg.text || "").trim().slice(0, 500) }),
  rz_phone: async (ctx, s, msg, st) => {
    const t = String(msg.text || "").trim();
    if (!/^\+?\d[\d\s()-]{8,16}$/.test(t)) return ctx.card("📄 <b>Rezyume · 5/5</b>\n📞 Raqamni <code>+998 90 123 45 67</code> ko'rinishida yozing yoki o'tkazib yuboring.",
      kb([[["⏭ O'tkazib yuborish", "rzph"]]]));
    return resumeSave(ctx, s, { ...(st.resume || {}), phone: t });
  },
};

async function resumeAbout(ctx, r) {
  await ctx.setState({ action: "rz_about", resume: r });
  return ctx.card("📄 <b>Rezyume · 4/5</b>\n📝 O'zingiz haqingizda qisqacha yozing (ma'lumotingiz, ko'nikmalaringiz, qaysi tumanda yashaysiz).",
    kb([[["⏭ O'tkazib yuborish", "rzab"]], [["❌ Bekor qilish", "rz0"]]]));
}

async function resumePhone(ctx, r) {
  await ctx.setState({ action: "rz_phone", resume: r });
  return ctx.card("📄 <b>Rezyume · 5/5</b>\n📞 Telefon raqamingizni yozing (ixtiyoriy).", kb([[["⏭ O'tkazib yuborish", "rzph"]], [["❌ Bekor qilish", "rz0"]]]));
}

async function resumeSave(ctx, s, r) {
  s.resume = JSON.stringify({ ...r, at: now() });
  await saveSeeker(ctx.db, ctx.userId, { resume: s.resume });
  await ctx.setState({ action: null, resume: null });
  return resumeCard(ctx, s, "✅ Rezyume saqlandi.");
}

async function resumeCard(ctx, s, note = "") {
  await ctx.setState({ action: null });
  const r = s.resume ? JSON.parse(s.resume) : null;
  if (!r) {
    return ctx.card(["📄 <b>Rezyume (ixtiyoriy)</b>", "",
      "Qisqa anketa: kasbingiz, tajribangiz, kutgan maoshingiz — 1 daqiqa. U <b>hech qayerda e'lon qilinmaydi</b>.",
      "To'ldirmasangiz ham bot to'liq ishlayveradi."].join("\n"), kb([[["✍️ To'ldirish", "rz"]], [["⬅️ Orqaga", "st"]]]));
  }
  return ctx.card([note, note ? "" : null, "📄 <b>Rezyumengiz</b>", "",
    `💼 ${esc(r.prof)}`, `📅 Tajriba: ${esc(r.exp || "—")}`, `💰 Kutilgan maosh: ${r.salary ? fmtSum(r.salary) : "kelishiladi"}`,
    r.about ? `📝 ${esc(r.about)}` : null, r.phone ? `📞 ${esc(r.phone)}` : null,
    "", s.cv_open ? "👀 <b>Ish beruvchilar ko'radi</b> (kasb, tajriba, maosh). Telefoningiz faqat siz «Qiziqaman» desangiz beriladi."
      : "<i>Rezyume hech qayerda e'lon qilinmaydi. Xohlasangiz, ish beruvchilar bazasida ko'rinadigan qiling — ular sizga o'zlari taklif yuboradi.</i>"]
    .filter((x) => x != null).join("\n"),
  kb([[[s.cv_open ? "🙈 Ish beruvchilardan yashirish" : "👀 Ish beruvchilar ko'rsin", "rzo"]], [["🔔 Kasbimni qiziqishlarga qo'shish", "rzkw"]],
    [["✏️ Qayta to'ldirish", "rz"], ["🗑 O'chirish", "rzx"]], [["⬅️ Orqaga", "st"]]]));
}

/** «4 mln», «4 000 000», «800 ming», «$400» → so'm. */
export function parseMoney(text) {
  const t = String(text || "").toLowerCase().replace(/so'?m|сум/g, "").trim();
  const m = /^(\$)?\s*([\d\s.,]+)\s*(mln|million|млн|ming|минг|тыс\S*|k|\$)?$/.exec(t);
  if (!m) return null;
  let raw = m[2].replace(/\s/g, "");
  raw = m[3] && /^\d+[.,]\d{1,2}$/.test(raw) ? raw.replace(",", ".") : raw.replace(/[.,]/g, "");
  let n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (m[1] || m[3] === "$") n *= 12800;
  else if (/^(mln|million|млн)/.test(m[3] || "")) n *= 1e6;
  else if (/^(ming|минг|тыс|k)/.test(m[3] || "")) n *= 1e3;
  else if (n < 1000) n *= 1e6; // «4» — 4 mln deb tushuniladi
  return Math.round(n);
}

// ------------------------------------------------------------------ shikoyat
async function complain(ctx, s, postId) {
  const r = await ctx.db.run("INSERT OR IGNORE INTO complaints(post_id, user_id, at) VALUES(?,?,?)", postId, ctx.userId, now());
  await ctx.answer("Rahmat! Shikoyatingiz adminga yuborildi.", true);
  if (!r.changes) return;
  const pp = await ctx.db.one("SELECT phones_key FROM posts WHERE id=?", postId);
  await markPhones(ctx.app, phonesOf(pp), "complaint", postId).catch(() => {});
  const n = (await ctx.db.one("SELECT COUNT(*) AS c FROM complaints WHERE post_id=? AND resolved=0", postId)).c;
  if (n !== 1 && n !== 3) return;
  const post = await ctx.db.one("SELECT * FROM posts WHERE id=?", postId);
  if (!post?.data_json) return;
  const d = JSON.parse(post.data_json);
  const src = await ctx.db.one("SELECT username FROM sources WHERE id=?", post.source_id);
  const text = [`${n >= 3 ? "🚨" : "⚠️"} <b>Ish izlovchi shikoyati</b> (${n} ta) — post #${postId}`,
    n >= 3 ? "<i>Bot ichida avtomatik yashirildi. Kanaldagi post joyida — qaror sizda.</i>" : null, "",
    `💼 ${esc(d.title || "")} · ${esc(rname(post.region))}`, `📞 ${esc((d.phones || []).join(", ") || "—")}`, `Manba: @${esc(src?.username || "?")}`,
    "", esc(String(post.raw_text || "").slice(0, 600))].filter((x) => x != null).join("\n");
  const markup = kb([[["🗑 Kanallardan olib tashlash", `cmp:rm:${postId}`]], [["🚫 Raqamni qora ro'yxatga", `cmp:bl:${postId}`]], [["✅ Hammasi joyida", `cmp:ok:${postId}`]]]);
  for (const id of ctx.app.admins()) {
    try { await ctx.app.bot.send(id, text, { reply_markup: markup }); } catch { /* */ }
  }
}
