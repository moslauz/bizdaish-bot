// Admin panel: filtrlar, halollik, rad etilganlar, navbat, statistika, sozlamalar, bayramlar, zaxira admin.
import * as F from "../filters.js";
import { now } from "../db.js";
import { render } from "../formatter.js";
import { HOLIDAYS } from "../jobs.js";
import { REASONS } from "../processor.js";
import { localDayStart, localNow } from "../publisher.js";
import { rname } from "../regions.js";
import { back, esc, fmtNum, kb, mainMenu, on, onCommand, onInput, parseIntIn, toHtml } from "./core.js";

const WORDLIST_NAMES = { stop: "🛑 Stop-so'zlar", scam: "🕵️ Firibgarlik belgilari", halal: "🕌 Halollik so'zlari" };
const fmtDate = (iso) => iso.split("-").reverse().join(".");
const fmtTs = (ts) => { const t = localNow(ts); return `${String(t.d).padStart(2, "0")}.${String(t.mo).padStart(2, "0")} ${t.hm}`; };

// ======================================================================= filtrlar
async function filtersMenu(ctx) {
  const { db } = ctx;
  const bl = await db.one("SELECT COUNT(*) AS c FROM blacklist");
  await ctx.show([
    "🧹 <b>Filtrlar</b>", "",
    `Takrorlanishni tekshirish: <b>${db.get("dup_days")} kun</b>`,
    `Minimal matn uzunligi: <b>${db.get("min_text_len")} belgi</b>`,
    `Aloqa ma'lumoti majburiy: <b>${db.get("require_contact") ? "ha" : "yo'q"}</b>`,
    `Qora ro'yxat: <b>${bl.c} ta</b>`,
    "", "Shubhali postlar avtomatik rad etiladi va 🚫 Rad etilganlar bo'limiga tushadi.",
  ].join("\n"), kb([
    [["🛑 Stop-so'zlar", "wl:stop"], ["🕵️ Firibgarlik", "wl:scam"]],
    [["⛔ Qora ro'yxat", "bl"]],
    [["♻️ Takror (kun)", "set:dup_days"], ["📏 Min. uzunlik", "set:min_text_len"]],
    [["📞 Aloqa majburiy: " + (db.get("require_contact") ? "✅" : "❌"), "tg:require_contact"]],
    [["🧭 Viloyatni AI aniqlaydi: " + (db.get("ai_region") ? "✅" : "❌"), "tg:ai_region"]],
    [["📝 Asl matn saqlanadi: " + (db.get("keep_original") ? "✅" : "❌ (shablon)"), "tg:keep_original"]],
    back(),
  ]));
}
on("fl", filtersMenu);

async function wordlistView(ctx, [kind]) {
  if (!WORDLIST_NAMES[kind]) return;
  const words = await ctx.db.words(kind);
  let body = words.map(esc).join(", ") || "—";
  if (body.length > 3500) body = body.slice(0, 3500) + " …";
  await ctx.show(`${WORDLIST_NAMES[kind]} (${words.length} ta)\n\n${body}\n\n`
    + "<i>So'z boshi bo'yicha qidiriladi (qo'shimchalar bilan). Faqat to'liq so'z kerak bo'lsa, "
    + "oxiriga <code>=</code> belgisini qo'shing: <code>vino=</code></i>",
  kb([[["➕ Qo'shish", `wla:${kind}`], ["➖ O'chirish", `wld:${kind}`]], back(kind === "halal" ? "hl" : "fl")]));
}
on("wl:", wordlistView);
for (const op of ["wla", "wld"]) {
  on(op + ":", (ctx, [kind]) => ctx.ask("wordlist",
    `${WORDLIST_NAMES[kind]}: ${op === "wla" ? "qo'shiladigan" : "o'chiriladigan"} so'zlarni yuboring (vergul yoki yangi qator bilan).`, { kind, op }));
}
onInput("wordlist", async (ctx, data, msg) => {
  if (!WORDLIST_NAMES[data.kind]) return ctx.clearState();
  const items = (msg.text || "").split(/[,\n]/).map((w) => w.trim().toLowerCase()).filter(Boolean)
    .map((w) => (w.endsWith("=") ? w.slice(0, -1).trim() + " " : w));
  await ctx.db.batch(items.map((w) => (data.op === "wla"
    ? ["INSERT OR IGNORE INTO wordlists(kind, word) VALUES(?,?)", data.kind, w]
    : ["DELETE FROM wordlists WHERE kind=? AND TRIM(word)=TRIM(?)", data.kind, w])));
  await ctx.clearState();
  await ctx.reply(`✅ ${items.length} ta so'z ${data.op === "wla" ? "qo'shildi" : "o'chirildi"}.`, kb([[["⬅️ Ro'yxatga qaytish", `wl:${data.kind}`]]]));
});

