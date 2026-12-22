// Admin panel: ish izlovchilar boti (token, holat, statistika, sozlamalar) va shikoyatlar.
import { decidePhone } from "../phonerep.js";
import { now } from "../db.js";
import * as F from "../filters.js";
import { removePosts } from "../remove.js";
import { localDayStart } from "../publisher.js";
import { ensureSeekerWebhook } from "../seekersetup.js";
import { back, esc, fmtNum, kb, on, onInput } from "./core.js";

async function seekView(ctx, note = "") {
  const { db } = ctx;
  const u = db.get("seeker_username");
  const t = now();
  const st = await db.one(`SELECT COUNT(*) AS n, SUM(active=1 AND blocked=0) AS act, SUM(mode='daily' AND active=1) AS daily, SUM(active=0 AND blocked=0) AS off, SUM(keywords<>'') AS learned, SUM(resume IS NOT NULL) AS rz,
    SUM(joined_at>=?) AS today, SUM(blocked) AS blocked FROM seekers`, localDayStart()) || {};
  const sent = await db.one("SELECT COUNT(*) AS c FROM seek_match WHERE sent=1 AND sent_at>=?", localDayStart());
  const cmp = await db.one("SELECT COUNT(DISTINCT post_id) AS c FROM complaints WHERE at>=?", t - 7 * 86400);
  const top = await db.all("SELECT q, n FROM seek_queries ORDER BY n DESC LIMIT 8");
  const rf = await db.one("SELECT SUM(ref_by IS NOT NULL) AS came, SUM(ref_ok) AS ok FROM seekers WHERE joined_at>=?", t - 30 * 86400) || {};
  const topRef = await db.all("SELECT user_id, first_name, ref_n FROM seekers WHERE ref_n>0 ORDER BY ref_n DESC LIMIT 3");
  const ap = await db.one("SELECT COUNT(*) AS n, SUM(outcome='h') AS h, SUM(outcome IS NOT NULL) AS ans FROM seek_apply WHERE at>=?", t - 30 * 86400) || {};
  const wh = db.get("seeker_webhook") || {};
  const lines = ["👤 <b>Ish izlovchilar boti</b>", ""];
  if (!db.get("seeker_token")) {
    lines.push("Bot hali ulanmagan.", "",
      "1. Telegram'da @BotFather ga kiring → /newbot → nom (masalan <code>Bizda ish — vakansiyalar</code>) → username (…bot bilan tugaydi).",
      "2. BotFather bergan <b>tokenni</b> «🔑 Tokenni kiritish» orqali shu botga yuboring — xabaringiz darhol o'chiriladi.",
      "Qolganini (webhook, buyruqlar, tavsif) men o'zim sozlayman. Obunani asosiy bot tekshiradi — yangi botni kanalga admin qilish shart emas.");
  } else {
    lines.push(`Bot: @${esc(u || "?")} · ${db.get("seeker_enabled") === false ? "⏸ o'chirilgan" : "✅ ishlayapti"}${wh.error ? ` · ⚠️ webhook: ${esc(wh.error)}` : ""}`, "",
      `Foydalanuvchilar: <b>${fmtNum(st.n || 0)}</b> (bugun +${st.today || 0}) · faol: ${st.act || 0} · botni bloklagan: ${st.blocked || 0}`,
      `Xabarlar: avtomatik ${(st.act || 0) - (st.daily || 0)} · faqat kechqurun ${st.daily || 0} · o'chirgan ${st.off || 0}`,
      `Qiziqishi aniqlanganlar (👍 yoki qidiruvdan): ${st.learned || 0}`,
      `Rezyume to'ldirganlar: ${st.rz || 0}`,
      `Bugun yuborilgan vakansiyalar: ${fmtNum(sent?.c || 0)}`,
      `Shikoyatlar (7 kun): ${cmp?.c || 0}`,
      `👥 Do'st taklifi bilan (30 kun): ${rf.came || 0} keldi, ${rf.ok || 0} obuna bo'ldi${topRef.length ? " · eng faollar: " + topRef.map((r) => `${esc(r.first_name || String(r.user_id))} (${r.ref_n})`).join(", ") : ""}`,
      `📨 Murojaatlar (30 kun): ${ap.n || 0} · javob berganlar: ${ap.ans || 0} · 🎉 ishga kirganlar: ${ap.h || 0}`, "",
      "<b>Eng ko'p qidirilgan:</b>", top.length ? top.map((r) => `• ${esc(r.q)} — ${r.n}`).join("\n") : "—");
  }
  lines.push("", `📢 Majburiy obuna: ${db.get("seeker_require_sub") === false ? "❌" : "✅"}`,
    `📰 Foydalanuvchilarga kunlik to'plam: ${db.get("seeker_digest_time") || "19:00"}`,
    `📰 Kanallarda kunlik dayjest: ${db.get("channel_digest") === false ? "❌" : "✅ " + (db.get("channel_digest_time") || "20:00")}`,
    `🏆 Haftalik TOP-10 (yakshanba): ${db.get("weekly_top") === false ? "❌" : "✅ " + (db.get("weekly_top_time") || "18:00")}`,
    `🔎 Kanal postlarida «Menga mos ish» tugmasi: ${db.get("seeker_channel_button") === false ? "❌" : "✅"}`,
    `🔔 Kuniga darhol yuboriladigan xabarlar (bir kishiga): ${db.get("seeker_instant_cap") || 3} ta`);
  if (note) lines.push("", note);
  const rows = [[[db.get("seeker_token") ? "🔑 Tokenni almashtirish" : "🔑 Tokenni kiritish", "skt"]]];
  if (db.get("seeker_token")) rows.push([[db.get("seeker_enabled") === false ? "▶️ Yoqish" : "⏸ To'xtatish", "skon"], ["🔄 Qayta sozlash", "skw"]]);
  rows.push([["📢 Majburiy obuna: " + (db.get("seeker_require_sub") === false ? "❌" : "✅"), "skrs"]]);
  rows.push([["🕘 To'plam vaqti", "sktm:u"], ["📰 Dayjest vaqti", "sktm:c"]]);
  rows.push([["📰 Kanal dayjesti: " + (db.get("channel_digest") === false ? "❌" : "✅"), "skcd"], ["🔎 Kanal tugmasi: " + (db.get("seeker_channel_button") === false ? "❌" : "✅"), "skcb"]]);
  rows.push([["🏆 Haftalik TOP-10: " + (db.get("weekly_top") === false ? "❌" : "✅"), "sktp"]]);
  rows.push([["🔔 Kuniga darhol: " + (db.get("seeker_instant_cap") || 3) + " ▸", "skic"]]);
  if (db.get("seeker_token")) rows.push([["🏢 Ish beruvchilar", "ep"]]);
  rows.push(back());
  return ctx.show(lines.join("\n"), kb(rows));
}

