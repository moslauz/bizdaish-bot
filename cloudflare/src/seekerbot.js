// Ish izlovchilar boti: ro'yxatdan o'tish (viloyat → obuna → kasb → xabar usuli), qidiruv, sozlamalar, rezyume (ixtiyoriy).
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { REGIONS, rname } from "./regions.js";
import {
  checkSubs, fmtSum, getSeeker, JOIN_TEXT, joinKb, listMessage, logQuery, norm, parseQuery, saveSeeker, search, seekerRegions,
  seekerWords, stem, vacancyMessage,
} from "./seekers.js";
import { Bot, kb, TgError } from "./tg.js";

const MENU = { keyboard: [[{ text: "🔎 Qidirish" }, { text: "⚙️ Sozlamalar" }], [{ text: "📄 Rezyume" }, { text: "ℹ️ Yordam" }]], resize_keyboard: true, is_persistent: true };
const BUTUN = { slug: "butun", name: "🌐 Butun O'zbekiston" };
const REGION_CHOICES = [...REGIONS, BUTUN];
const SALARIES = [0, 2e6, 3e6, 4e6, 5e6, 7e6, 10e6];
const EXPERIENCE = ["Tajribasiz", "1 yilgacha", "1–3 yil", "3 yildan ko'p"];

const HELP = [
  "ℹ️ <b>Bot qanday ishlaydi</b>", "",
  "• Viloyatingiz va kasbingizni tanlaysiz — mos vakansiya chiqishi bilan bot sizga yozadi (yoki kuniga bir marta to'plab yuboradi).",
  "• Istalgan so'zni yozing — masalan <code>sotuvchi Samarqand</code> — bot oxirgi 7 kundagi vakansiyalardan qidiradi.",
  "• Kanalimizda chiqqan e'lonlar kanalga olib boradi, qolganlari shu yerning o'zida ochiladi.",
  "• Vakansiya yopilsa, xabaringizda «yopildi» deb belgilanadi.", "",
  "⚠️ Ish uchun oldindan pul so'rashsa — bu firibgarlik. Shubhali e'lon ostidagi «⚠️ Shikoyat» tugmasini bosing.", "",
  "Buyruqlar: /qidirish, /sozlamalar, /rezyume, /stop",
].join("\n");

class SCtx {
  constructor(app, sb, update) {
    this.app = app; this.db = app.db; this.bot = sb; this.update = update;
    this.cb = update.callback_query || null;
    this.msg = this.cb ? this.cb.message : update.message;
    this.from = this.cb ? this.cb.from : update.message?.from;
    this.userId = this.from?.id;
  }
  async show(text, markup) {
    if (this.cb && this.msg?.text !== undefined) {
      try {
        await this.bot.call("editMessageText", { chat_id: this.userId, message_id: this.msg.message_id, text, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true } });
        return;
      } catch (e) { if (e instanceof TgError && e.notModified) return; }
    }
    await this.reply(text, markup);
  }
  reply(text, markup) { return this.bot.send(this.userId, text, { reply_markup: markup }); }
  async answer(text, alert = false) {
    if (!this.cb || this.answered) return;
    this.answered = true;
    try { await this.bot.call("answerCallbackQuery", { callback_query_id: this.cb.id, text, show_alert: alert || undefined }); } catch { /* */ }
  }
  async state() { const r = await this.db.one("SELECT data FROM seek_fsm WHERE user_id=?", this.userId); return r ? JSON.parse(r.data) : null; }
  async setState(d) {
    if (!d) return this.db.run("DELETE FROM seek_fsm WHERE user_id=?", this.userId);
    return this.db.run("INSERT INTO seek_fsm(user_id, data, at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, at=excluded.at", this.userId, JSON.stringify(d), now());
  }
  seeker() { return getSeeker(this.db, this.userId); }
}

export function seekerBot(app) {
  const token = app.db.get("seeker_token");
  return token ? new Bot(token, app.fetch) : null;
}