on("bl", async (ctx) => {
  const rows = await ctx.db.all("SELECT value FROM blacklist ORDER BY added_at DESC LIMIT 100");
  const body = rows.map((r) => (/^\d+$/.test(r.value) ? "+998" + r.value : esc(r.value))).join("\n") || "—";
  await ctx.show(`⛔ <b>Qora ro'yxat</b>\n\n${body}`, kb([[["➕ Qo'shish", "bla"], ["➖ O'chirish", "bld"]], back("fl")]));
});
for (const op of ["bla", "bld"]) {
  on(op, (ctx) => ctx.ask("blacklist", "Telefon raqam(lar) yoki @username(lar)ni yuboring (har biri yangi qatorda).", { op }));
}
const usernamesIn = (text) => [...String(text).matchAll(F.USERNAME_RE)].map((m) => "@" + m[1].toLowerCase());
async function addBlacklist(db, text) {
  const vals = [...F.extractPhones(text).map((p) => [p, "phone"]), ...usernamesIn(text).map((u) => [u, "username"])];
  await db.batch(vals.map(([v, k]) => ["INSERT OR IGNORE INTO blacklist(value, kind, added_at) VALUES(?,?,?)", v, k, now()]));
  return vals.length;
}
onInput("blacklist", async (ctx, data, msg) => {
  const text = msg.text || "";
  let n;
  if (data.op === "bla") n = await addBlacklist(ctx.db, text);
  else {
    const values = [...F.extractPhones(text), ...usernamesIn(text)];
    await ctx.db.batch(values.map((v) => ["DELETE FROM blacklist WHERE value=?", v]));
    n = values.length;
  }
  await ctx.clearState();
  await ctx.reply(`✅ ${n} ta yozuv yangilandi.`, kb([[["⬅️ Qora ro'yxat", "bl"]]]));
});

// ======================================================================= halollik
on("hl", (ctx) => ctx.show("🕌 <b>Halollik filtri</b>\n\nQoida: <b>shubha bo'lsa — rad etiladi.</b>\n\n"
  + "Bloklanadigan toifalar: spirtli ichimlik, qimor va tikish, cho'chqa go'shti, tungi klub va hostes, "
  + "fol va sehr, foizli kredit, banklar va mikromoliya, tamaki/vape/nos, musiqali restoran va to'yxona, "
  + "sug'urta, konsert va musiqa, reklamada ayollar surati.\n\n"
  + "Tekshiruv 2 bosqichda: avval quyidagi so'zlar ro'yxati, keyin AI. AI ishlamay qolsa, postlar tekshiruvsiz chiqmaydi — kutib turadi. "
  + "Filtr vakansiyalarga ham, reklamaga ham qo'llanadi.", kb([[["📝 So'zlar ro'yxati", "wl:halal"]], back()])));

// ======================================================================= rad etilganlar
async function rejectedList(ctx, [page = "0"] = []) {
  page = Number(page);
  const rows = await ctx.db.all("SELECT id, reject_reason, raw_text FROM posts WHERE status='rejected' ORDER BY id DESC LIMIT 10 OFFSET ?", page * 10);
  const total = (await ctx.db.one("SELECT COUNT(*) AS c FROM posts WHERE status='rejected'")).c;
  const lines = [`🚫 <b>Rad etilganlar</b> (${total} ta, ${ctx.db.get("rejected_ttl_days")} kun saqlanadi)`, ""];
  const buttons = [];
  for (const r of rows) {
    const first = F.firstLine(r.raw_text || "").slice(0, 40);
    lines.push(`#${r.id} · ${REASONS[r.reject_reason] || r.reject_reason} · ${esc(first)}`);
    buttons.push([[`#${r.id} ${first.slice(0, 30)}`, `rjv:${r.id}`]]);
  }
  const nav = [];
  if (page > 0) nav.push(["⬅️", `rj:${page - 1}`]);
  if ((page + 1) * 10 < total) nav.push(["➡️", `rj:${page + 1}`]);
  await ctx.show(lines.join("\n"), kb([...buttons, nav, back()]));
}
on("rj", (ctx) => rejectedList(ctx));
on("rj:", rejectedList);

on("rjv:", async (ctx, [pid]) => {
  const p = await ctx.db.one("SELECT * FROM posts WHERE id=?", Number(pid));
  if (!p) return ctx.answer("Topilmadi");
  const src = await ctx.db.one("SELECT title, username FROM sources WHERE id=?", p.source_id);
  const text = `🚫 <b>Post #${p.id}</b> · ${fmtTs(p.created_at)}\nManba: ${src ? esc(src.title || "@" + src.username) : "—"} (${rname(p.region)})`
    + (src ? `\nAsl post: https://t.me/${src.username}/${p.source_msg_id}` : "")
    + `\nSabab: <b>${REASONS[p.reject_reason] || p.reject_reason}</b>` + (p.reject_detail ? ` — ${esc(p.reject_detail)}` : "")
    + `\n\n${esc((p.raw_text || "").slice(0, 2500))}`;
  await ctx.show(text, kb([[["♻️ Tiklash va joylash", `rjr:${p.id}`]], [["🚫 Kontaktlarni qora ro'yxatga", `rjb:${p.id}`]], back("rj")]));
});
on("rjr:", async (ctx, [pid]) => {
  await ctx.answer("Qayta ishlanmoqda…");
  const res = await ctx.app.processor.restore(Number(pid));
  await ctx.reply(res, kb([back("rj")]));
});
on("rjb:", async (ctx, [pid]) => {
  const p = await ctx.db.one("SELECT raw_text FROM posts WHERE id=?", Number(pid));
  let text = p?.raw_text || "";
  for (const u of await ctx.db.sourceUsernames()) text = text.replace(new RegExp("@" + u + "\\b", "gi"), "");
  const n = await addBlacklist(ctx.db, text);
  await ctx.answer(`${n} ta kontakt qora ro'yxatga qo'shildi`, true);
});

