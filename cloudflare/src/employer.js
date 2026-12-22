// Ish beruvchilar: vakansiyani bot orqali joylash (admin tekshiruvi → AI/halollik tekshiruvi → kanal),
// natija va statistika ish beruvchiga, pullik xizmatlar (pin, qayta chiqarish, mos nomzodlarga yuborish, «shoshilinch»)
// va oylik brend paket («✅ Tasdiqlangan ish beruvchi»). To'lov: rekvizit → chek rasmi → admin tasdiqlaydi.
import * as F from "./filters.js";
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { localDayStart, postLink } from "./publisher.js";
import { REGIONS, rname } from "./regions.js";
import { fmtSum, matches, NOT_HIDDEN, seekerRegions, vacancyCard } from "./seekers.js";
import { Bot, kb } from "./tg.js";
import { adSlotText, runAdOrder } from "./adorder.js";

export const SERVICES = {
  pin: { name: "📌 Kanalda tepaga qadash (24 soat)", short: "📌 Pin 24 soat", price: 30000,
    about: "E'loningiz kanal tepasida 24 soat turadi — kanalga kirgan har kim birinchi uni ko'radi." },
  push: { name: "🔔 Mos nomzodlarga yuborish", short: "🔔 Nomzodlarga yuborish", price: 50000,
    about: "Viloyatingizdagi shu kasbga qiziqqan ish izlovchilarga e'loningiz shaxsiy xabar bo'lib boradi." },
  up: { name: "🔁 Qayta chiqarish", short: "🔁 Qayta chiqarish", price: 20000,
    about: "E'lon kanalda yana bir marta, yangi post sifatida chiqadi (lentaning tepasiga)." },
  hot: { name: "🔥 «Shoshilinch» belgisi", short: "🔥 Shoshilinch", price: 15000,
    about: "E'lon boshiga «🔥 SHOSHILINCH!» belgisi qo'yiladi — ko'zga tez tashlanadi." },
  all: { name: "💎 To'plam: pin + nomzodlarga + shoshilinch", short: "💎 To'plam", price: 80000,
    about: "Eng ko'p nomzod uchun: hammasi birga, alohida olgandan arzonroq." },
};
export const BRAND = { price: 300000, jobs: 15, pins: 3 };

/** Buyurtma nomi (hisob va xabarlar uchun). */
export const orderName = (o) => (o.kind === "brand" ? "⭐ Brend paket" : o.kind === "ad" ? "📣 Reklama" : o.kind === "post" ? "📝 Vakansiya joylash" : SERVICES[o.kind]?.name || o.kind);
export const POST_PRICE = 30000;

export const price = (db, kind) => {
  const p = db.get("emp_prices") || {};
  if (kind === "brand") return Number(p.brand) || BRAND.price;
  if (kind === "post") return Number(p.post) || POST_PRICE;
  return Number(p[kind]) || SERVICES[kind]?.price || 0;
};
/** Pullik xizmatlar: admin to'lov rekvizitini kiritgan va o'chirmagan bo'lsa. */
export const paidOn = (db) => db.get("emp_paid") !== false && !!String(db.get("emp_pay_info") || "").trim();
/** E'lon berish pullik: rekvizit kiritilgan va admin o'chirmagan bo'lsa. */
export const postPaid = (db) => paidOn(db) && db.get("emp_post_paid") !== false;
export const brandActive = (e) => !!(e && e.verified && (e.brand_until || 0) > now());

const JOB_ICON = { unpaid: "💳", cancelled: "✖️", review: "⏳", rejected: "❌", queued: "🕒", published: "✅", closed: "🔒", fail: "❌" };
const REJECT = {
  h: "e'lon halol ish talablariga mos kelmadi",
  c: "aloqa ma'lumoti yo'q yoki noto'g'ri",
  v: "bu vakansiya e'loni emas",
  d: "bu e'lon kanallarimizda allaqachon bor",
  o: "e'lon qoidalarimizga mos kelmadi",
};

export async function getEmployer(db, userId) {
  return db.one("SELECT * FROM employers WHERE user_id=?", userId);
}
async function ensureEmployer(db, userId) {
  await db.run("INSERT OR IGNORE INTO employers(user_id, created_at) VALUES(?, ?)", userId, now());
  return getEmployer(db, userId);
}

/** Ish beruvchi e'lonining joriy holati (posts jadvalidan). */
async function jobState(db, job) {
  if (job.status !== "approved") return job.status;
  const p = job.post_id ? await db.one("SELECT status FROM posts WHERE id=?", job.post_id) : null;
  if (!p) return "fail";
  if (["new", "processing"].includes(p.status)) return "review";
  if (["queued", "unrouted"].includes(p.status)) return "queued";
  if (["published", "expired"].includes(p.status)) return "published";
  if (p.status === "closed") return "closed";
  return "fail";
}

