// Admin panel: reklama (yaratish, rejalashtirish, kalendar, narxlar, hisobot).
import * as F from "../filters.js";
import { AIError } from "../ai.js";
import { now } from "../db.js";
import { TZ_OFFSET, inWindow, localDayStart, localNow } from "../publisher.js";
import { back, esc, fmtNum, kb, on, onInput, parseIntIn, toHtml } from "./core.js";
import { parseButtons } from "./content.js";

const fmtWhen = (ts, year = false) => {
  const t = localNow(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(t.d)}.${p(t.mo)}${year ? "." + t.y : ""} ${t.hm}`;
};

async function adsMenu(ctx) {
  const rows = await ctx.db.all("SELECT * FROM ads WHERE status IN ('scheduled','posting','running') ORDER BY start_at");
  const lines = ["💰 <b>Reklama</b>", ""];
  const buttons = [];
  for (const a of rows) {
    const icon = a.status === "scheduled" ? "🕒" : "▶️";
    lines.push(`${icon} #${a.id} ${esc(a.title || "")} — ${fmtWhen(a.start_at)}, ${JSON.parse(a.channels_json).length} kanal`);
    buttons.push([[`${icon} #${a.id} ${String(a.title || "").slice(0, 30)}`, `adv:${a.id}`]]);
  }
  if (!rows.length) lines.push("Rejalashtirilgan reklama yo'q.");
  await ctx.show(lines.join("\n"), kb([...buttons, [["➕ Yangi reklama", "adn"]], [["📜 Tugaganlar", "adh"], ["💵 Narxlar", "adp"]], back()]));
}
on("ad", adsMenu);

on("adh", async (ctx) => {
  const rows = await ctx.db.all("SELECT * FROM ads WHERE status IN ('done','cancelled') ORDER BY id DESC LIMIT 15");
  await ctx.show("📜 <b>Tugagan reklamalar</b>", kb([...rows.map((a) => [[`${a.status === "done" ? "✅" : "✖️"} #${a.id} ${String(a.title).slice(0, 30)}`, `adv:${a.id}`]]), back("ad")]));
});

on("adv:", async (ctx, [id]) => {
  const a = await ctx.db.one("SELECT * FROM ads WHERE id=?", Number(id));
  if (!a) return ctx.answer("Topilmadi");
  const chans = JSON.parse(a.channels_json);
  const titles = (await ctx.db.all(`SELECT title FROM channels WHERE chat_id IN (${chans.map(() => "?").join(",") || "NULL"})`, ...chans)).map((r) => esc(r.title));
  const status = { scheduled: "🕒 rejalashtirilgan", posting: "▶️ joylanmoqda", running: "▶️ efirda", done: "✅ tugagan", cancelled: "✖️ bekor qilingan" }[a.status];
  const text = [
    `💰 <b>Reklama #${a.id}</b> — ${esc(a.title)}`,
    `Holat: ${status}`, `Vaqt: ${fmtWhen(a.start_at, true)}`,
    a.pin_hours ? `Pin: ${a.pin_hours} soat` : "Pin: yo'q",
    a.delete_hours ? `O'chirish: ${a.delete_hours} soatdan keyin` : "O'chirish: yo'q",
    `Kanallar: ${titles.join(", ")}`,
  ].join("\n");
  const rows = [[["👁 Ko'rib chiqish", `adpv:${a.id}`]]];
  if (a.status === "scheduled") rows.push([["✖️ Bekor qilish", `adc:${a.id}`]]);
  if (["running", "done"].includes(a.status)) rows.push([["📊 Hisobot", `adr:${a.id}`]]);
  await ctx.show(text, kb([...rows, back("ad")]));
});

on("adpv:", async (ctx, [id]) => {
  const a = await ctx.db.one("SELECT * FROM ads WHERE id=?", Number(id));
  try {
    await ctx.bot.call("copyMessage", { chat_id: ctx.chatId, from_chat_id: a.from_chat_id, message_id: a.from_message_id,
      reply_markup: ctx.app.publisher.markup(null, JSON.parse(a.buttons_json || "[]")) });
  } catch (e) {
    await ctx.reply(`⚠️ Reklama xabari topilmadi (o'chirilgan bo'lishi mumkin): ${esc(e.message)}`);
  }
  await ctx.answer();
});
on("adc:", async (ctx, [id]) => {
  await ctx.db.run("UPDATE ads SET status='cancelled' WHERE id=? AND status='scheduled'", Number(id));
  await ctx.answer("Bekor qilindi");
  await adsMenu(ctx);
});
on("adr:", async (ctx, [id]) => {
  await ctx.answer("Hisoblanmoqda…");
  await ctx.reply(await ctx.app.jobs.adReport(Number(id)), kb([back("ad")]));
});