// ======================================================================= navbat
async function queueView(ctx) {
  const per = await ctx.db.all("SELECT c.title, COUNT(q.id) AS n FROM channels c LEFT JOIN queue q ON q.channel_id=c.chat_id GROUP BY c.chat_id ORDER BY n DESC");
  const nxt = await ctx.db.all("SELECT DISTINCT p.id, p.raw_text, p.data_json, p.region FROM queue q JOIN posts p ON p.id=q.post_id ORDER BY q.priority DESC, q.id LIMIT 10");
  const pause = ctx.app.publisher.pauseReason();
  const waiting = await ctx.db.one("SELECT COUNT(*) AS c FROM posts WHERE status='new'");
  const lines = ["📋 <b>Navbat</b>" + (pause ? ` — ⏸ ${pause}` : ""), ""];
  lines.push(...(per.length ? per.map((r) => `• ${esc(r.title)}: ${r.n}`) : ["—"]));
  if (waiting.c) lines.push("", `🔎 AI tekshiruvini kutayotgan: ${waiting.c} ta`);
  lines.push("", "<b>Navbatdagi postlar:</b>");
  const buttons = nxt.map((p) => {
    const title = (p.data_json ? JSON.parse(p.data_json).title : "") || F.firstLine(p.raw_text || "");
    return [[`#${p.id} ${rname(p.region)}: ${String(title).slice(0, 28)}`, `qv:${p.id}`]];
  });
  await ctx.show(lines.join("\n"), kb([...buttons, back()]));
}
on("q", queueView);
on("qv:", async (ctx, [pid]) => {
  const p = await ctx.db.one("SELECT * FROM posts WHERE id=?", Number(pid));
  if (!p || !p.data_json) return ctx.answer("Topilmadi");
  const data = JSON.parse(p.data_json);
  const preview = render(data, p.region, ctx.db.get("signature") || "", { salaryTag: data.salary_tag });
  await ctx.show(`👁 <b>Post #${p.id}</b> (oldindan ko'rish)\n\n${preview}`,
    kb([[["⚡ Darhol joylash", `qn:${p.id}`], ["🗑 Navbatdan olish", `qd:${p.id}`]], back("q")]));
});
on("qn:", async (ctx, [pid]) => {
  await ctx.db.batch([
    ["UPDATE queue SET priority=100 WHERE post_id=?", Number(pid)],
    ["UPDATE channels SET last_post_at=NULL WHERE chat_id IN (SELECT channel_id FROM queue WHERE post_id=?)", Number(pid)],
  ]);
  await ctx.answer("Navbat boshiga qo'yildi", true);
  await queueView(ctx);
});
on("qd:", async (ctx, [pid]) => {
  await ctx.db.batch([
    ["DELETE FROM queue WHERE post_id=?", Number(pid)],
    ["UPDATE posts SET status='rejected', reject_reason='manual' WHERE id=? AND status='queued'", Number(pid)],
  ]);
  await ctx.answer("Navbatdan olindi");
  await queueView(ctx);
});