export async function handleSeekerUpdate(app, update) {
  const sb = seekerBot(app);
  if (!sb) return;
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
    let s = await ctx.seeker();
    if (!s) {
      await app.db.run("INSERT OR IGNORE INTO seekers(user_id, first_name, username, joined_at, last_seen) VALUES(?,?,?,?,?)",
        ctx.userId, (ctx.from.first_name || "").slice(0, 64), ctx.from.username || null, now(), now());
      s = await ctx.seeker();
    } else {
      await saveSeeker(app.db, ctx.userId, { last_seen: now(), blocked: 0 });
      s.blocked = 0;
    }
    if (ctx.cb) { await onCallback(ctx, s, ctx.cb.data || ""); await ctx.answer(); return; }
    return await onMessage(ctx, s, update.message);
  } catch (e) {
    console.error("seeker", e);
    await ctx.answer();
    try { await ctx.reply("⚠️ Xatolik yuz berdi, qaytadan urinib ko'ring."); } catch { /* */ }
  }
}

// ------------------------------------------------------------------ xabarlar
async function onMessage(ctx, s, msg) {
  const text = (msg.text || "").trim();
  const cmd = /^\/(\w+)(?:@\w+)?(?:\s+(.*))?$/.exec(text);
  if (cmd) {
    await ctx.setState(null);
    const [, name, arg] = cmd;
    if (name === "start") {
      if (!s.active) await saveSeeker(ctx.db, ctx.userId, { active: 1 });
      if (!seekerRegions(s).length) return startOnboarding(ctx, arg);
      if (arg && /^v\d+$/.test(arg)) return showVacancy(ctx, s, Number(arg.slice(1)));
      return ctx.reply(`👋 Xush kelibsiz! Kasb yoki joy nomini yozing — men qidiraman.\n\n${await profileText(ctx.db, s)}`, MENU);
    }
    if (name === "qidirish") return ctx.reply("🔎 Nimani qidiramiz? Kasb va (xohlasangiz) joyni yozing, masalan: <code>haydovchi Toshkent</code>", MENU);
    if (name === "sozlamalar") return settingsView(ctx, s);
    if (name === "rezyume") return resumeView(ctx, s);
    if (name === "help" || name === "yordam") return ctx.reply(HELP, MENU);
    if (name === "stop") {
      await saveSeeker(ctx.db, ctx.userId, { active: 0 });
      return ctx.reply("🔕 Xabarlar to'xtatildi. Qayta yoqish: /start\nMa'lumotlaringizni butunlay o'chirish: «⚙️ Sozlamalar» → «🗑 Ma'lumotlarimni o'chirish».");
    }
    return ctx.reply("Bunday buyruq yo'q. /help", MENU);
  }
  const st = await ctx.state();
  if (st && INPUTS[st.action]) return INPUTS[st.action](ctx, s, msg, st);
  if (text === "🔎 Qidirish") return ctx.reply("🔎 Nimani qidiramiz? Kasb va (xohlasangiz) joyni yozing, masalan: <code>haydovchi Toshkent</code>", MENU);
  if (text === "⚙️ Sozlamalar") return settingsView(ctx, s);
  if (text === "📄 Rezyume") return resumeView(ctx, s);
  if (text === "ℹ️ Yordam") return ctx.reply(HELP, MENU);
  if (!seekerRegions(s).length) return startOnboarding(ctx);
  if (!text) return ctx.reply("Qidirish uchun so'z yozing.", MENU);
  return doSearch(ctx, s, text, 0);
}

// ------------------------------------------------------------------ ro'yxatdan o'tish
async function startOnboarding(ctx, arg = null) {
  await ctx.setState({ onboarding: true, pending: arg && /^v\d+$/.test(arg) ? arg : null });
  await ctx.reply("👋 Assalomu alaykum! Men <b>Bizda ish</b> botiman: O'zbekiston bo'yicha vakansiyalarni topaman va sizga mosini yuboraman.\n\n3 ta qisqa savol — 30 soniya.", MENU);
  return regionsView(ctx, { regions: "" }, true);
}

function regionsKb(sel, onboarding) {
  const rows = [];
  for (let i = 0; i < REGION_CHOICES.length; i += 2) {
    rows.push(REGION_CHOICES.slice(i, i + 2).map((r) => [(sel.includes(r.slug) ? "✅ " : "") + r.name, `rgt:${r.slug}`]));
  }
  rows.push([["➡️ Tayyor", onboarding ? "rgok:1" : "rgok:0"]]);
  return kb(rows);
}