// ======================================================================= ish izlovchilar botidagi bo'lim
export async function employerCard(ctx, note = "") {
  const { db } = ctx;
  await ctx.setState({ action: null });
  const e = await getEmployer(db, ctx.userId);
  const subs = Object.values((db.get("own_subs") || {})[Object.keys(db.get("own_subs") || {}).sort().at(-1)] || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const nch = (await db.one("SELECT COUNT(*) AS c FROM channels WHERE active=1")).c;
  const lines = [note, note ? "" : null, "🏢 <b>Ish beruvchilar uchun</b>", "",
    `Vakansiyangizni ${nch} ta kanalimizda${subs ? ` (${fmtNum(subs)} obunachi)` : ""} joylang${postPaid(db) ? ` — <b>${fmtSum(price(db, "post"))}</b>` : " — <b>bepul</b>"}.`,
    "• E'lon tekshiruvdan so'ng kanalda chiqadi va botdagi mos ish izlovchilarga ko'rsatiladi.",
    "• 👥 <b>Nomzodlar</b>: murojaat qilganlar rezyumesini shu yerga yuboradi — bepul.",
    "• 🔎 <b>Rezyumelar bazasi</b>: mos odamlarni o'zingiz topib, ishga taklif qilasiz — bepul.",
    "• Natijani shu yerda ko'rasiz: nechta odam ko'rdi va murojaat qildi.",
    "• Harom, firibgarlik va ishga olish uchun pul so'raydigan e'lonlar qabul qilinmaydi."];
  if (brandActive(e)) {
    lines.push("", `⭐ <b>Brend paket faol</b> — ${new Date(e.brand_until * 1000).toISOString().slice(0, 10)} gacha`,
      `Qolgan: ${e.quota_jobs} ta vakansiya (tekshiruvsiz), ${e.quota_pins} ta bepul pin.`);
  }
  const rows = [[["➕ Vakansiya joylash", "emn"]], [["📂 Mening vakansiyalarim", "eml"]], [["🔎 Rezyumelar bazasi", "cvb"]]];
  if (paidOn(db)) rows.push([["⭐ Brend paket — tasdiqlangan ish beruvchi", "emb"]]);
  rows.push([["⬅️ Menyu", "mn"]]);
  return ctx.card(lines.filter((x) => x != null).join("\n"), kb(rows));
}

const fmtNum = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

function regionRows(prefix) {
  const rows = [];
  const all = [...REGIONS, { slug: "butun", name: "🌐 Butun O'zbekiston" }];
  for (let i = 0; i < all.length; i += 2) rows.push(all.slice(i, i + 2).map((r) => [r.name, `${prefix}${r.slug}`]));
  return rows;
}

async function newJob(ctx) {
  const { db } = ctx;
  const e = await getEmployer(db, ctx.userId);
  const today = (await db.one("SELECT COUNT(*) AS c FROM emp_jobs WHERE user_id=? AND created_at>=?", ctx.userId, localDayStart())).c;
  const max = brandActive(e) ? 20 : Number(db.get("emp_daily_max")) || 3;
  if (today >= max) return ctx.answer(`Bugun ${max} ta vakansiya yubordingiz. Ertaga yana yuborishingiz mumkin.`, true);
  return ctx.card("➕ <b>Vakansiya joylash · 1/2</b>\n\n📍 Ish qaysi viloyatda?", kb([...regionRows("emr:"), [["⬅️ Orqaga", "em"]]]));
}

const JOB_HINT = ["Vakansiya matnini <b>bitta xabarda</b> yozing. Yaxshi e'londa:",
  "💼 lavozim · 🏢 korxona nomi · 📍 manzil (tuman, mo'ljal)",
  "💰 maosh · 🕘 ish vaqti · 📋 talablar · ✅ sharoitlar",
  "📞 <b>telefon yoki Telegram</b> — majburiy", "",
  "<i>Maosh yozilgan e'lonlarga 2–3 barobar ko'p odam murojaat qiladi.</i>"].join("\n");

async function onJobText(ctx, s, msg, st) {
  const { db, app } = ctx;
  const text = String(msg.text || msg.caption || "").trim();
  const again = (why) => ctx.card(`➕ <b>Vakansiya joylash · 2/2</b>\n\n⚠️ ${why}\n\n${JOB_HINT}`, kb([[["❌ Bekor qilish", "em"]]]));
  if (text.length < 60) return again("Matn juda qisqa — kamida 60 belgi yozing.");
  if (text.length > 3000) return again("Matn juda uzun — 3000 belgidan oshmasin.");
  if (!F.extractPhones(text).length && !F.extractUsernames(text).length) return again("Telefon raqami yoki Telegram (@username) yozilmagan.");
  const bad = await app.processor.checkText(text);
  if (bad && ["halal", "scam", "blacklist", "stop"].includes(bad[0])) {
    await ctx.setState({ action: null });
    return ctx.card(`❌ Bu e'lonni qabul qila olmaymiz: ${bad[0] === "halal" ? "halol ish talablariga mos kelmaydi" : bad[0] === "scam" ? "firibgarlik belgilari bor (masalan, oldindan to'lov)" : "e'lon qoidalarimizga mos emas"}.\n\nSavol bo'lsa — matnni tuzatib qayta yuboring.`,
      kb([[["✏️ Qayta yozish", "emn"]], [["⬅️ Orqaga", "em"]]]));
  }
  await ctx.setState({ action: null });
  const e = await ensureEmployer(db, ctx.userId);
  const r = await db.run("INSERT INTO emp_jobs(user_id, region, text, status, created_at) VALUES(?,?,?,'review',?)", ctx.userId, st.region || "butun", text, now());
  const jobId = r.lastId;
  // brend paket: admin tekshiruvisiz (AI va halollik tekshiruvi baribir bo'ladi)
  if (brandActive(e) && e.quota_jobs > 0) {
    await db.run("UPDATE employers SET quota_jobs=quota_jobs-1 WHERE user_id=?", ctx.userId);
    await approveJob(app, jobId);
    return employerCard(ctx, "✅ Vakansiya qabul qilindi va tekshiruvga yuborildi (brend paket — navbatsiz). Kanalda chiqqach xabar beraman.");
  }
  if (postPaid(db)) {
    // e'lon berish pullik: to'lov cheki bilan birga admin e'lonni ham ko'radi
    await db.run("UPDATE emp_jobs SET status='unpaid' WHERE id=?", jobId);
    const cost = price(db, "post");
    const o = await db.run("INSERT INTO orders(user_id, kind, job_id, price, status, created_at) VALUES(?,?,?,?,'wait_pay',?)", ctx.userId, "post", jobId, cost, now());
    await ctx.setState({ action: "em_receipt", order: o.lastId });
    return ctx.card([`🧾 <b>Vakansiya joylash</b> — buyurtma #${o.lastId}`, `Summa: <b>${fmtSum(cost)}</b>`, "",
      "Narxga kiradi: kanallarda e'lon, mos ish izlovchilarga yuborish, 👥 nomzodlar rezyumelari, 🔎 rezyumelar bazasi, 3 kunlik natija hisoboti.", "",
      "💳 <b>To'lov:</b>", esc(String(db.get("emp_pay_info") || "")), "",
      "To'lagach, <b>chek rasmini (skrinshot)</b> shu chatga yuboring — admin tekshirib, e'loningizni joylaydi.",
      "<i>E'lon qabul qilinmasa, pul to'liq qaytariladi.</i>"].join("\n"), kb([[["❌ Bekor qilish", `ebx:${o.lastId}`]]]));
  }
  await notifyAdminsJob(app, jobId);
  return employerCard(ctx, "✅ Vakansiyangiz qabul qilindi! Tekshiruvdan so'ng kanalda chiqadi — natijani shu yerga yozaman.");
}

async function notifyAdminsJob(app, jobId) {
  const j = await app.db.one("SELECT j.*, e.company, e.verified FROM emp_jobs j LEFT JOIN employers e ON e.user_id=j.user_id WHERE j.id=?", jobId);
  const n = (await app.db.one("SELECT COUNT(*) AS c FROM emp_jobs WHERE user_id=?", j.user_id)).c;
  const text = [`🏢 <b>Ish beruvchidan yangi vakansiya</b> #${jobId} · ${esc(rname(j.region))}`,
    `Yuboruvchi: <a href="tg://user?id=${j.user_id}">${j.user_id}</a>${j.company ? " · " + esc(j.company) : ""} · jami e'lonlari: ${n}`, "",
    esc(j.text.slice(0, 3000))].join("\n");
  const markup = kb([[["✅ Joylash", `emj:ok:${jobId}`], ["❌ Rad etish", `emj:no:${jobId}`]]]);
  for (const id of app.admins()) {
    try { await app.bot.send(id, text, { reply_markup: markup }); } catch { /* */ }
  }
}

/** Admin tasdiqladi: post sifatida odatdagi tekshiruv (AI, halollik, takror) va joylash zanjiriga tushadi. */
export async function approveJob(app, jobId) {
  const { db } = app;
  const j = await db.one("SELECT * FROM emp_jobs WHERE id=?", jobId);
  if (!j || !["review", "unpaid"].includes(j.status)) return false;
  const r = await db.run("INSERT OR IGNORE INTO posts(source_id, source_msg_id, region, status, raw_text, src_hash, created_at) VALUES(0,?,?,'new',?,?,?)",
    jobId, j.region, j.text, F.textHash(j.text), now());
  const post = await db.one("SELECT id FROM posts WHERE source_id=0 AND source_msg_id=?", jobId);
  await db.run("UPDATE emp_jobs SET status='approved', post_id=? WHERE id=?", post?.id ?? r.lastId, jobId);
  return true;
}

export async function rejectJob(app, jobId, code) {
  const { db } = app;
  const j = await db.one("SELECT * FROM emp_jobs WHERE id=?", jobId);
  if (!j || j.status !== "review") return false;
  await db.run("UPDATE emp_jobs SET status='rejected', reason=?, notified=9 WHERE id=?", REJECT[code] || REJECT.o, jobId);
  await tellEmployer(app, j.user_id, `❌ <b>Vakansiyangiz joylanmadi</b>: ${esc(REJECT[code] || REJECT.o)}.\n\nTuzatib qayta yuborishingiz mumkin.`,
    kb([[["✏️ Qayta yuborish", "emn"]], [["🏢 Ish beruvchilar bo'limi", "em"]]]));
  return true;
}

async function tellEmployer(app, userId, text, markup) {
  const token = app.db.get("seeker_token");
  if (!token) return null;
  try { return await new Bot(token, app.fetch).send(userId, text, { reply_markup: markup }); } catch { return null; }
}

async function myJobs(ctx) {
  const rows = await ctx.db.all("SELECT * FROM emp_jobs WHERE user_id=? ORDER BY id DESC LIMIT 10", ctx.userId);
  if (!rows.length) return ctx.card("📂 Hali vakansiya joylamagansiz.", kb([[["➕ Vakansiya joylash", "emn"]], [["⬅️ Orqaga", "em"]]]));
  const btns = [];
  for (const j of rows) {
    const st = await jobState(ctx.db, j);
    btns.push([[`${JOB_ICON[st] || "•"} ${F.firstLine(j.text).slice(0, 40)}`, `emv:${j.id}`]]);
  }
  return ctx.card("📂 <b>Mening vakansiyalarim</b>\n\n⏳ tekshiruvda · 🕒 navbatda · ✅ kanalda · 🔒 yopilgan · ❌ joylanmadi", kb([...btns, [["⬅️ Orqaga", "em"]]]));
}

/** E'lon statistikasi: kanaldagi ko'rishlar va botdagi murojaatlar. */
async function jobStats(db, postId) {
  const pubs = await db.all("SELECT p.*, c.username FROM publications p JOIN channels c ON c.chat_id=p.channel_id WHERE p.post_id=?", postId);
  const views = pubs.reduce((a, p) => a + (p.views || 0), 0);
  const ap = (await db.one("SELECT COUNT(*) AS c FROM seek_apply WHERE post_id=?", postId)).c;
  const shown = (await db.one("SELECT COUNT(*) AS c FROM seek_match WHERE post_id=? AND sent=1", postId)).c;
  return { pubs, views, ap, shown };
}

async function jobView(ctx, jobId) {
  const { db } = ctx;
  const j = await db.one("SELECT * FROM emp_jobs WHERE id=? AND user_id=?", jobId, ctx.userId);
  if (!j) return myJobs(ctx);
  const st = await jobState(db, j);
  const label = { unpaid: "💳 to'lov kutilmoqda", cancelled: "✖️ bekor qilingan", review: "⏳ tekshiruvda", rejected: "❌ joylanmadi", queued: "🕒 navbatda — tez orada kanalda", published: "✅ kanalda", closed: "🔒 yopilgan", fail: "❌ tekshiruvdan o'tmadi" }[st];
  const lines = [`💼 <b>${esc(F.firstLine(j.text).slice(0, 80))}</b>`, `📍 ${esc(rname(j.region))} · ${label}`];
  if (j.reason) lines.push(`Sabab: ${esc(j.reason)}`);
  const rows = [];
  if (j.post_id && ["published", "closed"].includes(st)) {
    const s = await jobStats(db, j.post_id);
    lines.push("", `👁 Kanalda ko'rishlar: <b>${fmtNum(s.views)}</b>`, `🔔 Botda mos nomzodlarga ko'rsatildi: <b>${s.shown}</b>`, `📨 Murojaat tugmasini bosganlar: <b>${s.ap}</b>`);
    for (const p of s.pubs.slice(0, 3)) rows.push([[`👁 @${p.username || "kanal"} da ko'rish`, postLink({ username: p.username, chat_id: p.channel_id }, p.message_id)]]);
    const nc = (await db.one("SELECT COUNT(*) AS c FROM seek_apply WHERE post_id=? AND cv_sent=1", j.post_id)).c;
    rows.unshift([[`👥 Nomzodlar (${nc})`, `emc:${j.id}`], ["🔎 Rezyumelar bazasi", "cvb"]]);
    if (st === "published" && paidOn(db)) rows.push([["🚀 Ko'proq nomzod olish", `eb:${j.id}`]]);
  }
  const orders = await db.all("SELECT kind, status FROM orders WHERE job_id=? AND status IN ('paid','running','pinned','done') ORDER BY id", j.id);
  if (orders.length) lines.push("", "Xizmatlar: " + orders.map((o) => SERVICES[o.kind]?.short || o.kind).join(", "));
  rows.push([["⬅️ Vakansiyalarim", "eml"]]);
  return ctx.card(lines.join("\n"), kb(rows));
}

async function boostCard(ctx, jobId) {
  const { db } = ctx;
  const j = await db.one("SELECT * FROM emp_jobs WHERE id=? AND user_id=?", jobId, ctx.userId);
  if (!j || (await jobState(db, j)) !== "published") return ctx.answer("Xizmatlar e'lon kanalda chiqqandan keyin ishlaydi", true);
  const e = await getEmployer(db, ctx.userId);
  const lines = ["🚀 <b>Ko'proq nomzod olish</b>", ""];
  const rows = [];
  for (const [k, sv] of Object.entries(SERVICES)) {
    const free = k === "pin" && brandActive(e) && e.quota_pins > 0;
    lines.push(`<b>${sv.name}</b> — ${free ? "paketingizdan bepul" : fmtSum(price(db, k))}`, `<i>${sv.about}</i>`, "");
    rows.push([[`${sv.short} · ${free ? "bepul" : fmtSum(price(db, k))}`, `ebo:${jobId}:${k}`]]);
  }
  rows.push([["⬅️ Orqaga", `emv:${jobId}`]]);
  return ctx.card(lines.join("\n").trim(), kb(rows));
}

async function brandCard(ctx) {
  const { db } = ctx;
  const e = await getEmployer(db, ctx.userId);
  const p = db.get("emp_brand") || {};
  return ctx.card(["⭐ <b>Brend paket — 30 kun</b>", "",
    `• Har bir e'loningizda <b>«✅ Tasdiqlangan ish beruvchi»</b> belgisi — nomzodlar ishonchi oshadi.`,
    `• ${Number(p.jobs) || BRAND.jobs} ta vakansiya <b>admin navbatisiz</b> joylanadi (AI va halollik tekshiruvi baribir bo'ladi).`,
    `• ${Number(p.pins) || BRAND.pins} ta bepul pin (24 soat).`,
    "• E'lonlaringiz navbatda oldinroq chiqadi.", "",
    `Narxi: <b>${fmtSum(price(db, "brand"))}</b> / 30 kun`,
    brandActive(e) ? `\nHozirgi paket ${new Date(e.brand_until * 1000).toISOString().slice(0, 10)} gacha — sotib olsangiz 30 kunga uzayadi.` : ""].join("\n"),
  kb([[["⭐ Sotib olish", "ebo:0:brand"]], [["⬅️ Orqaga", "em"]]]));
}

async function startOrder(ctx, jobId, kind) {
  const { db, app } = ctx;
  if (!(kind in SERVICES) && kind !== "brand") return ctx.answer();
  const e = await ensureEmployer(db, ctx.userId);
  if (kind === "brand" && !e.company) {
    await ctx.setState({ action: "em_company" });
    return ctx.card("⭐ Belgida ko'rinadigan <b>korxona nomini</b> yozing (masalan: <code>Baraka Market</code>):", kb([[["❌ Bekor qilish", "em"]]]));
  }
  if (kind !== "brand") {
    const j = await db.one("SELECT * FROM emp_jobs WHERE id=? AND user_id=?", jobId, ctx.userId);
    if (!j || (await jobState(db, j)) !== "published") return ctx.answer("E'lon kanalda emas", true);
    // brend paketdagi bepul pin
    if (kind === "pin" && brandActive(e) && e.quota_pins > 0) {
      await db.run("UPDATE employers SET quota_pins=quota_pins-1 WHERE user_id=?", ctx.userId);
      const r = await db.run("INSERT INTO orders(user_id, kind, job_id, price, status, created_at, paid_at) VALUES(?,?,?,0,'paid',?,?)", ctx.userId, kind, jobId, now(), now());
      await runOrder(app, r.lastId);
      return jobView(ctx, jobId);
    }
  }
  if (!paidOn(db)) return ctx.answer("Pullik xizmatlar hozircha mavjud emas", true);
  const cost = price(db, kind);
  const r = await db.run("INSERT INTO orders(user_id, kind, job_id, price, status, created_at) VALUES(?,?,?,?,'wait_pay',?)", ctx.userId, kind, jobId || null, cost, now());
  await ctx.setState({ action: "em_receipt", order: r.lastId });
  return ctx.card([`🧾 <b>Buyurtma #${r.lastId}</b> — ${kind === "brand" ? "⭐ Brend paket (30 kun)" : SERVICES[kind].name}`,
    `Summa: <b>${fmtSum(cost)}</b>`, "", "💳 <b>To'lov:</b>", esc(String(db.get("emp_pay_info") || "")), "",
    "To'lagach, <b>chek rasmini (skrinshot)</b> shu chatga yuboring — admin tekshirib, xizmatni darhol yoqadi.",
    "<i>To'lov tasdiqlanmasa, pul to'liq qaytariladi.</i>"].join("\n"), kb([[["❌ Bekor qilish", `ebx:${r.lastId}`]]]));
}

async function onReceipt(ctx, s, msg, st) {
  const { db, app } = ctx;
  const photo = msg.photo?.at(-1)?.file_id || (msg.document && /image|pdf/.test(msg.document.mime_type || "") ? msg.document.file_id : null);
  if (!photo) {
    return ctx.card("🧾 Chekning <b>rasmini</b> (skrinshot) yuboring. Bekor qilish uchun pastdagi tugmani bosing.", kb([[["❌ Bekor qilish", `ebx:${st.order}`]]]));
  }
  const o = await db.one("SELECT * FROM orders WHERE id=? AND user_id=? AND status='wait_pay'", st.order, ctx.userId);
  await ctx.setState({ action: null, order: null });
  if (!o) return employerCard(ctx);
  await db.run("UPDATE orders SET status='check', receipt=? WHERE id=?", photo, o.id);
  const e = await getEmployer(db, ctx.userId);
  const j = o.job_id ? await db.one("SELECT text FROM emp_jobs WHERE id=?", o.job_id) : null;
  const adm = o.kind === "ad" ? JSON.parse(o.meta || "{}") : null;
  const caption = [`💳 <b>To'lov cheki</b> — buyurtma #${o.id}`, `${orderName(o)}: <b>${fmtSum(o.price)}</b>`,
    adm ? `Reklama: ${adm.ch.length} ta kanal, ${adSlotText(adm.at)}${adm.pin ? ", pin 24 soat" : ""}${adm.ai === "ai_skip" ? " · ⚠️ AI tekshira olmadi — postni o'zingiz ko'ring" : ""}` : "",
    `Kimdan: <a href="tg://user?id=${o.user_id}">${o.user_id}</a>${e?.company ? " · " + esc(e.company) : ""}`, j ? `E'lon: ${esc(F.firstLine(j.text).slice(0, 60))}` : ""].filter(Boolean).join("\n");
  const markup = kb([[["✅ To'lov keldi", `pay:ok:${o.id}`], ["❌ Kelmadi", `pay:no:${o.id}`]]]);
  let delivered = 0;
  // vakansiya joylash: admin e'lon matnini ham ko'rsin (to'lov bilan birga tekshiradi)
  if (o.kind === "post" && j) {
    for (const id of app.admins()) { try { await ctx.bot.send(id, `📝 <b>To'lovli vakansiya</b> (buyurtma #${o.id}):\n\n${esc(j.text.slice(0, 3500))}`); } catch { /* */ } }
  }
  // reklama: admin postning o'zini ham ko'rsin
  if (adm) {
    for (const id of app.admins()) {
      try {
        if (adm.photo) await ctx.bot.call("sendPhoto", { chat_id: id, photo: adm.photo, caption: adm.text.slice(0, 1024), parse_mode: "HTML" });
        else await ctx.bot.send(id, adm.text);
      } catch { /* */ }
    }
  }
  for (const id of app.admins()) {
    try {
      await ctx.bot.call(msg.photo ? "sendPhoto" : "sendDocument", { chat_id: id, [msg.photo ? "photo" : "document"]: photo, caption, parse_mode: "HTML", reply_markup: markup });
      delivered++;
    } catch { /* admin bu botni ochmagan */ }
  }
  // chek kelmasa ham asosiy bot orqali xabar (buyurtmani admin paneldan tasdiqlash mumkin)
  try {
    await app.notify(`💳 Yangi to'lov cheki: buyurtma #${o.id}, ${fmtSum(o.price)}.${delivered ? "" : `\n⚠️ Chek rasmini @${esc(db.get("seeker_username") || "")} sizga yubora olmadi — u botda /start bosing.`}\n👤 Ish izlovchilar boti → 🏢 Ish beruvchilar → 💳 To'lovlar`);
  } catch { /* */ }
  return employerCard(ctx, o.kind === "post" ? "✅ Chek qabul qilindi! Admin tasdiqlagach e'loningiz tekshiruvga tushadi va kanalda chiqadi."
    : "✅ Chek qabul qilindi! Admin tekshirgach xizmat darhol yoqiladi va sizga xabar beraman.");
}

/** To'lovni tasdiqlash yoki rad etish (admin, ikkala botdan). */
export async function confirmOrder(app, orderId, ok) {
  const { db } = app;
  const o = await db.one("SELECT * FROM orders WHERE id=?", orderId);
  if (!o || o.status !== "check") return o ? `Buyurtma #${orderId} allaqachon ko'rib chiqilgan` : "Topilmadi";
  if (!ok) {
    await db.run("UPDATE orders SET status='rejected' WHERE id=?", orderId);
    if (o.kind === "post" && o.job_id) await db.run("UPDATE emp_jobs SET status='rejected', reason=?, notified=9 WHERE id=? AND status='unpaid'", "to'lov tasdiqlanmadi", o.job_id);
    await tellEmployer(app, o.user_id, `❌ Buyurtma #${orderId}: to'lov topilmadi. Xato bo'lsa — chekni qayta yuboring yoki admin bilan bog'laning.`, kb([[["🏢 Ish beruvchilar bo'limi", "em"]]]));
    return `#${orderId} rad etildi`;
  }
  await db.run("UPDATE orders SET status='paid', paid_at=? WHERE id=?", now(), orderId);
  await runOrder(app, orderId);
  return `#${orderId} tasdiqlandi`;
}

/** To'langan xizmatni bajarish. */
export async function runOrder(app, orderId) {
  const { db } = app;
  const o = await db.one("SELECT * FROM orders WHERE id=?", orderId);
  if (!o || o.status !== "paid") return;
  if (o.kind === "post") {
    await approveJob(app, o.job_id);
    await db.run("UPDATE orders SET status='done' WHERE id=?", orderId);
    await tellEmployer(app, o.user_id, "✅ <b>To'lov tasdiqlandi</b> — e'loningiz tekshiruvga tushdi va tez orada kanalda chiqadi. Natijani shu yerga yozaman.");
    return;
  }
  if (o.kind === "ad") {
    let r;
    try { r = await runAdOrder(app, o); } catch (e) {
      await app.notify(`⚠️ Buyurtma #${orderId}: reklamani rejalashtirib bo'lmadi (${esc(e.message)}). Uni «💰 Reklama» bo'limida qo'lda yarating.`);
      return;
    }
    await tellEmployer(app, o.user_id, `✅ <b>To'lov tasdiqlandi</b> — reklama ${adSlotText(r.at)} da chiqadi${r.moved ? " (tanlangan vaqt band bo'lib qolgani uchun eng yaqin bo'sh vaqtga o'tkazildi)" : ""}. Chiqqach va 24 soatdan keyin natijasini yuboraman.`);
    return;
  }
  if (o.kind === "brand") {
    const p = db.get("emp_brand") || {};
    const e = await getEmployer(db, o.user_id);
    const until = Math.max(now(), e?.brand_until || 0) + 30 * 86400;
    await db.run("UPDATE employers SET verified=1, brand_until=?, quota_jobs=quota_jobs+?, quota_pins=quota_pins+? WHERE user_id=?",
      until, Number(p.jobs) || BRAND.jobs, Number(p.pins) || BRAND.pins, o.user_id);
    await db.run("UPDATE orders SET status='done' WHERE id=?", orderId);
    await tellEmployer(app, o.user_id, `⭐ <b>Brend paket yoqildi!</b> ${new Date(until * 1000).toISOString().slice(0, 10)} gacha amal qiladi. Rahmat!`, kb([[["🏢 Ish beruvchilar bo'limi", "em"]]]));
    return;
  }
  const j = await db.one("SELECT * FROM emp_jobs WHERE id=?", o.job_id);
  const post = j?.post_id ? await db.one("SELECT * FROM posts WHERE id=?", j.post_id) : null;
  if (!post) return;
  const kinds = o.kind === "all" ? ["hot", "pin", "push"] : [o.kind];
  const done = [];
  const pubs = await db.all("SELECT * FROM publications WHERE post_id=? AND closed=0", post.id);
  if (kinds.includes("hot") && post.data_json) {
    const data = JSON.parse(post.data_json);
    data.hot = true;
    await db.run("UPDATE posts SET data_json=? WHERE id=?", JSON.stringify(data), post.id);
    for (const pub of pubs) await app.publisher.editPublication(pub, await app.publisher.renderFor(pub, post, data, false));
    done.push("🔥 «Shoshilinch» belgisi qo'yildi");
  }
  if (kinds.includes("pin")) {
    let n = 0;
    for (const pub of pubs) {
      try { await app.bot.call("pinChatMessage", { chat_id: pub.channel_id, message_id: pub.message_id, disable_notification: true }); n++; } catch (e) { console.warn("pin", e.message); }
    }
    await db.run("UPDATE orders SET unpin_at=? WHERE id=?", now() + 24 * 3600, orderId);
    done.push(n ? `📌 ${n} ta kanalda tepaga qadaldi (24 soat)` : "📌 Pin qilib bo'lmadi — admin tekshiradi");
    if (!n) await app.notify(`⚠️ Buyurtma #${orderId}: pin qilib bo'lmadi. Botga kanalda «Xabarlarni qadash» huquqini bering.`);
  }
  if (kinds.includes("up")) {
    const chans = [...new Set(pubs.map((p) => p.channel_id))];
    await db.batch([["UPDATE posts SET status='queued' WHERE id=?", post.id],
      ...chans.map((ch) => ["INSERT OR IGNORE INTO queue(post_id, channel_id, priority, created_at) VALUES(?,?,100,?)", post.id, ch, now()])]);
    done.push("🔁 Tez orada kanalda qayta chiqadi");
  }
  const running = kinds.includes("push") || kinds.includes("pin");
  await db.run("UPDATE orders SET status=? WHERE id=?", running ? "running" : "done", orderId);
  if (kinds.includes("push")) done.push("🔔 Mos nomzodlarga yuborish boshlandi");
  await tellEmployer(app, o.user_id, `✅ <b>To'lov tasdiqlandi</b> — buyurtma #${orderId}\n\n${done.join("\n")}`, kb([[["📊 E'lon natijalari", `emv:${o.job_id}`]]]));
}

/**
 * Har qadamda: tasdiqlangan e'lonlar natijasini ish beruvchiga yetkazish, nomzodlarga yuborish (bo'lib-bo'lib),
 * pin muddati tugaganlarni olish, 3 kundan keyin natija hisoboti, brend paket tugashi haqida eslatma.
 */
export async function employerTick(app, sbot, budget = 15) {
  const { db } = app;
  const out = { notified: 0, pushed: 0 };
  // 1) e'lon holati o'zgardi
  const jobs = await db.all("SELECT j.*, p.status AS ps, p.reject_reason AS rr FROM emp_jobs j JOIN posts p ON p.id=j.post_id WHERE j.status='approved' AND j.notified<2 ORDER BY j.notified DESC, j.id LIMIT 30");
  for (const j of jobs) {
    const pub = j.ps === "published" || j.ps === "expired" ? await db.one("SELECT p.*, c.username FROM publications p JOIN channels c ON c.chat_id=p.channel_id WHERE p.post_id=? ORDER BY p.id LIMIT 1", j.post_id) : null;
    if (["rejected", "duplicate"].includes(j.ps)) {
      const why = j.ps === "duplicate" ? REJECT.d : j.rr === "halal" ? REJECT.h : j.rr === "scam" ? "firibgarlik belgilari topildi (masalan, oldindan to'lov)" : j.rr === "not_vacancy" ? REJECT.v : j.rr === "no_contact" ? REJECT.c : REJECT.o;
      await db.run("UPDATE emp_jobs SET notified=9, reason=? WHERE id=?", why, j.id);
      await tellEmployer(app, j.user_id, `❌ <b>Vakansiyangiz tekshiruvdan o'tmadi</b>: ${esc(why)}.`, kb([[["✏️ Qayta yuborish", "emn"]]]));
      out.notified++;
    } else if (pub && j.notified < 2) {
      await db.run("UPDATE emp_jobs SET notified=2 WHERE id=?", j.id);
      const rows = [[["👁 Kanalda ko'rish", postLink({ username: pub.username, chat_id: pub.channel_id }, pub.message_id)]]];
      if (paidOn(db)) rows.push([["🚀 Ko'proq nomzod olish", `eb:${j.id}`]]);
      await tellEmployer(app, j.user_id, "✅ <b>Vakansiyangiz kanalda chiqdi!</b>\nMos ish izlovchilarga ham ko'rsatiladi. 3 kundan keyin natijalarni yuboraman.", kb(rows));
      out.notified++;
    } else if (["queued", "unrouted"].includes(j.ps) && j.notified < 1) {
      await db.run("UPDATE emp_jobs SET notified=1 WHERE id=?", j.id);
      await tellEmployer(app, j.user_id, "🕒 Vakansiyangiz tekshiruvdan o'tdi va navbatga qo'yildi — tez orada kanalda chiqadi.");
      out.notified++;
    }
  }
  // 2) 3 kundan keyin natija hisoboti
  const rep = await db.all(`SELECT j.* FROM emp_jobs j WHERE j.status='approved' AND j.notified=2 AND j.post_id IS NOT NULL AND EXISTS
    (SELECT 1 FROM publications p WHERE p.post_id=j.post_id AND p.published_at<?) LIMIT 3`, now() - 3 * 86400);
  for (const j of rep) {
    await db.run("UPDATE emp_jobs SET notified=3 WHERE id=?", j.id);
    const s = await jobStats(db, j.post_id);
    const rows = [[["📊 Batafsil", `emv:${j.id}`]]];
    if (paidOn(db)) rows.push([["🚀 Ko'proq nomzod olish", `eb:${j.id}`]]);
    await tellEmployer(app, j.user_id, [`📊 <b>3 kunlik natija</b> — ${esc(F.firstLine(j.text).slice(0, 60))}`, "",
      `👁 Kanalda ko'rishlar: <b>${fmtNum(s.views)}</b>`, `🔔 Mos nomzodlarga ko'rsatildi: <b>${s.shown}</b>`, `📨 Murojaat qilganlar: <b>${s.ap}</b>`].join("\n"), kb(rows));
  }
  // 3) nomzodlarga yuborish (bo'lib-bo'lib)
  const pushes = await db.all("SELECT * FROM orders WHERE status='running' AND kind IN ('push','all') LIMIT 1");
  for (const o of pushes) out.pushed += await pushStep(app, sbot, o, budget);
  // 4) pin muddati tugadi
  for (const o of await db.all("SELECT * FROM orders WHERE unpin_at IS NOT NULL AND unpin_at<=? LIMIT 3", now())) {
    const j = await db.one("SELECT post_id FROM emp_jobs WHERE id=?", o.job_id);
    for (const pub of j?.post_id ? await db.all("SELECT * FROM publications WHERE post_id=?", j.post_id) : []) {
      try { await app.bot.call("unpinChatMessage", { chat_id: pub.channel_id, message_id: pub.message_id }); } catch { /* */ }
    }
    const left = o.kind === "all" && (await db.one("SELECT status FROM orders WHERE id=?", o.id)).status === "running";
    await db.run(`UPDATE orders SET unpin_at=NULL${left ? "" : ", status='done'"} WHERE id=?`, o.id);
  }
  // 5) reklama chiqdi / 24 soatlik natija
  for (const o of await db.all("SELECT * FROM orders WHERE kind='ad' AND status IN ('running','aired') LIMIT 5")) {
    const m = JSON.parse(o.meta || "{}");
    const ad = m.ad_id ? await db.one("SELECT status, start_at FROM ads WHERE id=?", m.ad_id) : null;
    if (!ad) continue;
    if (o.status === "running" && ["running", "done"].includes(ad.status)) {
      const pubs = await db.all("SELECT a.message_id, c.username, c.title FROM ad_publications a JOIN channels c ON c.chat_id=a.channel_id WHERE a.ad_id=?", m.ad_id);
      await db.run("UPDATE orders SET status='aired' WHERE id=?", o.id);
      await tellEmployer(app, o.user_id, "📣 <b>Reklamangiz chiqdi!</b> 24 soatdan keyin ko'rishlar sonini yuboraman.",
        kb(pubs.filter((p) => p.username).slice(0, 8).map((p) => [[`👁 ${p.title}`, `https://t.me/${p.username}/${p.message_id}`]])));
    } else if (o.status === "aired" && now() - ad.start_at > 24 * 3600 && app.jobs) {
      await db.run("UPDATE orders SET status='done' WHERE id=?", o.id);
      await tellEmployer(app, o.user_id, (await app.jobs.adReport(m.ad_id)).replace(/Reklama hisoboti #\d+/, "Reklamangiz natijasi"));
    }
  }
  // 6) brend paket tugashiga 3 kun qoldi
  for (const e of await db.all("SELECT * FROM employers WHERE verified=1 AND brand_until BETWEEN ? AND ? AND COALESCE(reminded,0)<brand_until LIMIT 3", now(), now() + 3 * 86400)) {
    await db.run("UPDATE employers SET reminded=brand_until WHERE user_id=?", e.user_id);
    await tellEmployer(app, e.user_id, `⭐ Brend paketingiz ${new Date(e.brand_until * 1000).toISOString().slice(0, 10)} da tugaydi. Uzaytirish uchun:`, kb([[["⭐ Uzaytirish", "emb"]]]));
  }
  return out;
}

async function pushStep(app, sbot, o, budget) {
  const { db } = app;
  const max = Number(db.get("emp_push_max")) || 300;
  const j = await db.one("SELECT post_id FROM emp_jobs WHERE id=?", o.job_id);
  const post = j ? await db.one(`SELECT p.* FROM posts p WHERE p.id=? AND ${NOT_HIDDEN}`, j.post_id) : null;
  if (!post?.data_json || post.status === "closed" || o.sent >= max) {
    await db.run("UPDATE orders SET status=? WHERE id=?", o.unpin_at ? "pinned" : "done", o.id);
    return 0;
  }
  const d = JSON.parse(post.data_json);
  const usd = Number(db.get("usd_rate")) || 12800;
  const users = await db.all(`SELECT * FROM seekers WHERE active=1 AND blocked=0 AND user_id>? AND (regions LIKE ? OR regions LIKE '%butun%')
    ORDER BY user_id LIMIT 60`, o.cursor, `%${post.region}%`);
  let sent = 0, cursor = o.cursor;
  for (const s of users) {
    if (sent >= budget || o.sent + sent >= max) break;
    cursor = s.user_id;
    // qiziqishi aniqlangan bo'lsa — faqat mos kelsa; aniqlanmagan bo'lsa — viloyatning o'zi yetarli
    if (s.keywords && !matches({ ...s, min_salary: null }, post, d, usd)) continue;
    const dup = await db.run("INSERT OR IGNORE INTO seek_match(user_id, post_id, at, sent, sent_at) VALUES(?,?,?,1,?)", s.user_id, post.id, now(), now());
    if (!dup.changes) continue;
    const m = await vacancyCard(app, post, s, { mode: "notif" });
    try {
      const r = await sbot.send(s.user_id, "📢 <b>Ish beruvchidan taklif</b> — viloyatingizda yangi vakansiya\n\n" + m.text, { reply_markup: m.markup });
      await db.run("UPDATE seek_match SET msg_id=? WHERE user_id=? AND post_id=?", r.message_id, s.user_id, post.id);
      sent++;
    } catch { /* bloklagan */ }
  }
  const doneNow = !users.length || o.sent + sent >= max || (users.length < 60 && cursor === users.at(-1).user_id);
  await db.run("UPDATE orders SET cursor=?, sent=sent+? WHERE id=?", cursor, sent, o.id);
  if (doneNow) {
    await db.run("UPDATE orders SET status=? WHERE id=?", o.unpin_at ? "pinned" : "done", o.id);
    await tellEmployer(app, o.user_id, `🔔 E'loningiz <b>${o.sent + sent}</b> ta mos ish izlovchiga yuborildi.`, kb([[["📊 E'lon natijalari", `emv:${o.job_id}`]]]));
  }
  return sent;
}

// ======================================================================= tugmalar va matn kiritish (ish izlovchilar botida)
/** true — tugma shu yerda ishlandi. */
export async function employerCallback(ctx, s, key, args) {
  const { db, app } = ctx;
  if (db.get("employer_enabled") === false && key !== "pay") {
    if (/^(em|eb)/.test(key)) { await ctx.answer("Bu bo'lim vaqtincha yopiq", true); return true; }
    return false;
  }
  switch (key) {
    case "em": await employerCard(ctx); return true;
    case "emn": await newJob(ctx); return true;
    case "emr":
      await ctx.setState({ action: "em_text", region: REGIONS.some((r) => r.slug === args[0]) ? args[0] : "butun" });
      await ctx.card(`➕ <b>Vakansiya joylash · 2/2</b> — ${esc(rname(args[0]))}\n\n${JOB_HINT}`, kb([[["❌ Bekor qilish", "em"]]]));
      return true;
    case "eml": await myJobs(ctx); return true;
    case "emv": await jobView(ctx, Number(args[0])); return true;
    case "emb": await brandCard(ctx); return true;
    case "eb": await boostCard(ctx, Number(args[0])); return true;
    case "ebo": await startOrder(ctx, Number(args[0]), args[1]); return true;
    case "ebx":
      await db.run("UPDATE orders SET status='cancelled' WHERE id=? AND user_id=? AND status='wait_pay'", Number(args[0]), ctx.userId);
      await db.run("UPDATE emp_jobs SET status='cancelled' WHERE id=(SELECT job_id FROM orders WHERE id=? AND kind='post') AND status='unpaid'", Number(args[0]));
      await employerCard(ctx, "Buyurtma bekor qilindi.");
      return true;
    case "pay": {
      if (!app.admins().includes(ctx.userId)) { await ctx.answer(); return true; }
      const res = await confirmOrder(app, Number(args[1]), args[0] === "ok");
      await ctx.answer(res, true);
      try { await ctx.bot.call("editMessageReplyMarkup", { chat_id: ctx.userId, message_id: ctx.msg.message_id, reply_markup: { inline_keyboard: [] } }); } catch { /* */ }
      return true;
    }
    default: return false;
  }
}

export const EMPLOYER_INPUTS = {
  em_text: onJobText,
  em_receipt: onReceipt,
  em_company: async (ctx, s, msg) => {
    const name = String(msg.text || "").trim().slice(0, 60);
    if (name.length < 2) return ctx.card("Korxona nomini yozing:", kb([[["❌ Bekor qilish", "em"]]]));
    await ensureEmployer(ctx.db, ctx.userId);
    await ctx.db.run("UPDATE employers SET company=? WHERE user_id=?", name, ctx.userId);
    await ctx.setState({ action: null });
    return startOrder(ctx, 0, "brand");
  },
};