// ======================================================================= statistika
on("st", async (ctx) => {
  await ctx.show(await ctx.app.jobs.statsText(localDayStart(), "Bugungi statistika"), kb([
    [["📅 7 kun", "st7"], ["📅 30 kun", "st30"]],
    [["💼 Kasblar va viloyatlar", "stp"], ["🏆 Hamkorlar reytingi", "sts"]],
    [["👥 Obunachilar", "stu"]], back()]));
});
for (const days of [7, 30]) on(`st${days}`, async (ctx) => ctx.show(await ctx.app.jobs.statsText(now() - days * 86400, `Oxirgi ${days} kun`), kb([back("st")])));
on("stp", async (ctx) => {
  const since = now() - 30 * 86400;
  const prof = await ctx.db.all("SELECT profession, COUNT(*) AS n, ROUND(AVG(views)) AS v FROM publications WHERE published_at>=? AND profession<>'' GROUP BY profession ORDER BY v DESC LIMIT 15", since);
  const reg = await ctx.db.all("SELECT region, COUNT(*) AS n, ROUND(AVG(views)) AS v FROM publications WHERE published_at>=? GROUP BY region ORDER BY v DESC", since);
  const lines = ["💼 <b>Eng ko'p ko'rilgan kasblar</b> (30 kun, o'rtacha 👁)", ""];
  lines.push(...(prof.length ? prof.map((r) => `• ${esc(r.profession)}: 👁 ${r.v || 0} (${r.n} post)`) : ["—"]));
  lines.push("", "🗺 <b>Viloyatlar</b> (o'rtacha 👁)", "");
  lines.push(...(reg.length ? reg.map((r) => `• ${rname(r.region)}: 👁 ${r.v || 0} (${r.n} post)`) : ["—"]));
  lines.push("", "<i>Ko'rishlar soni har 6 soatda ochiq kanallaringizdan yangilanadi.</i>");
  await ctx.show(lines.join("\n"), kb([back("st")]));
});
on("sts", async (ctx) => {
  const rows = await ctx.db.all(
    "SELECT s.title, s.username, COUNT(DISTINCT p.id) AS recv, COUNT(DISTINCT CASE WHEN p.status IN ('published','closed') THEN p.id END) AS pub, "
    + "ROUND(AVG(pb.views)) AS v FROM sources s LEFT JOIN posts p ON p.source_id=s.id AND p.created_at>=? "
    + "LEFT JOIN publications pb ON pb.post_id=p.id GROUP BY s.id ORDER BY pub DESC, v DESC LIMIT 25", now() - 30 * 86400);
  const lines = ["🏆 <b>Hamkorlar reytingi</b> (30 kun)", "", "📥 kelgan · ✅ joylangan · 👁 o'rtacha ko'rish", ""];
  rows.forEach((r, i) => lines.push(`${i + 1}. ${esc(r.title || "@" + r.username)}: 📥 ${r.recv} · ✅ ${r.pub} · 👁 ${r.v || 0}`));
  await ctx.show(lines.join("\n"), kb([back("st")]));
});
on("stu", async (ctx) => {
  await ctx.answer("Hisoblanmoqda…");
  const chans = await ctx.db.all("SELECT chat_id, title FROM channels WHERE active=1 LIMIT 30");
  // har kuni yoziladigan tarixdan 7 kun oldingi qiymat (ertalabki hisobot to'playdi)
  const hist = ctx.db.get("own_subs") || {};
  const days = Object.keys(hist).sort();
  const weekAgo = hist[days[Math.max(0, days.length - 8)]] || (ctx.db.get("subs_history") || {}).week_ago || {};
  const lines = ["👥 <b>Obunachilar</b>", ""];
  let total = 0;
  for (const c of chans) {
    let n = 0;
    try { n = await ctx.bot.call("getChatMemberCount", { chat_id: c.chat_id }); } catch { /* */ }
    total += n;
    const diff = n - (weekAgo[c.chat_id] ?? n);
    lines.push(`• ${esc(c.title || "")}: ${fmtNum(n)}` + (diff ? ` (${diff > 0 ? "+" : ""}${diff} hafta)` : ""));
  }
  lines.push("", `Jami: <b>${fmtNum(total)}</b>`);
  await ctx.show(lines.join("\n"), kb([back("st")]));
});

// ======================================================================= sozlamalar
export const SETTING_INPUTS = {
  dup_days: ["Takrorlanish necha kun ichida tekshirilsin?", 1, 60],
  min_text_len: ["Minimal matn uzunligi (belgi)?", 0, 1000],
  interval_region_sec: ["Viloyat kanallari uchun interval (soniya)?", 20, 86400],
  interval_general_sec: ["Umumiy kanal uchun interval (soniya)?", 20, 86400],
  poll_interval_sec: ["Hamkor kanallar necha soniyada bir tekshirilsin? (tavsiya: 120)", 60, 3600],
  queue_ttl_hours: ["Navbatdagi post necha soatdan keyin eskirgan hisoblansin?", 1, 168],
  silent_source_days: ["Manba necha kun jim bo'lsa ogohlantirilsin?", 1, 60],
  ads_daily_limit: ["Bitta kanalda kuniga nechta reklama bo'lishi mumkin?", 1, 20],
  ads_gap_minutes: ["Reklamalar orasida kamida necha daqiqa bo'lsin?", 0, 1440],
  ad_price_per_1000: ["1000 obunachi uchun reklama narxi (so'm)?", 0, 100_000_000],
};
const TIME_INPUTS = {
  night: ["🌙 Tungi tanaffus oralig'ini yuboring, masalan: <code>00:00-07:00</code>", "night_start", "night_end"],
  juma: ["🕌 Juma tanaffusi oralig'ini yuboring, masalan: <code>12:00-13:30</code>", "juma_start", "juma_end"],
  holiday: ["🎉 Tabrik vaqtini yuboring, masalan: <code>07:00</code>", "holiday_post_time"],
  report: ["📊 Kunlik hisobot vaqtini yuboring, masalan: <code>23:30</code>", "report_time"],
};