async function regionsView(ctx, s, onboarding) {
  const sel = seekerRegions(s);
  return ctx.show(`📍 <b>${onboarding ? "1/3. " : ""}Qaysi viloyatda ish qidiryapsiz?</b>\nBir nechtasini tanlashingiz mumkin.${sel.length ? `\n\nTanlangan: ${sel.map(rname).join(", ")}` : ""}`,
    regionsKb(sel, onboarding));
}

/** Eng ko'p uchraydigan kasblar (oxirgi 30 kun). */
async function topProfessions(db) {
  const rows = await db.all(`SELECT profession, COUNT(*) AS c FROM posts WHERE status IN ('queued','published','expired','unrouted') AND profession<>''
    AND created_at>=? GROUP BY lower(profession) ORDER BY c DESC LIMIT 16`, now() - 30 * 86400);
  const out = rows.map((r) => r.profession.trim()).filter((p) => p.length >= 3 && p.length <= 28);
  return out.length ? out : ["Sotuvchi", "Haydovchi", "Oshpaz", "Ofitsiant", "Kassir", "Operator", "Buxgalter", "Qorovul", "Farrosh", "Menejer", "Kuryer", "Omborchi"];
}

async function wordsView(ctx, s, onboarding) {
  const profs = await topProfessions(ctx.db);
  const st = (await ctx.state()) || {};
  await ctx.setState({ ...st, profs });
  const sel = new Set(seekerWords(s));
  const rows = [];
  for (let i = 0; i < profs.length; i += 2) rows.push(profs.slice(i, i + 2).map((p, j) => [(sel.has(stem(norm(p))) ? "✅ " : "") + p, `kwt:${i + j}`]));
  rows.push([["✍️ O'zim yozaman", "kww"], ["🧹 Tozalash", "kwc"]]);
  rows.push([[sel.size ? "➡️ Tayyor" : "➡️ Barcha kasblar", onboarding ? "kwok:1" : "kwok:0"]]);
  const mine = seekerWords(s).filter((w) => !profs.some((p) => stem(norm(p)) === w));
  return ctx.show(`💼 <b>${onboarding ? "2/3. " : ""}Qaysi kasb bo'yicha ish qidiryapsiz?</b>\nTanlang yoki «✍️ O'zim yozaman» ni bosing. Hech narsa tanlamasangiz — barcha vakansiyalar keladi.`
    + (mine.length ? `\n\nSiz yozgan so'zlar: ${mine.map(esc).join(", ")}` : ""), kb(rows));
}

async function modeView(ctx, s, onboarding) {
  return ctx.show(`🔔 <b>${onboarding ? "3/3. " : ""}Vakansiyalarni qanday yuboray?</b>`, kb([
    [[(s.mode === "instant" ? "✅ " : "") + "⚡ Chiqishi bilan darhol", onboarding ? "md:instant:1" : "md:instant:0"]],
    [[(s.mode === "daily" ? "✅ " : "") + `📰 Kuniga 1 marta (${ctx.db.get("seeker_digest_time") || "19:00"} da)`, onboarding ? "md:daily:1" : "md:daily:0"]],
  ]));
}

async function profileText(db, s) {
  const regs = seekerRegions(s).map(rname).join(", ") || "tanlanmagan";
  const words = seekerWords(s);
  return [
    "👤 <b>Sozlamalaringiz</b>",
    `📍 Viloyat: ${esc(regs)}`,
    `💼 Kasb: ${words.length ? esc(words.join(", ")) : "barchasi"}`,
    `💰 Eng kam maosh: ${s.min_salary ? fmtSum(s.min_salary) : "farqi yo'q"}`,
    `🔔 Xabar: ${s.mode === "daily" ? `kuniga 1 marta (${db.get("seeker_digest_time") || "19:00"})` : "darhol"}${s.active ? "" : " — ⏸ to'xtatilgan"}`,
  ].join("\n");
}

async function settingsView(ctx, s) {
  return ctx.show(await profileText(ctx.db, s), kb([
    [["📍 Viloyatlar", "rgm"], ["💼 Kasblar", "kwm"]],
    [["💰 Eng kam maosh", "msm"], ["🔔 Xabar usuli", "mdm"]],
    [[s.active ? "⏸ Xabarlarni to'xtatish" : "▶️ Xabarlarni yoqish", "pa"]],
    [["🗑 Ma'lumotlarimni o'chirish", "del"]],
  ]));
}

