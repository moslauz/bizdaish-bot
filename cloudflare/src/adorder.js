// Reklama berish (ish izlovchilar botida, reklamachining o'zi): kanallar → bo'sh vaqt → pin → post → halollik tekshiruvi →
// narx → chek → admin tasdiqlaydi → odatdagi reklama tizimi (kalendar, pin, hisobot) orqali chiqadi.
import * as F from "./filters.js";
import { AIError } from "./ai.js";
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { inWindow, localDayStart, localNow } from "./publisher.js";
import { fmtSum } from "./seekers.js";
import { kb } from "./tg.js";

const SLOT_HOURS = ["10:00", "13:00", "17:00", "20:00"];
const PIN_EXTRA = 0.5;   // 24 soat pin — narxga +50%

export const adsOn = (db) => db.get("ad_selfserve") !== false && Number(db.get("ad_price_per_1000")) > 0 && !!String(db.get("emp_pay_info") || "").trim();

function subsMap(db) {
  const hist = db.get("own_subs") || {};
  return hist[Object.keys(hist).sort().at(-1)] || {};
}

export function channelPrice(db, chatId) {
  const n = Number(subsMap(db)[chatId]) || 0;
  const rate = Number(db.get("ad_price_per_1000")) || 0;
  return Math.max(10000, Math.round((n / 1000) * rate / 1000) * 1000);
}

export function adPrice(db, channels, pin) {
  const base = channels.reduce((a, c) => a + channelPrice(db, c), 0);
  return Math.round((base * (pin ? 1 + PIN_EXTRA : 1)) / 1000) * 1000;
}

const toMin = (hm) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };

/** Tanlangan kanallar uchun eng yaqin bo'sh vaqtlar (3 kun ichida, tungi va Juma tanaffusidan tashqari). */
export async function freeSlots(db, channels, count = 6) {
  const gap = Number(db.get("ads_gap_minutes")) * 60;
  const limit = Number(db.get("ads_daily_limit"));
  const d0 = localDayStart();
  const others = await db.all("SELECT start_at, channels_json FROM ads WHERE status IN ('scheduled','posting','running','done') AND start_at BETWEEN ? AND ?", d0 - gap, d0 + 4 * 86400);
  const out = [];
  for (let day = 0; day < 4 && out.length < count; day++) {
    for (const hm of SLOT_HOURS) {
      const ts = d0 + day * 86400 + toMin(hm) * 60;
      if (ts < now() + 30 * 60) continue;
      const t = localNow(ts);
      if (inWindow(t.hm, db.get("night_start"), db.get("night_end"))) continue;
      if (t.wd === 4 && db.get("juma_enabled") && inWindow(t.hm, db.get("juma_start"), db.get("juma_end"))) continue;
      const busy = channels.some((ch) => {
        const same = others.filter((a) => JSON.parse(a.channels_json).includes(ch));
        const dayStart = localDayStart(ts);
        return same.filter((a) => a.start_at >= dayStart && a.start_at < dayStart + 86400).length >= limit || same.some((a) => Math.abs(a.start_at - ts) < gap);
      });
      if (!busy) out.push(ts);
      if (out.length >= count) break;
    }
  }
  return out;
}

const fmtSlot = (ts) => {
  const t = localNow(ts);
  const today = localNow().date;
  const day = t.date === today ? "Bugun" : t.date === localNow(now() + 86400).date ? "Ertaga" : `${String(t.d).padStart(2, "0")}.${String(t.mo).padStart(2, "0")}`;
  return `${day} ${t.hm}`;
};

const RULES = ["📣 <b>Kanallarimizda reklama</b>", "",
  "Qabul qilinmaydi: spirtli ichimlik, tamaki, qimor va tikish, foizli kredit, 18+, folbinlik, firibgarlik va «tez boyish» sxemalari.",
  "Har bir reklama halollik tekshiruvidan o'tadi; o'tmasa — to'lov olinmaydi.", ""].join("\n");