on("adp", async (ctx) => {
  await ctx.answer("Hisoblanmoqda…");
  const rate = Number(ctx.db.get("ad_price_per_1000") || 0);
  const chans = await ctx.db.all("SELECT chat_id, title FROM channels WHERE active=1 ORDER BY title LIMIT 30");
  const lines = ["💵 <b>Reklama narxlari</b>", `1000 obunachi uchun: <b>${fmtNum(rate)} so'm</b>`, ""];
  let total = 0;
  for (const c of chans) {
    let n = 0;
    try { n = await ctx.bot.call("getChatMemberCount", { chat_id: c.chat_id }); } catch { /* */ }
    const price = Math.round((n / 1000) * rate / 1000) * 1000;
    total += price;
    lines.push(`• ${esc(c.title || "")}: ${fmtNum(n)} obunachi → <b>${fmtNum(price)}</b> so'm`);
  }
  lines.push("", `🔥 Hamma kanallar: <b>${fmtNum(total)}</b> so'm`, "",
    `Kunlik limit: ${ctx.db.get("ads_daily_limit")} ta/kanal · Oraliq: ${ctx.db.get("ads_gap_minutes")} daq.`);
  await ctx.reply(lines.join("\n"), kb([
    [["✏️ Narx (1000 obunachi)", "set:ad_price_per_1000"]],
    [["📈 Kunlik limit", "set:ads_daily_limit"], ["↔️ Oraliq", "set:ads_gap_minutes"]], back("ad")]));
});

// ======================================================================= yangi reklama
on("adn", (ctx) => ctx.ask("ad_post",
  "1/6. Reklama postini yuboring (matn, rasm yoki video — xuddi kanalda chiqishi kerak bo'lgan ko'rinishda).\n"
  + "⚠️ Reklama efirga chiqquncha bu xabarni o'chirmang."));

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function downloadPhoto(ctx, photo) {
  // ~800px dan katta bo'lmagan eng yirik o'lcham (tezroq va AI uchun yetarli)
  const size = [...photo].reverse().find((p) => Math.max(p.width, p.height) <= 1000) || photo[0];
  const f = await ctx.bot.call("getFile", { file_id: size.file_id });
  const r = await ctx.app.fetch(`https://api.telegram.org/file/bot${ctx.app.env.BOT_TOKEN}/${f.file_path}`);
  if (!r.ok) throw new Error(`rasm yuklanmadi (${r.status})`);
  return { base64: toBase64(await r.arrayBuffer()), mediaType: "image/jpeg" };
}

onInput("ad_post", async (ctx, data, msg) => {
  const raw = msg.text ?? msg.caption ?? "";
  const text = toHtml(raw, msg.entities || msg.caption_entities);
  let note = "";
  let image = null;
  if (msg.photo) {
    try { image = await downloadPhoto(ctx, msg.photo); } catch (e) { note += `\n⚠️ Rasmni AI ko'ra olmadi (${esc(e.message)}). O'zingiz tekshiring.`; }
  } else if (msg.video || msg.animation || msg.document) {
    note = "\n⚠️ Video/fayl ichini AI tekshira olmaydi — uni o'zingiz ko'rib chiqing.";
  }
  const w = F.findWord(await ctx.db.words("halal"), raw);
  if (w) {
    await ctx.clearState();
    return ctx.reply(`🕌 Reklama halollik filtridan o'tmadi: «${esc(w)}».\nTuzatib, qaytadan yuboring.`, kb([back("ad")]));
  }
  await ctx.app.ai.load();
  if (ctx.db.get("ai_enabled") && ctx.app.ai.available) {
    await ctx.reply("🔎 AI tekshirmoqda…");
    let res;
    try {
      res = await ctx.app.ai.checkAd(text, image);
    } catch (e) {
      if (!(e instanceof AIError)) throw e;
      res = undefined;
      note += image
        ? "\n⚠️ Rasmni ko'ra oladigan AI yo'q yoki ishlamadi — rasmni o'zingiz tekshiring (🤖 AI bo'limida Gemini yoki Claude qo'shsangiz, rasm ham tekshiriladi)."
        : `\n⚠️ AI tekshira olmadi (${esc(e.message.slice(0, 200))}). O'zingiz ko'rib chiqing.`;
      if (image) {
        try { res = await ctx.app.ai.checkAd(text, null); } catch { /* matn ham tekshirilmadi */ }
      }
    }
    if (res === null || (res && !res.halal_ok)) {
      await ctx.clearState();
      return ctx.reply(`🕌 Reklama halollik filtridan o'tmadi: ${esc(res ? res.reason : "AI rad etdi")}`, kb([back("ad")]));
    }
  }
  await ctx.setState({ action: "ad_buttons", from_chat_id: msg.chat.id, from_message_id: msg.message_id });
  await ctx.reply("✅ Halollik tekshiruvidan o'tdi." + note + "\n\n"
    + "2/6. Reklama tugmalari: har bir qatorda <code>Matn | https://havola</code>.\nTugma kerak bo'lmasa: <code>-</code>");
});