async function finishOnboarding(ctx, s) {
  const st = (await ctx.state()) || {};
  await ctx.setState(null);
  await ctx.show(`✅ <b>Tayyor!</b> Endi sizga mos vakansiya chiqishi bilan xabar beraman.\n\n${await profileText(ctx.db, s)}\n\n🔎 Hoziroq qidirish uchun kasb yoki joy nomini yozing.\n📄 Xohlasangiz, «Rezyume» bo'limida o'zingiz haqingizda qisqa anketa to'ldiring (majburiy emas).`);
  if (st.pending) await showVacancy(ctx, s, Number(st.pending.slice(1)));
}

/** Obuna bo'lmagan bo'lsa — kanallar ro'yxati va «✅ Obuna bo'ldim» tugmasi. */
async function requireSubs(ctx, s, force = false, after = "chk") {
  const r = await checkSubs(ctx.app, s, force);
  if (r.ok) return true;
  await ctx.reply(JOIN_TEXT, joinKb(r.missing, after));
  return false;
}

// ------------------------------------------------------------------ tugmalar
async function onCallback(ctx, s, data) {
  const [key, ...args] = data.split(":");
  const st = (await ctx.state()) || {};
  switch (key) {
    case "rgt": {
      const sel = new Set(seekerRegions(s));
      sel.has(args[0]) ? sel.delete(args[0]) : sel.add(args[0]);
      s.regions = [...sel].filter((r) => REGION_CHOICES.some((x) => x.slug === r)).join(",");
      await saveSeeker(ctx.db, ctx.userId, { regions: s.regions, sub_ok_at: null });
      return regionsView(ctx, s, !!st.onboarding);
    }
    case "rgok": {
      if (!seekerRegions(s).length) return ctx.answer("Kamida bitta viloyatni tanlang", true);
      if (args[0] === "1") {
        if (!(await requireSubs(ctx, s, true, "chk:1"))) return;
        return wordsView(ctx, s, true);
      }
      await requireSubs(ctx, s, true);
      return settingsView(ctx, await ctx.seeker());
    }
    case "chk": {
      const r = await checkSubs(ctx.app, s, true);
      if (!r.ok) return ctx.answer("Hali obuna bo'lmagansiz. Kanalga kirib «Qo'shilish» ni bosing.", true);
      await ctx.answer("✅ Rahmat!");
      if (args[0] === "1") return wordsView(ctx, s, true);
      return ctx.show("✅ Obuna tasdiqlandi. Kasb yoki joy nomini yozing — qidiraman.");
    }
    case "kwt": {
      const p = (st.profs || [])[Number(args[0])];
      if (!p) return wordsView(ctx, s, !!st.onboarding);
      const sel = new Set(seekerWords(s));
      const w = stem(norm(p));
      sel.has(w) ? sel.delete(w) : sel.add(w);
      s.keywords = [...sel].slice(0, 15).join(",");
      await saveSeeker(ctx.db, ctx.userId, { keywords: s.keywords });
      return wordsView(ctx, s, !!st.onboarding);
    }
    case "kwc": s.keywords = ""; await saveSeeker(ctx.db, ctx.userId, { keywords: "" }); return wordsView(ctx, s, !!st.onboarding);
    case "kww":
      await ctx.setState({ ...st, action: "words" });
      return ctx.reply("✍️ Kasb yoki lavozim nomlarini yozing — vergul bilan ajrating. Masalan: <code>payvandchi, elektrik, santexnik</code>");
    case "kwok":
      if (args[0] === "1") return modeView(ctx, s, true);
      return settingsView(ctx, s);
    case "md": {
      s.mode = args[0] === "daily" ? "daily" : "instant";
      await saveSeeker(ctx.db, ctx.userId, { mode: s.mode });
      if (args[1] === "1") return finishOnboarding(ctx, s);
      return settingsView(ctx, s);
    }
    case "rgm": return regionsView(ctx, s, false);
    case "kwm": await ctx.setState({}); return wordsView(ctx, s, false);
    case "mdm": return modeView(ctx, s, false);
    case "msm": return ctx.show("💰 <b>Eng kam oylik maosh</b>\nShundan past maoshli vakansiyalar yuborilmaydi (maoshi yozilmaganlar baribir keladi).",
      kb([...[0, 2, 4].map((i) => SALARIES.slice(i, i + 2).map((v) => [(Number(s.min_salary || 0) === v ? "✅ " : "") + (v ? fmtSum(v) + " dan" : "Farqi yo'q"), `msv:${v}`])),
        [[(Number(s.min_salary || 0) === SALARIES[6] ? "✅ " : "") + fmtSum(SALARIES[6]) + " dan", `msv:${SALARIES[6]}`]]]));
    case "msv": s.min_salary = Number(args[0]) || null; await saveSeeker(ctx.db, ctx.userId, { min_salary: s.min_salary }); return settingsView(ctx, s);
    case "pa": s.active = s.active ? 0 : 1; await saveSeeker(ctx.db, ctx.userId, { active: s.active }); return settingsView(ctx, s);
    case "del": return ctx.show("🗑 Barcha ma'lumotlaringiz (sozlamalar va rezyume) o'chirilsinmi?", kb([[["✅ Ha, o'chirish", "dely"], ["❌ Yo'q", "set"]]]));
    case "dely":
      await ctx.db.batch([["DELETE FROM seekers WHERE user_id=?", ctx.userId], ["DELETE FROM seek_match WHERE user_id=?", ctx.userId], ["DELETE FROM seek_fsm WHERE user_id=?", ctx.userId]]);
      return ctx.show("✅ Ma'lumotlaringiz o'chirildi. Qaytadan boshlash: /start");
    case "set": return settingsView(ctx, s);
    case "find": return ctx.reply("🔎 Kasb va (xohlasangiz) joyni yozing, masalan: <code>oshpaz Buxoro</code>", MENU);
    case "sp": return doSearch(ctx, s, s.last_query || "", Number(args[0]) || 0, args[1] === "all");
    case "v": return showVacancy(ctx, s, Number(args[0]));
    case "sh": return complain(ctx, s, Number(args[0]));
    // ---- rezyume
    case "rz": return resumeAsk(ctx, "rz_prof", "💼 <b>1/5.</b> Kasbingiz yoki qidirayotgan lavozimingiz? Masalan: <code>sotuvchi-konsultant</code>");
    case "rzx": return ctx.show("Rezyume o'chirilsinmi?", kb([[["✅ Ha", "rzxy"], ["❌ Yo'q", "rzv"]]]));
    case "rzxy": await saveSeeker(ctx.db, ctx.userId, { resume: null }); return ctx.show("🗑 Rezyume o'chirildi.");
    case "rzv": return resumeView(ctx, s);
    case "rze": {
      const r = { ...(st.resume || {}), exp: EXPERIENCE[Number(args[0])] || "" };
      await ctx.setState({ action: "rz_salary", resume: r });
      return ctx.reply("💰 <b>3/5.</b> Qancha oylik kutyapsiz? Masalan: <code>4 mln</code> yoki <code>4000000</code>. Farqi yo'q bo'lsa — «-» yozing.");
    }
    case "rzs": return resumeStep(ctx, s, st, "rz_about", null);
    case "rzkw": {
      const r = s.resume ? JSON.parse(s.resume) : null;
      if (!r?.prof) return ctx.answer();
      const sel = new Set(seekerWords(s));
      norm(r.prof).split(" ").filter((w) => w.length >= 4).slice(0, 2).forEach((w) => sel.add(stem(w)));
      const patch = { keywords: [...sel].slice(0, 15).join(",") };
      if (r.salary && !s.min_salary) patch.min_salary = Math.round(r.salary * 0.8 / 500000) * 500000 || null;
      await saveSeeker(ctx.db, ctx.userId, patch);
      return ctx.show("✅ Kasbingiz xabarlar uchun qo'shildi.\n\n" + (await profileText(ctx.db, await ctx.seeker())));
    }
    default: return ctx.answer();
  }
}