async function settingsMenu(ctx) {
  const { db } = ctx;
  await ctx.app.ai.load();
  await ctx.show([
    "⚙️ <b>Sozlamalar</b>", "",
    `Holat: ${db.get("paused") ? "⏸ TO'XTATILGAN" : "▶️ ishlayapti"}`,
    `AI: ${db.get("ai_enabled") ? "✅" : "❌"} (${esc(ctx.app.ai.label)})`,
    `Interval: viloyat ${db.get("interval_region_sec")} s, umumiy ${db.get("interval_general_sec")} s`
      + (db.get("smart_hours") !== false ? " <i>(faol soatlarda tezroq, sokin soatlarda sekinroq)</i>" : ""),
    `Manbalarni tekshirish: har ${db.get("poll_interval_sec")} s`,
    `🌙 Tungi tanaffus: ${db.get("night_start")}–${db.get("night_end")}`,
    `🕌 Juma tanaffusi: ${db.get("juma_enabled") ? "✅" : "❌"} ${db.get("juma_start")}–${db.get("juma_end")}`,
    `Navbat muddati: ${db.get("queue_ttl_hours")} soat`,
    `Kunlik hisobot: ${db.get("report_time")}`,
    `Dollar kursi: ${db.get("usd_rate")} so'm`,
    `Imzo: ${db.get("signature") ? "bor" : "❌ yo'q"} · Surat: ${db.get("image_file_id") ? "bor" : "❌ yo'q"}`,
  ].join("\n"), kb([
    [[db.get("paused") ? "▶️ Yoqish" : "⏸ To'xtatish", "tg:paused"], ["🩺 Holat", "status"]],
    [["✍️ Umumiy imzo", "ses"], ["🖼 Standart surat", "sei"]],
    [["🔘 Tugmalar", "seb"], ["🤖 AI xizmatlari", "ai"]],
    [["🤖 AI tekshiruvi: " + (db.get("ai_enabled") ? "✅" : "❌"), "tg:ai_enabled"]],
    [["⏱ Interval (viloyat)", "set:interval_region_sec"], ["⏱ Interval (umumiy)", "set:interval_general_sec"]],
    [["⏰ Faol soatlarga moslash: " + (db.get("smart_hours") !== false ? "✅" : "❌"), "tg:smart_hours"]],
    [["📋 Kun yakuni ro'yxatlari: " + (db.get("day_lists") !== false ? "✅" : "❌"), "tg:day_lists"], ["📈 Avto-limit: " + (db.get("auto_limit") !== false ? "✅" : "❌"), "tg:auto_limit"]],
    [["📢 Kanallar o'zaro reklamasi (chorshanba): " + (db.get("cross_promo") !== false ? "✅" : "❌"), "tg:cross_promo"]],
    [["🌙 Tungi tanaffus", "tm:night"], ["🕌 Juma vaqti", "tm:juma"]],
    [["🕌 Juma tanaffusi: " + (db.get("juma_enabled") ? "✅" : "❌"), "tg:juma_enabled"]],
    [["🎉 Bayramlar", "hol"], ["📡 Tekshirish oralig'i", "set:poll_interval_sec"]],
    [["⌛ Navbat muddati", "set:queue_ttl_hours"], ["🔕 Jim manba (kun)", "set:silent_source_days"]],
    [["📊 Hisobot vaqti", "tm:report"], ["🔐 Zaxira admin", "emg"]],
    back(),
  ]));
}
on("se", settingsMenu);

const TOGGLE_BACK = { require_contact: filtersMenu, ai_region: filtersMenu, keep_original: filtersMenu, holidays_enabled: (c) => holidaysMenu(c) };
const TOGGLES = new Set(["smart_hours", "day_lists", "auto_limit", "cross_promo", "paused", "require_contact", "ai_region", "keep_original", "holidays_enabled", "juma_enabled", "ai_enabled"]);
on("tg:", async (ctx, [key]) => {
  if (!TOGGLES.has(key)) return ctx.answer();
  if (key === "ai_enabled" && ctx.db.get("ai_enabled")) {
    return ctx.show("⚠️ AI tekshiruvi o'chirilsa, postlar faqat kalit so'zlar bilan tekshirilib, AIsiz joylanadi "
      + "(halollikni AI tekshirmaydi). Rostdan o'chirilsinmi?", kb([[["✅ Ha, o'chirish", "aioff"], ["❌ Yo'q", "se"]]]));
  }
  await ctx.db.set(key, !ctx.db.get(key));
  await (TOGGLE_BACK[key] || settingsMenu)(ctx);
});
on("aioff", async (ctx) => { await ctx.db.set("ai_enabled", false); await settingsMenu(ctx); });

on("set:", async (ctx, [key]) => {
  if (!SETTING_INPUTS[key]) return ctx.answer();
  await ctx.ask("setting", `${SETTING_INPUTS[key][0]}\nHozirgi qiymat: <b>${ctx.db.get(key)}</b>`, { key });
});
onInput("setting", async (ctx, data, msg) => {
  const [, lo, hi] = SETTING_INPUTS[data.key];
  await ctx.db.set(data.key, parseIntIn(msg.text, lo, hi));
  await ctx.clearState();
  const to = ["dup_days", "min_text_len"].includes(data.key) ? "fl" : data.key.startsWith("ad") ? "adp" : "se";
  await ctx.reply("✅ Saqlandi.", kb([back(to)]));
});

on("tm:", (ctx, [key]) => (TIME_INPUTS[key] ? ctx.ask("time_range", TIME_INPUTS[key][0], { key }) : ctx.answer()));
onInput("time_range", async (ctx, data, msg) => {
  const [, k1, k2] = TIME_INPUTS[data.key];
  const hm = (h, m) => `${String(Number(h)).padStart(2, "0")}:${m}`;
  if (!k2) {
    const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(msg.text || "");
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return ctx.reply("Format: <code>07:00</code>");
    await ctx.db.set(k1, hm(m[1], m[2]));
  } else {
    const m = /^\s*(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})\s*$/.exec(msg.text || "");
    if (!m || Number(m[1]) > 23 || Number(m[3]) > 23 || Number(m[2]) > 59 || Number(m[4]) > 59) return ctx.reply("Format: <code>00:00-07:00</code>");
    await ctx.db.set(k1, hm(m[1], m[2]));
    await ctx.db.set(k2, hm(m[3], m[4]));
  }
  await ctx.clearState();
  await ctx.reply("✅ Saqlandi.", kb([back(data.key === "holiday" ? "hol" : "se")]));
});