on("sk", (ctx) => seekView(ctx));
on("skt", (ctx) => ctx.ask("seeker_token", "🔑 Yangi botning tokenini yuboring (BotFather bergan, masalan <code>123456:AA…</code>).\nXabaringiz darhol o'chiriladi."));
on("skon", async (ctx) => { await ctx.db.set("seeker_enabled", ctx.db.get("seeker_enabled") === false); return seekView(ctx); });
on("skrs", async (ctx) => { await ctx.db.set("seeker_require_sub", ctx.db.get("seeker_require_sub") === false); return seekView(ctx); });
on("skcb", async (ctx) => { await ctx.db.set("seeker_channel_button", ctx.db.get("seeker_channel_button") === false); return seekView(ctx); });
on("skic", async (ctx) => {
  const steps = [1, 2, 3, 5, 8];
  const cur = Number(ctx.db.get("seeker_instant_cap")) || 3;
  await ctx.db.set("seeker_instant_cap", steps[(steps.indexOf(cur) + 1) % steps.length] || 3);
  return seekView(ctx);
});
on("sktp", async (ctx) => { await ctx.db.set("weekly_top", ctx.db.get("weekly_top") === false); return seekView(ctx); });
on("skcd", async (ctx) => { await ctx.db.set("channel_digest", ctx.db.get("channel_digest") === false); return seekView(ctx); });
on("skw", async (ctx) => {
  const r = await ensureSeekerWebhook(ctx.app, true);
  return seekView(ctx, r?.ok ? "✅ Qayta sozlandi." : `❌ ${esc(r?.error || "xato")}`);
});
on("sktm:", (ctx, [k]) => ctx.ask("seek_time", k === "c" ? "📰 Kanallardagi kunlik dayjest vaqti (masalan <code>20:00</code>):" : "🕘 Foydalanuvchilarga kunlik to'plam yuboriladigan vaqt (masalan <code>19:00</code>):", { k }));
onInput("seek_time", async (ctx, data, msg) => {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(msg.text || "");
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return ctx.reply("Format: <code>19:00</code>");
  await ctx.db.set(data.k === "c" ? "channel_digest_time" : "seeker_digest_time", `${m[1].padStart(2, "0")}:${m[2]}`);
  await ctx.clearState();
  return seekView(ctx, "✅ Saqlandi.");
});
onInput("seeker_token", async (ctx, data, msg) => {
  const token = String(msg.text || "").trim();
  await ctx.deleteIncoming();
  if (token === ctx.app.env.BOT_TOKEN) return ctx.reply("Bu — asosiy botning tokeni. Ish izlovchilar uchun @BotFather'da <b>yangi</b> bot oching.");
  if (!/^\d{6,12}:[\w-]{30,60}$/.test(token)) return ctx.reply("Bu tokenga o'xshamaydi. BotFather bergan tokenni to'liq yuboring.");
  const old = ctx.db.get("seeker_token");
  await ctx.db.set("seeker_token", token);
  const r = await ensureSeekerWebhook(ctx.app, true);
  if (!r?.ok) {
    await ctx.db.set("seeker_token", old || null);
    return ctx.reply(`❌ Bot ulanmadi: ${esc(r?.error || "xato")}\nTokenni tekshirib qayta yuboring.`);
  }
  await ctx.clearState();
  return seekView(ctx, `✅ @${esc(r.bot_username)} ulandi va sozlandi. Botni ochib /start bosib ko'ring.`);
});