// ------------------------------------------------------------------ matn kiritish
const INPUTS = {
  words: async (ctx, s, msg, st) => {
    const ws = String(msg.text || "").split(/[,;\n]+/).map((w) => norm(w)).filter((w) => w.length >= 3).flatMap((w) => w.split(" ").filter((x) => x.length >= 3).slice(0, 2)).map(stem);
    if (!ws.length) return ctx.reply("Kamida 3 harfli so'z yozing.");
    s.keywords = [...new Set([...seekerWords(s), ...ws])].slice(0, 15).join(",");
    await saveSeeker(ctx.db, ctx.userId, { keywords: s.keywords });
    await ctx.setState({ ...st, action: null });
    return wordsView(ctx, s, !!st.onboarding);
  },
  rz_prof: async (ctx, s, msg) => {
    const v = String(msg.text || "").trim();
    if (v.length < 3 || v.length > 80) return ctx.reply("3–80 belgi yozing.");
    await ctx.setState({ action: "rz_exp", resume: { prof: v } });
    return ctx.reply("📅 <b>2/5.</b> Tajribangiz qancha?", kb(EXPERIENCE.map((e, i) => [[e, `rze:${i}`]])));
  },
  rz_exp: (ctx) => ctx.reply("Tugmalardan birini tanlang."),
  rz_salary: async (ctx, s, msg, st) => {
    const v = String(msg.text || "").trim();
    const salary = v === "-" ? null : parseMoney(v);
    if (v !== "-" && !salary) return ctx.reply("Masalan <code>4 mln</code> yoki <code>4000000</code> deb yozing (farqi yo'q bo'lsa «-»).");
    return resumeStep(ctx, s, { ...st, resume: { ...st.resume, salary } }, "rz_about", null);
  },
  rz_about: async (ctx, s, msg, st) => {
    const v = String(msg.text || "").trim().slice(0, 500);
    return resumeStep(ctx, s, { ...st, resume: { ...st.resume, about: v } }, "rz_phone", null);
  },
  rz_phone: async (ctx, s, msg, st) => {
    const phone = msg.contact?.phone_number || (/^\+?\d[\d\s()-]{8,16}$/.test(String(msg.text || "").trim()) ? String(msg.text).trim() : null);
    if (!phone && msg.text !== "⏭ O'tkazib yuborish") return ctx.reply("Raqamingizni yuboring yoki «⏭ O'tkazib yuborish» ni bosing.");
    const r = { ...st.resume, phone, at: now() };
    await saveSeeker(ctx.db, ctx.userId, { resume: JSON.stringify(r) });
    await ctx.setState(null);
    await ctx.reply("✅ Rezyume saqlandi.", MENU);
    return resumeView(ctx, { ...s, resume: JSON.stringify(r) });
  },
};