on("ses", (ctx) => ctx.ask("signature", `✍️ Umumiy imzo matnini yuboring (havola va qalin yozuv mumkin).\nImzosiz: <code>-</code>\n\nHozirgi:\n${ctx.db.get("signature") || "—"}`));
onInput("signature", async (ctx, data, msg) => {
  await ctx.db.set("signature", (msg.text || "").trim() === "-" ? "" : toHtml(msg.text, msg.entities));
  await ctx.clearState();
  await ctx.reply("✅ Imzo saqlandi.", kb([back("se")]));
});

async function saveImage(ctx, msg, key, to) {
  if ((msg.text || "").trim() === "-") await ctx.db.set(key, null);
  else if (msg.photo) await ctx.db.set(key, msg.photo[msg.photo.length - 1].file_id);
  else return ctx.reply("Rasm yuboring (fayl emas, rasm sifatida).");
  await ctx.clearState();
  await ctx.reply("✅ Saqlandi.", kb([back(to)]));
}
on("sei", (ctx) => ctx.ask("image", "🖼 Standart suratni yuboring (rasm sifatida). Har bir post shu surat bilan chiqadi.\nSuratsiz (faqat matn) rejimi uchun: <code>-</code>"));
onInput("image", (ctx, data, msg) => saveImage(ctx, msg, "image_file_id", "se"));

// --------------------------------------------------------------------- tugmalar
// Post ostida uchta qat'iy tugma: ↗️ Ulashish (avtomatik), 📢 Boshqa viloyatlar, 📝 E'lon berish.
const BTN_SHARE = "↗️ Ulashish", BTN_REGIONS = "📢 Boshqa viloyatlar", BTN_AD = "📝 E'lon berish";

export function readButtons(db) {
  const all = (db.get("buttons") || []).flat();
  const find = (re) => all.find((b) => re.test(b.text || ""));
  return {
    share: all.some((b) => b.url === "{share}"),
    regions: find(/viloyat/i)?.url || "",
    ad: find(/e.?lon/i)?.url || "",
  };
}

export async function writeButtons(db, { share, regions, ad }) {
  const rows = [];
  if (share) rows.push([{ text: BTN_SHARE, url: "{share}" }]);
  const second = [];
  if (regions) second.push({ text: BTN_REGIONS, url: regions });
  if (ad) second.push({ text: BTN_AD, url: ad });
  if (second.length) rows.push(second);
  await db.set("buttons", rows);
}

/** "@user", "t.me/x", "https://..." -> to'liq havola; "-" -> ""; yaroqsiz -> null. */
export function normLink(text) {
  const t = String(text || "").trim();
  if (t === "-") return "";
  let m = /^@([A-Za-z][\w]{3,31})$/.exec(t);
  if (m) return "https://t.me/" + m[1];
  if (/^(?:t|telegram)\.me\/\S+$/i.test(t)) return "https://" + t;
  if (/^https?:\/\/[^\s]+\.[^\s]+$/i.test(t)) return t;
  return null;
}

const signatureFolder = (db) => (/https:\/\/t\.me\/addlist\/[\w-]+/.exec(db.get("signature") || "") || [])[0] || "";

async function buttonsView(ctx) {
  if ((await ctx.state())?.action === "btn_url") await ctx.clearState();
  const b = readButtons(ctx.db);
  const show = (u) => (u ? esc(u) : "❗ havola yo'q — tugma ko'rinmaydi");
  await ctx.show([
    "🔘 <b>Post ostidagi tugmalar</b>", "",
    `${BTN_SHARE}: ${b.share ? "✅ yoqilgan (post havolasi o'zi qo'yiladi)" : "❌ o'chirilgan"}`,
    `${BTN_REGIONS}: ${show(b.regions)}`,
    `${BTN_AD}: ${show(b.ad)}`,
  ].join("\n"), kb([
    [[`${BTN_SHARE}: ${b.share ? "✅" : "❌"}`, "sbs"]],
    [["✏️ " + BTN_REGIONS, "sbr"]],
    [["✏️ " + BTN_AD, "sba"]],
    back("se"),
  ]));
}
on("seb", buttonsView);
on("sbs", async (ctx) => {
  const b = readButtons(ctx.db);
  await writeButtons(ctx.db, { ...b, share: !b.share });
  await buttonsView(ctx);
});