async function channelPicker(ctx, selected, edit) {
  const chans = await ctx.db.all("SELECT chat_id, title FROM channels WHERE active=1 AND bot_ok=1 ORDER BY title");
  const rows = chans.map((c) => [[(selected.includes(c.chat_id) ? "☑️ " : "▫️ ") + String(c.title || "").slice(0, 35), `adch:${c.chat_id}`]]);
  rows.push([["🔥 Hammasi", "adch:all"], ["✅ Tayyor", "adch:ok"]]);
  const text = `3/6. Kanallarni tanlang (tanlangan: ${selected.length})`;
  if (edit) await ctx.show(text, kb(rows));
  else await ctx.reply(text, kb(rows));
}

onInput("ad_buttons", async (ctx, data, msg) => {
  const rows = (msg.text || "").trim() === "-" ? [] : parseButtons(msg.text, "\u0000").map((r) => r);
  await ctx.updateState({ action: "ad_channels", buttons: rows, channels: [] });
  await channelPicker(ctx, [], false);
});
onInput("ad_channels", (ctx) => ctx.reply("Yuqoridagi tugmalardan kanallarni tanlang va «✅ Tayyor»ni bosing."));

on("adch:", async (ctx, [val]) => {
  const data = await ctx.state();
  if (data?.action !== "ad_channels") return ctx.answer();
  let selected = [...(data.channels || [])];
  if (val === "ok") {
    if (!selected.length) return ctx.answer("Kamida bitta kanal tanlang", true);
    await ctx.updateState({ action: "ad_time" });
    await ctx.reply("4/6. Reklama vaqti: <code>hozir</code>, <code>18:30</code> (bugun/ertaga) yoki <code>25.12 10:00</code>");
    return ctx.answer();
  }
  if (val === "all") selected = (await ctx.db.all("SELECT chat_id FROM channels WHERE active=1 AND bot_ok=1")).map((c) => c.chat_id);
  else {
    const cid = Number(val);
    selected = selected.includes(cid) ? selected.filter((c) => c !== cid) : [...selected, cid];
  }
  await ctx.updateState({ channels: selected });
  await channelPicker(ctx, selected, true);
});

/** Mahalliy vaqtni (UTC+5) unix vaqtga aylantiradi. */
export function parseWhen(text, nowTs = now()) {
  const t = String(text || "").trim().toLowerCase();
  if (t === "hozir" || t === "now") return nowTs;
  const local = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h, mi) / 1000 - TZ_OFFSET;
  const cur = localNow(nowTs);
  let m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (m) {
    if (Number(m[1]) > 23 || Number(m[2]) > 59) return null;
    const ts = local(cur.y, cur.mo, cur.d, Number(m[1]), Number(m[2]));
    return ts > nowTs ? ts : ts + 86400;
  }
  m = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+(\d{1,2}):(\d{2})$/.exec(t);
  if (m) {
    const [d, mo, h, mi] = [m[1], m[2], m[4], m[5]].map(Number);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
    let y = m[3] ? Number(m[3]) : cur.y;
    let ts = local(y, mo, d, h, mi);
    if (ts < nowTs - 300 && !m[3]) ts = local(y + 1, mo, d, h, mi);
    return ts;
  }
  return null;
}