async function startCard(ctx) {
  const { db } = ctx;
  const chans = await db.all("SELECT chat_id, title FROM channels WHERE active=1 AND bot_ok=1 ORDER BY title");
  const subs = subsMap(db);
  const lines = [RULES, "<b>Narxlar (1 post):</b>"];
  for (const c of chans) lines.push(`• ${esc(c.title)} — ${subs[c.chat_id] ? `${String(subs[c.chat_id]).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} obunachi, ` : ""}${fmtSum(channelPrice(db, c.chat_id))}`);
  lines.push("", `📌 24 soat tepaga qadash: +${PIN_EXTRA * 100}%`);
  await ctx.setState({ ad: { ch: [] }, action: null });
  return ctx.card(lines.join("\n"), kb([[["📣 Reklama berish", "rkn"]], [["⬅️ Menyu", "mn"]]]));
}

async function channelsCard(ctx, ad) {
  const chans = await ctx.db.all("SELECT chat_id, title FROM channels WHERE active=1 AND bot_ok=1 ORDER BY title");
  const rows = chans.map((c) => [[`${ad.ch.includes(c.chat_id) ? "✅" : "▫️"} ${c.title} — ${fmtSum(channelPrice(ctx.db, c.chat_id))}`, `rkc:${c.chat_id}`]]);
  rows.push([["☑️ Hammasi", "rkc:all"]]);
  if (ad.ch.length) rows.push([[`➡️ Davom etish · ${fmtSum(adPrice(ctx.db, ad.ch, false))}`, "rkt"]]);
  rows.push([["❌ Bekor qilish", "rk0"]]);
  return ctx.card("📣 <b>1/4. Qaysi kanallarda?</b>\nBir nechtasini tanlang:", kb(rows));
}

async function slotsCard(ctx, ad) {
  const slots = await freeSlots(ctx.db, ad.ch);
  if (!slots.length) return ctx.card("📅 Yaqin 3 kunda bo'sh vaqt yo'q. Kamroq kanal tanlab ko'ring yoki keyinroq urinib ko'ring.", kb([[["⬅️ Kanallar", "rkn"]]]));
  const rows = [];
  for (let i = 0; i < slots.length; i += 2) rows.push(slots.slice(i, i + 2).map((ts) => [fmtSlot(ts), `rks:${ts}`]));
  rows.push([["⬅️ Kanallar", "rkn"]]);
  return ctx.card("📣 <b>2/4. Qachon chiqsin?</b> (bo'sh vaqtlar)", kb(rows));
}

function summary(db, ad) {
  return [`Kanallar: ${ad.ch.length} ta`, `Vaqt: ${fmtSlot(ad.at)}`, `Pin: ${ad.pin ? "24 soat" : "yo'q"}`, `Narx: <b>${fmtSum(adPrice(db, ad.ch, ad.pin))}</b>`].join("\n");
}