async function resumeAsk(ctx, action, text, extra = {}) {
  await ctx.setState({ action, ...extra });
  return ctx.reply(text + "\n\n<i>Bekor qilish: /start</i>");
}

async function resumeStep(ctx, s, st, next) {
  if (next === "rz_about") {
    await ctx.setState({ action: "rz_about", resume: st.resume });
    return ctx.reply("📝 <b>4/5.</b> O'zingiz haqingizda qisqacha (ma'lumotingiz, ko'nikmalaringiz, qaysi tumanda yashaysiz). Xohlamasangiz «-» yozing.");
  }
  await ctx.setState({ action: "rz_phone", resume: st.resume });
  return ctx.reply("📞 <b>5/5.</b> Telefon raqamingiz (ixtiyoriy).", {
    keyboard: [[{ text: "📱 Raqamni yuborish", request_contact: true }], [{ text: "⏭ O'tkazib yuborish" }]], resize_keyboard: true, one_time_keyboard: true,
  });
}

async function resumeView(ctx, s) {
  const r = s.resume ? JSON.parse(s.resume) : null;
  if (!r) {
    return ctx.show(["📄 <b>Rezyume (ixtiyoriy)</b>", "",
      "Qisqa anketa: kasbingiz, tajribangiz, kutgan maoshingiz. U <b>hech qayerda e'lon qilinmaydi</b> — faqat sizga mos vakansiyalarni aniqroq tanlash uchun.",
      "To'ldirmasangiz ham bot to'liq ishlayveradi."].join("\n"), kb([[["✍️ To'ldirish", "rz"]]]));
  }
  return ctx.show(["📄 <b>Rezyumengiz</b>", "",
    `💼 ${esc(r.prof)}`, `📅 Tajriba: ${esc(r.exp || "—")}`, `💰 Kutilgan maosh: ${r.salary ? fmtSum(r.salary) : "—"}`,
    r.about && r.about !== "-" ? `📝 ${esc(r.about)}` : "", r.phone ? `📞 ${esc(r.phone)}` : "",
    "", "<i>Rezyume hech qayerda e'lon qilinmaydi.</i>"].filter((x) => x !== "").join("\n"),
  kb([[["🔔 Kasbimni xabarlar uchun qo'shish", "rzkw"]], [["✏️ Qayta to'ldirish", "rz"], ["🗑 O'chirish", "rzx"]]]));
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

// ------------------------------------------------------------------ qidiruv va vakansiya
async function doSearch(ctx, s, text, offset, allRegions = false) {
  if (!(await requireSubs(ctx, s))) return;
  const q = parseQuery(text);
  if (!q.regions.length && !allRegions) q.regions = seekerRegions(s).filter((r) => r !== "butun");
  if (!q.words.length && !q.regions.length) return ctx.reply("Kasb nomini yozing, masalan: <code>sotuvchi</code>", MENU);
  if (offset === 0) {
    await saveSeeker(ctx.db, ctx.userId, { last_query: text.slice(0, 200) });
    await logQuery(ctx.db, q.words);
  }
  const { rows, more } = await search(ctx.db, q, offset, 5);
  const where = q.regions.length ? q.regions.map(rname).join(", ") : "Butun O'zbekiston";
  if (!rows.length) {
    const extra = q.regions.length && !allRegions ? [[["🌐 Butun O'zbekiston bo'yicha", "sp:0:all"]]] : [];
    return ctx.reply(`🔎 «${esc(text)}» bo'yicha (${esc(where)}) oxirgi 7 kunda ${offset ? "boshqa " : ""}vakansiya topilmadi.\nBoshqa so'z bilan qidirib ko'ring (masalan, kasbning qisqaroq nomi).`, extra.length ? kb(extra) : MENU);
  }
  const nav = [];
  if (more) nav.push(["➡️ Yana", `sp:${offset + 5}${allRegions ? ":all" : ""}`]);
  const head = `🔎 <b>${esc(text)}</b> — ${esc(where)}, oxirgi 7 kun (${offset + 1}–${offset + rows.length})`;
  const m = await listMessage(ctx.app, rows, s, head, nav.length ? [nav] : []);
  return ctx.cb ? ctx.show(m.text, m.markup) : ctx.reply(m.text, m.markup);
}

async function showVacancy(ctx, s, postId) {
  if (!(await requireSubs(ctx, s))) return;
  const post = await ctx.db.one(`SELECT * FROM posts WHERE id=? AND data_json IS NOT NULL AND status IN ('queued','published','unrouted','expired','closed')`, postId);
  if (!post) return ctx.reply("Bu vakansiya topilmadi yoki o'chirilgan.", MENU);
  const m = await vacancyMessage(ctx.app, post, s);
  return ctx.reply(m.text, m.markup);
}

async function complain(ctx, s, postId) {
  const r = await ctx.db.run("INSERT OR IGNORE INTO complaints(post_id, user_id, at) VALUES(?,?,?)", postId, ctx.userId, now());
  await ctx.answer("Rahmat! Shikoyatingiz adminga yuborildi.", true);
  if (!r.changes) return;
  const n = (await ctx.db.one("SELECT COUNT(*) AS c FROM complaints WHERE post_id=?", postId)).c;
  if (n !== 1 && n !== 3) return;
  const post = await ctx.db.one("SELECT * FROM posts WHERE id=?", postId);
  if (!post?.data_json) return;
  const d = JSON.parse(post.data_json);
  const src = await ctx.db.one("SELECT username FROM sources WHERE id=?", post.source_id);
  const text = [`${n >= 3 ? "🚨" : "⚠️"} <b>Ish izlovchi shikoyati</b> (${n} ta) — post #${postId}`, "",
    `💼 ${esc(d.title || "")} · ${esc(rname(post.region))}`, `📞 ${esc((d.phones || []).join(", ") || "—")}`, `Manba: @${esc(src?.username || "?")}`,
    "", esc(String(post.raw_text || "").slice(0, 600))].join("\n");
  const markup = kb([[["🗑 Kanallardan olib tashlash", `cmp:rm:${postId}`]], [["🚫 Raqamni qora ro'yxatga", `cmp:bl:${postId}`]], [["✅ Hammasi joyida", `cmp:ok:${postId}`]]]);
  for (const id of ctx.app.admins()) {
    try { await ctx.app.bot.send(id, text, { reply_markup: markup }); } catch { /* */ }
  }
}

export { MENU };