on("sbr", async (ctx) => {
  const rows = [];
  const folder = signatureFolder(ctx.db);
  if (folder) rows.push([["📁 Imzodagi kanallar jildi", "sbq:f"]]);
  const g = ctx.db.get("general_channel_id");
  const gc = g ? await ctx.db.one("SELECT username, title FROM channels WHERE chat_id=?", g) : null;
  if (gc?.username) rows.push([[`🌐 ${String(gc.title).slice(0, 30)}`, "sbq:g"]]);
  rows.push([["🚫 Tugmani olib tashlash", "sbq:x"]], back("seb"));
  await ctx.setState({ action: "btn_url", which: "regions" });
  await ctx.show(`✏️ <b>${BTN_REGIONS}</b>\n\nPastdan tanlang yoki havola yuboring: kanallar jildi (t.me/addlist/...) yoki kanal @username'i.`, kb(rows));
});
on("sba", async (ctx) => {
  const rows = [];
  const admin = ctx.db.get("admin_id");
  let me = null;
  try { me = admin ? await ctx.bot.call("getChat", { chat_id: admin }) : null; } catch { /* */ }
  if (me?.username) rows.push([[`👤 Mening profilim (@${me.username})`, `sbq:p:${me.username}`]]);
  rows.push([["🚫 Tugmani olib tashlash", "sbq:x"]], back("seb"));
  await ctx.setState({ action: "btn_url", which: "ad" });
  await ctx.show(`✏️ <b>${BTN_AD}</b>\n\nE'lon beruvchilar kimga yozsin? Pastdan tanlang yoki @username / havola yuboring.`, kb(rows));
});
on("sbq:", async (ctx, [kind, arg]) => {
  const st = (await ctx.state()) || {};
  if (st.action !== "btn_url") return buttonsView(ctx);
  let url = "";
  if (kind === "f") url = signatureFolder(ctx.db);
  else if (kind === "g") {
    const gc = await ctx.db.one("SELECT username FROM channels WHERE chat_id=?", ctx.db.get("general_channel_id"));
    url = gc?.username ? "https://t.me/" + gc.username : "";
  } else if (kind === "p") url = "https://t.me/" + arg;
  await writeButtons(ctx.db, { ...readButtons(ctx.db), [st.which]: url });
  await ctx.clearState();
  await ctx.answer(url ? "Saqlandi" : "Olib tashlandi");
  await buttonsView(ctx);
});
onInput("btn_url", async (ctx, data, msg) => {
  const url = normLink(msg.text);
  if (url == null) return ctx.reply("Havola tushunilmadi. Masalan: <code>@bizdaishuz</code> yoki <code>https://t.me/addlist/...</code>");
  await writeButtons(ctx.db, { ...readButtons(ctx.db), [data.which]: url });
  await ctx.clearState();
  await ctx.reply(url ? "✅ Saqlandi." : "✅ Tugma olib tashlandi.", kb([[["🔘 Tugmalar", "seb"]]]));
});

export function parseButtons(text, sep = ";;") {
  const rows = [];
  for (const line of String(text || "").split("\n")) {
    const row = [];
    for (const part of line.split(sep)) {
      const i = part.indexOf("|");
      if (i < 0) continue;
      const t = part.slice(0, i).trim();
      let u = part.slice(i + 1).trim();
      if (u && u !== "{share}" && !/^(https?:\/\/|tg:\/\/)/.test(u)) u = "https://" + u;
      if (t) row.push({ text: t.slice(0, 40), url: u });
    }
    if (row.length) rows.push(row);
  }
  return rows;
}

// --------------------------------------------------------------------- bayramlar
async function holidaysMenu(ctx) {
  const rows = await ctx.db.all("SELECT * FROM holidays WHERE posted=0 ORDER BY date");
  const lines = ["🎉 <b>Bayram tabriklari</b>: " + (ctx.db.get("holidays_enabled") ? "✅ yoqilgan" : "❌ o'chirilgan"),
    `Tabrik vaqti: ${ctx.db.get("holiday_post_time")}`, "", "<b>Yaqin bayramlar:</b>"];
  lines.push(...(rows.length ? rows.map((r) => `• ${HOLIDAYS[r.key][0]}: ${fmtDate(r.date)}${r.confirmed ? " ✅" : ""}`) : ["— (60 kun ichida yo'q)"]));
  lines.push("", "<i>Bayram kuni vakansiyalar tabrik chiqquncha to'xtab turadi.</i>");
  const buttons = Object.entries(HOLIDAYS).map(([key, [name]]) => [["✏️ " + name, `het:${key}`]]);
  buttons.push([["🖼 Tabrik surati", "hei"], ["🕒 Tabrik vaqti", "tm:holiday"]]);
  buttons.push([["Tabriklar: " + (ctx.db.get("holidays_enabled") ? "✅" : "❌"), "tg:holidays_enabled"]]);
  for (const r of rows) buttons.push([[`📅 ${HOLIDAYS[r.key][0]} sanasi`, `hed:${r.key}:${r.year}`]]);
  await ctx.show(lines.join("\n"), kb([...buttons, back("se")]));
}
on("hol", holidaysMenu);
on("het:", (ctx, [key]) => ctx.ask("holiday_text", `Tabrik matnini yuboring.\n\nHozirgi:\n${(ctx.db.get("holiday_texts") || {})[key] || ""}`, { key }));
onInput("holiday_text", async (ctx, data, msg) => {
  if (!HOLIDAYS[data.key]) return ctx.clearState();
  const texts = { ...(ctx.db.get("holiday_texts") || {}) };
  texts[data.key] = toHtml(msg.text, msg.entities);
  await ctx.db.set("holiday_texts", texts);
  await ctx.clearState();
  await ctx.reply("✅ Saqlandi.", kb([back("hol")]));
});
on("hei", (ctx) => ctx.ask("holiday_image", "Bayram tabrigi uchun rasm yuboring. Standart suratni ishlatish uchun: <code>-</code>"));
onInput("holiday_image", (ctx, data, msg) => saveImage(ctx, msg, "holiday_image_file_id", "hol"));
on("hok:", async (ctx, [key, year]) => {
  await ctx.db.run("UPDATE holidays SET confirmed=1 WHERE key=? AND year=?", key, Number(year));
  await ctx.answer("Tasdiqlandi ✅");
  try { await ctx.bot.call("editMessageReplyMarkup", { chat_id: ctx.chatId, message_id: ctx.msg.message_id }); } catch { /* */ }
});
on("hed:", (ctx, [key, year]) => ctx.ask("holiday_date", "📅 To'g'ri sanani yuboring, masalan: <code>20.03.2026</code>", { key, year: Number(year) }));
onInput("holiday_date", async (ctx, data, msg) => {
  const m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*$/.exec(msg.text || "");
  const iso = m && `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (!iso || Number.isNaN(Date.parse(iso + "T00:00:00Z"))) return ctx.reply("Format: <code>20.03.2026</code>");
  await ctx.db.run("UPDATE holidays SET date=?, confirmed=1, reminded=1 WHERE key=? AND year=?", iso, data.key, data.year);
  await ctx.clearState();
  await ctx.reply(`✅ Sana ${fmtDate(iso)} ga o'zgartirildi.`, kb([back("hol")]));
});