// ------------------------------------------------------------------ shikoyatlar
on("pr:", async (ctx, [op, ph]) => {
  if (!["bl", "ok"].includes(op) || !/^\d{9}$/.test(ph)) return ctx.answer();
  const n = await decidePhone(ctx.app, ph, op);
  return ctx.show(op === "bl"
    ? `🚫 <code>${ph}</code> qora ro'yxatga qo'shildi. Ushlab turilgan ${n} ta e'lon rad etildi; bu raqamli yangi e'lonlar joylanmaydi.`
    : `✅ <code>${ph}</code> ishonchli deb belgilandi. Ushlab turilgan ${n} ta e'lon qayta tekshiruvga yuborildi.`);
});

on("cmp:", async (ctx, [op, id]) => {
  const postId = Number(id);
  const post = await ctx.db.one("SELECT * FROM posts WHERE id=?", postId);
  let note = "";
  if (op === "rm") {
    const r = await removePosts(ctx.app, [postId], "admin: shikoyat");
    note = `🗑 Post #${postId} kanallardan olib tashlandi (${r[r.length - 1]?.[1] ?? 0} ta xabar).`;
  } else if (op === "bl" && post) {
    const d = post.data_json ? JSON.parse(post.data_json) : {};
    const phones = [...new Set([...(d.phones || []).map(F.digitsOf), ...F.extractPhones(post.raw_text || "")].filter((p) => p.length === 9))];
    await ctx.db.batch(phones.map((p) => ["INSERT OR IGNORE INTO blacklist(value, kind, added_at) VALUES(?,?,?)", p, "phone", now()]));
    note = phones.length ? `🚫 Qora ro'yxatga qo'shildi: ${phones.join(", ")}. Bu raqamli yangi e'lonlar joylanmaydi.` : "Postda telefon raqami topilmadi.";
  } else note = "✅ Belgilandi: hammasi joyida.";
  // 2 — tasdiqlangan: bot ichida ko'rsatilmaydi; 1 — hammasi joyida: yana ko'rsatiladi
  await ctx.db.run("UPDATE complaints SET resolved=? WHERE post_id=?", op === "ok" ? 1 : 2, postId);
  const keep = op === "ok" ? [] : [[["✅ Hammasi joyida", `cmp:ok:${postId}`]]];
  return ctx.show(`${note}\n\nPost #${postId}`, keep.length ? kb(keep) : undefined);
});