/** Seeker bot rasmini olib, base64 (AI tekshiruvi uchun) */
async function seekerPhoto(ctx, photo) {
  const size = [...photo].reverse().find((p) => Math.max(p.width || 0, p.height || 0) <= 1000) || photo[0];
  const f = await ctx.bot.call("getFile", { file_id: size.file_id });
  const r = await ctx.app.fetch(`https://api.telegram.org/file/bot${ctx.db.get("seeker_token")}/${f.file_path}`);
  if (!r.ok) throw new Error(`rasm yuklanmadi (${r.status})`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { base64: btoa(s), mediaType: "image/jpeg", bytes };
}

async function onContent(ctx, s, msg, st) {
  const { db, app } = ctx;
  const ad = st.ad || {};
  const raw = String(msg.text ?? msg.caption ?? "").trim();
  if (msg.video || msg.animation || msg.document) return ctx.card("📣 Hozircha faqat <b>matn</b> yoki <b>rasm + matn</b> qabul qilinadi. Qaytadan yuboring:", kb([[["❌ Bekor qilish", "rk0"]]]));
  if (raw.length < 10) return ctx.card("📣 Reklama matni juda qisqa. Qaytadan yuboring:", kb([[["❌ Bekor qilish", "rk0"]]]));
  const w = F.findWord(await db.words("halal"), raw) || F.findWord(await db.words("scam"), raw);
  if (w) return ctx.card(`🕌 Reklama qoidalarimizga mos kelmadi («${esc(w)}»). Tuzatib qaytadan yuboring:`, kb([[["❌ Bekor qilish", "rk0"]]]));
  let image = null;
  if (msg.photo) { try { image = await seekerPhoto(ctx, msg.photo); } catch { image = null; } }
  // AI halollik tekshiruvi (ishlamasa — admin baribir ko'radi)
  let aiNote = "";
  await app.ai.load();
  if (db.get("ai_enabled") && app.ai.available) {
    try {
      const res = await app.ai.checkAd(raw, image ? { base64: image.base64, mediaType: image.mediaType } : null);
      if (res === null || (res && !res.halal_ok)) {
        return ctx.card(`🕌 Reklama halollik tekshiruvidan o'tmadi${res?.reason ? `: ${esc(res.reason)}` : ""}.\nTuzatib qaytadan yuboring:`, kb([[["❌ Bekor qilish", "rk0"]]]));
      }
    } catch (e) {
      if (!(e instanceof AIError)) throw e;
      aiNote = "ai_skip";
    }
  }
  const html = toHtmlSimple(raw);
  const next = { ...ad, text: html, photo: msg.photo ? msg.photo.at(-1).file_id : null, ai: aiNote || "ok" };
  await ctx.setState({ action: null, ad: next });
  return ctx.card(["📣 <b>4/4. Tekshiring</b>", "", summary(db, next), "", "Post kanalda xuddi siz yuborgandek chiqadi. To'lovdan keyin admin tasdiqlaydi."].join("\n"),
    kb([[["✅ Tasdiqlash va to'lash", "rky"]], [["✏️ Postni qayta yuborish", "rkp:" + (next.pin ? 24 : 0)]], [["❌ Bekor qilish", "rk0"]]]));
}

const toHtmlSimple = (t) => esc(t);

/** Admin to'lovni tasdiqlagach: post asosiy bot orqali admin chatiga ko'chiriladi va reklama rejalashtiriladi. */
export async function runAdOrder(app, o) {
  const { db } = app;
  const m = JSON.parse(o.meta || "{}");
  const admin = app.admins()[0];
  let src;
  if (m.photo) {
    // rasm ish izlovchilar botida — yuklab olib asosiy bot orqali qayta yuboriladi
    const token = db.get("seeker_token");
    const f = await app.fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(m.photo)}`).then((r) => r.json());
    const file = await app.fetch(`https://api.telegram.org/file/bot${token}/${f.result.file_path}`).then((r) => r.arrayBuffer());
    const fd = new FormData();
    fd.append("chat_id", String(admin));
    fd.append("photo", new Blob([file], { type: "image/jpeg" }), "ad.jpg");
    if (m.text) { fd.append("caption", m.text.slice(0, 1024)); fd.append("parse_mode", "HTML"); }
    const r = await app.fetch(`https://api.telegram.org/bot${app.env.BOT_TOKEN}/sendPhoto`, { method: "POST", body: fd }).then((x) => x.json());
    if (!r.ok) throw new Error(r.description || "rasm yuborilmadi");
    src = r.result;
  } else {
    src = await app.bot.send(admin, m.text);
  }
  // vaqt band bo'lib qolgan bo'lsa — keyingi bo'sh vaqt
  let at = m.at;
  const free = await freeSlots(db, m.ch, 12);
  if (!free.includes(at)) at = free.find((x) => x >= m.at) || free[0] || m.at;
  const r = await db.run("INSERT INTO ads(title, from_chat_id, from_message_id, buttons_json, channels_json, start_at, pin_hours, delete_hours, status, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    `Botdan #${o.id}`, admin, src.message_id, "[]", JSON.stringify(m.ch), at, m.pin ? 24 : 0, 0, "scheduled", now());
  await db.run("UPDATE orders SET status='running', meta=? WHERE id=?", JSON.stringify({ ...m, ad_id: r.lastId, at }), o.id);
  try { await app.bot.send(admin, `☝️ Reklama #${r.lastId} manbasi (buyurtma #${o.id}) — efirga chiqquncha o'chirmang. Vaqt: ${fmtSlot(at)}.`); } catch { /* */ }
  return { adId: r.lastId, at, moved: at !== m.at };
}

export const adSlotText = fmtSlot;

// ======================================================================= tugmalar
export async function adCallback(ctx, s, key, args) {
  const { db } = ctx;
  if (!key.startsWith("rk")) return false;
  if (!adsOn(db)) { await ctx.answer("Reklama qabul qilish hozircha yopiq", true); return true; }
  const st = await ctx.state();
  const ad = st.ad || { ch: [] };
  switch (key) {
    case "rk0": await startCard(ctx); return true;
    case "rkn": await ctx.setState({ ad: { ...ad, ch: ad.ch || [] } }); await channelsCard(ctx, ad); return true;
    case "rkc": {
      const all = (await db.all("SELECT chat_id FROM channels WHERE active=1 AND bot_ok=1")).map((c) => c.chat_id);
      let ch = ad.ch || [];
      if (args[0] === "all") ch = ch.length === all.length ? [] : all;
      else {
        const id = Number(args[0]);
        if (!all.includes(id)) return ctx.answer(), true;
        ch = ch.includes(id) ? ch.filter((x) => x !== id) : [...ch, id];
      }
      const next = { ...ad, ch };
      await ctx.setState({ ad: next });
      await channelsCard(ctx, next);
      return true;
    }
    case "rkt": if (!ad.ch?.length) { await ctx.answer("Kanal tanlang", true); return true; } await slotsCard(ctx, ad); return true;
    case "rks": {
      const next = { ...ad, at: Number(args[0]) };
      await ctx.setState({ ad: next });
      await ctx.card(`📣 <b>3/4. Tepaga qadash (pin)?</b>\n${fmtSlot(next.at)} · ${ad.ch.length} ta kanal`,
        kb([[[`Pinsiz · ${fmtSum(adPrice(db, ad.ch, false))}`, "rkp:0"]], [[`📌 24 soat pin · ${fmtSum(adPrice(db, ad.ch, true))}`, "rkp:24"]], [["⬅️ Vaqt", "rkt"]]]));
      return true;
    }
    case "rkp": {
      const next = { ...ad, pin: Number(args[0]) > 0 };
      await ctx.setState({ ad: next, action: "rk_content" });
      await ctx.card(["📣 <b>Reklama postini yuboring</b>", "", "Matn yoki rasm + izoh (bitta xabarda), kanalda qanday chiqishi kerak bo'lsa shunday.",
        "Havolalar va @username yozish mumkin."].join("\n"), kb([[["❌ Bekor qilish", "rk0"]]]));
      return true;
    }
    case "rky": {
      if (!ad.text || !ad.at || !ad.ch?.length) { await startCard(ctx); return true; }
      const price = adPrice(db, ad.ch, ad.pin);
      const r = await db.run("INSERT INTO orders(user_id, kind, job_id, price, status, created_at, meta) VALUES(?,?,?,?,'wait_pay',?,?)",
        ctx.userId, "ad", null, price, now(), JSON.stringify({ ch: ad.ch, at: ad.at, pin: ad.pin, text: ad.text, photo: ad.photo, ai: ad.ai }));
      await ctx.setState({ action: "em_receipt", order: r.lastId, ad: null });
      await ctx.card([`🧾 <b>Buyurtma #${r.lastId}</b> — 📣 reklama`, summary(db, ad), "", "💳 <b>To'lov:</b>", esc(String(db.get("emp_pay_info") || "")), "",
        "To'lagach, <b>chek rasmini (skrinshot)</b> shu chatga yuboring — admin tekshirib, reklamani tasdiqlaydi.",
        "<i>Reklama qabul qilinmasa, pul to'liq qaytariladi.</i>"].join("\n"), kb([[["❌ Bekor qilish", `ebx:${r.lastId}`]]]));
      return true;
    }
    default: return false;
  }
}

export const AD_INPUTS = { rk_content: onContent };