// --------------------------------------------------------------------- zaxira admin
const backupId = (ctx) => Number(ctx.app.env.BACKUP_ADMIN_ID || ctx.db.get("backup_admin_id")) || null;
async function emergencyMenu(ctx) {
  const b = backupId(ctx);
  const state = !b ? "❌ belgilanmagan" : ctx.db.get("emergency_active") ? "🔓 FAOL (boshqaruvga ega)"
    : ctx.db.get("emergency_requested_at") ? "⏳ so'rov yuborilgan" : "🔐 kutish holatida (huquqsiz)";
  const rows = [[[b ? "✏️ Zaxira adminni o'zgartirish" : "➕ Zaxira admin belgilash", "emset"]]];
  if (ctx.db.get("emergency_active") || ctx.db.get("emergency_requested_at")) rows.push([["❌ Zaxira admin huquqini bekor qilish", "emx"]]);
  await ctx.show("🔐 <b>Zaxira admin</b>\n\n"
    + `ID: <code>${b || "—"}</code>\nHolat: ${state}\n\n`
    + "Zaxira admin botga /favqulodda yuborsa, sizga xabar keladi. 48 soat ichida rad etmasangiz, u admin panelni boshqara oladi.",
  kb([...rows, back("se")]));
}
on("emg", emergencyMenu);
on("emset", async (ctx) => {
  if (ctx.userId !== Number(ctx.app.env.ADMIN_ID || ctx.db.get("admin_id"))) return ctx.answer("Faqat asosiy admin", true);
  await ctx.ask("backup_admin", "Zaxira admin bo'ladigan odamdan botga /start yozishini so'rang — bot unga uning ID raqamini aytadi. "
    + "Keyin o'sha raqamni shu yerga yuboring.\nO'chirish uchun: <code>-</code>");
});
onInput("backup_admin", async (ctx, data, msg) => {
  const t = (msg.text || "").trim();
  if (t === "-") await ctx.db.set("backup_admin_id", null);
  else await ctx.db.set("backup_admin_id", parseIntIn(t, 1, 1e13));
  await ctx.db.set("emergency_active", false);
  await ctx.db.set("emergency_requested_at", null);
  await ctx.clearState();
  await ctx.reply("✅ Saqlandi.", kb([back("emg")]));
});
on("emx", async (ctx) => {
  if (ctx.userId !== Number(ctx.app.env.ADMIN_ID || ctx.db.get("admin_id"))) return ctx.answer("Faqat asosiy admin", true);
  await ctx.db.set("emergency_requested_at", null);
  await ctx.db.set("emergency_active", false);
  await ctx.answer("Bekor qilindi", true);
  await emergencyMenu(ctx);
});

/** Zaxira admin /favqulodda yuborganda (router admin tekshiruvidan oldin chaqiradi). */
export async function emergencyRequest(ctx) {
  if (ctx.db.get("emergency_active")) return ctx.reply("🔓 Siz allaqachon boshqaruvga egasiz. /start");
  await ctx.db.set("emergency_requested_at", now());
  await ctx.reply("⏳ So'rov yuborildi. Asosiy admin 48 soat ichida rad etmasa, sizga boshqaruv beriladi.");
  const main = Number(ctx.app.env.ADMIN_ID || ctx.db.get("admin_id"));
  try {
    await ctx.bot.send(main, "🚨 <b>Zaxira admin favqulodda kirish so'radi!</b>\n48 soat ichida rad etmasangiz, u admin panelni boshqara oladi.",
      { reply_markup: kb([[["❌ Rad etish", "emx"]]]) });
  } catch { /* */ }
}
onCommand("cancel", async (ctx) => {
  await ctx.clearState();
  await ctx.reply("Bekor qilindi.", mainMenu());
});
