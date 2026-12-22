// Raqam obro'si: shikoyatlar va AI aniqlagan firibgarliklar telefon bo'yicha yig'iladi.
// Chegara oshsa — raqam «shubhali»: yangi e'lonlari ushlab turiladi va adminga tugmalar bilan xabar boradi.
// Qora ro'yxatga qo'shish faqat admin tasdig'i bilan (bot o'zi hech kimni bloklamaydi).
import { now } from "./db.js";
import { fmtPhone } from "./leads.js";
import { kb } from "./tg.js";

export const SCAM_LIMIT = 2, COMPLAINT_LIMIT = 3;

export const phonesOf = (post) => String(post?.phones_key || "").split(",").filter((p) => /^\d{9}$/.test(p));

/** Hodisani yozadi (kind: 'scam' | 'complaint'); chegaradan oshsa — adminga bir marta xabar. */
export async function markPhones(app, phones, kind, postId = null) {
  const { db } = app;
  const col = kind === "scam" ? "scams" : "complaints";
  for (const ph of [...new Set(phones)]) {
    await db.run(`INSERT INTO phone_rep(phone, ${col}, updated_at) VALUES(?, 1, ?) ON CONFLICT(phone) DO UPDATE SET ${col}=${col}+1, updated_at=excluded.updated_at`, ph, now());
    const r = await db.one("SELECT * FROM phone_rep WHERE phone=?", ph);
    if (!r || r.status) continue; // allaqachon ko'rib chiqilgan (ishonchli / bloklangan / shubhali)
    if (r.scams >= SCAM_LIMIT || r.complaints >= COMPLAINT_LIMIT) {
      await db.run("UPDATE phone_rep SET status='suspect', flagged_at=? WHERE phone=?", now(), ph);
      const n = (await db.one("SELECT COUNT(*) AS c FROM post_phones WHERE phone=?", ph)).c;
      const text = [`🕵️ <b>Shubhali raqam:</b> <code>${fmtPhone(ph)}</code>`,
        `AI firibgarlik deb topgan e'lonlari: ${r.scams} · ish izlovchilar shikoyati: ${r.complaints} · so'nggi e'lonlari: ${n}`,
        postId ? `Oxirgi holat: post #${postId}` : "", "",
        "Shu raqamli yangi e'lonlar sizning qaroringizgacha <b>ushlab turiladi</b> (kanalga chiqmaydi).",
        "Bot ichida bu raqamli e'lonlarda «⚠️ shikoyatlar bor» ogohlantirishi ko'rinadi."].filter(Boolean).join("\n");
      const markup = kb([[["🚫 Qora ro'yxatga", `pr:bl:${ph}`], ["✅ Ishonchli", `pr:ok:${ph}`]]]);
      for (const id of app.admins()) { try { await app.bot.send(id, text, { reply_markup: markup }); } catch { /* */ } }
    }
  }
}

/** Postdagi raqamlardan biri shubhali bo'lsa — true (ushlab turish uchun). */
export async function hasSuspect(db, phones) {
  if (!phones.length) return false;
  const r = await db.one(`SELECT 1 AS x FROM phone_rep WHERE status='suspect' AND phone IN (${phones.map(() => "?").join(",")}) LIMIT 1`, ...phones);
  return !!r;
}

/** Bot kartochkasi uchun ogohlantirish (shubhali yoki shikoyati ko'p raqam). */
export async function warnLine(db, post) {
  const phones = phonesOf(post);
  if (!phones.length) return "";
  const r = await db.one(`SELECT MAX(status='suspect') AS s, MAX(complaints) AS c FROM phone_rep WHERE status<>'trusted' AND phone IN (${phones.map(() => "?").join(",")})`, ...phones);
  if (r?.s) return "⚠️ <b>Bu raqam bo'yicha shikoyatlar bor — ehtiyot bo'ling, oldindan pul to'lamang.</b>";
  if ((r?.c || 0) >= 1) return "⚠️ <i>Bu raqam bo'yicha shikoyat tushgan.</i>";
  return "";
}

/** Admin qarori: bl — qora ro'yxat (ushlangan e'lonlar rad etiladi), ok — ishonchli (ushlanganlar qayta ishlanadi). */
export async function decidePhone(app, ph, op) {
  const { db } = app;
  if (op === "bl") {
    await db.batch([["INSERT OR IGNORE INTO blacklist(value, kind, added_at) VALUES(?,?,?)", ph, "phone", now()],
      ["UPDATE phone_rep SET status='blocked' WHERE phone=?", ph]]);
  } else {
    await db.run("UPDATE phone_rep SET status='trusted' WHERE phone=?", ph);
  }
  // ushlab turilgan e'lonlar
  const held = await db.all("SELECT p.id FROM posts p JOIN post_phones pp ON pp.post_id=p.id WHERE pp.phone=? AND p.status='hold'", ph);
  if (held.length) {
    await db.batch(held.map((h) => op === "bl"
      ? ["UPDATE posts SET status='rejected', reject_reason='blacklist', reject_detail=? WHERE id=?", ph, h.id]
      : ["UPDATE posts SET status='new' WHERE id=?", h.id]));
  }
  return held.length;
}