/** Bir vaqtga ikki reklama tushmasligi va kunlik limitni tekshiradi. */
async function checkCalendar(ctx, channels, start) {
  const gap = Number(ctx.db.get("ads_gap_minutes")) * 60;
  const limit = Number(ctx.db.get("ads_daily_limit"));
  const d0 = localDayStart(start), d1 = d0 + 86400;
  const others = await ctx.db.all("SELECT * FROM ads WHERE status IN ('scheduled','posting','running','done') AND start_at BETWEEN ? AND ?", d0 - gap, d1 + gap);
  const problems = [];
  for (const ch of channels) {
    const title = esc((await ctx.db.one("SELECT title FROM channels WHERE chat_id=?", ch))?.title || ch);
    const same = others.filter((a) => JSON.parse(a.channels_json).includes(ch));
    if (same.filter((a) => a.start_at >= d0 && a.start_at < d1).length >= limit) {
      problems.push(`• ${title}: bu kunga ${limit} ta reklama limiti to'lgan`);
      continue;
    }
    const near = same.find((a) => Math.abs(a.start_at - start) < gap);
    if (near) problems.push(`• ${title}: ${localNow(near.start_at).hm} da boshqa reklama bor (#${near.id})`);
  }
  return problems;
}

onInput("ad_time", async (ctx, data, msg) => {
  const start = parseWhen(msg.text);
  if (!start) return ctx.reply("Format: <code>hozir</code>, <code>18:30</code> yoki <code>25.12 10:00</code>");
  const problems = await checkCalendar(ctx, data.channels, start);
  if (problems.length) return ctx.reply("📅 Bu vaqt band:\n" + problems.join("\n") + "\n\nBoshqa vaqt yuboring.");
  const t = localNow(start);
  let warn = "";
  if (inWindow(t.hm, ctx.db.get("night_start"), ctx.db.get("night_end"))) warn = "\n⚠️ Bu vaqt tungi tanaffusga to'g'ri keladi.";
  if (t.wd === 4 && inWindow(t.hm, ctx.db.get("juma_start"), ctx.db.get("juma_end"))) warn = "\n⚠️ Bu vaqt Juma namozi vaqtiga to'g'ri keladi. Boshqa vaqtni tanlash tavsiya etiladi.";
  await ctx.updateState({ action: "ad_pin", start_at: start });
  await ctx.reply(`🕒 ${fmtWhen(start, true)}${warn}\n\n5/6. Necha soat pin qilib turilsin? (<code>0</code> — pin qilinmaydi)`);
});
onInput("ad_pin", async (ctx, data, msg) => {
  await ctx.updateState({ action: "ad_delete", pin_hours: parseIntIn(msg.text, 0, 168) });
  await ctx.reply("6/6. Necha soatdan keyin o'chirilsin? (<code>0</code> — o'chirilmaydi, ko'pi bilan 47 — Telegram botlarga 48 soatdan eski xabarni o'chirishga ruxsat bermaydi)");
});
onInput("ad_delete", async (ctx, data, msg) => {
  await ctx.updateState({ action: "ad_title", delete_hours: parseIntIn(msg.text, 0, 47) });
  await ctx.reply("Oxirgi qadam: reklama uchun qisqa nom (mijoz yoki mahsulot), hisobotlarda ko'rinadi.");
});
onInput("ad_title", async (ctx, data, msg) => {
  const title = (msg.text || "Reklama").trim().slice(0, 60);
  const r = await ctx.db.run(
    "INSERT INTO ads(title, from_chat_id, from_message_id, buttons_json, channels_json, start_at, pin_hours, delete_hours, status, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    title, data.from_chat_id, data.from_message_id, JSON.stringify(data.buttons || []), JSON.stringify(data.channels),
    data.start_at, data.pin_hours, data.delete_hours, "scheduled", now());
  await ctx.clearState();
  await ctx.reply(`✅ Reklama #${r.lastId} «${esc(title)}» rejalashtirildi: ${fmtWhen(data.start_at, true)}, ${data.channels.length} ta kanal.`,
    kb([[["💰 Reklama", "ad"]], back()]));
});
