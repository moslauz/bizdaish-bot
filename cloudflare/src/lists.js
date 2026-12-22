// Kun yakuni: navbatda qolib ketgan vakansiyalar 20 talik ro'yxat-postlarga yig'iladi (birortasi behuda eskirmasin),
// har biri botda ochiladi. Kunlik limitni ko'rishlarga qarab haftalik moslash ham shu yerda.
import { now } from "./db.js";
import { esc, visibleLen } from "./formatter.js";
import { localDayStart, localNow } from "./publisher.js";
import { REGION_BY_SLUG, rname } from "./regions.js";
import { kb } from "./tg.js";

export const PER_LIST = 20;

function line(bot, p, d, n) {
  const title = esc(String(d.title || d.profession || "Vakansiya").slice(0, 60));
  const extra = [d.salary_text, d.location || rname(p.region)].filter(Boolean).map((x) => esc(String(x).slice(0, 40))).join(" · ");
  return `${n}. <a href="https://t.me/${bot}?start=v${p.id}">${title}</a>${extra ? " — " + extra : ""}`;
}

/**
 * Bitta kanal uchun ro'yxat-postlar matni. Umumiy kanalda — viloyatlar bo'yicha guruhlab.
 * Qaytaradi: {texts: [..], ids: [post_id..], more: ro'yxatga sig'maganlar soni}
 */
export function buildLists(bot, rows, { general = false, maxLists = 5 } = {}) {
  const items = rows.map((r) => ({ p: r, d: JSON.parse(r.data_json) }));
  if (general) items.sort((a, b) => String(a.p.region).localeCompare(String(b.p.region)));
  const cap = PER_LIST * maxLists;
  const take = items.slice(0, cap);
  const more = items.length - take.length;
  const chunks = [];
  for (let i = 0; i < take.length; i += PER_LIST) chunks.push(take.slice(i, i + PER_LIST));
  const t = localNow();
  const texts = chunks.map((chunk, ci) => {
    const lines = [`📋 <b>Kun yakuni: yana ${take.length} ta vakansiya</b>${chunks.length > 1 ? ` (${ci + 1}/${chunks.length})` : ""} — ${String(t.d).padStart(2, "0")}.${String(t.mo).padStart(2, "0")}`, ""];
    let reg = null;
    chunk.forEach((x, i) => {
      if (general && x.p.region !== reg) {
        reg = x.p.region;
        lines.push(`${i ? "\n" : ""}📍 <b>${esc(REGION_BY_SLUG[reg]?.name || rname(reg))}</b>`);
      }
      lines.push(line(bot, x.p, x.d, ci * PER_LIST + i + 1));
    });
    lines.push("", "👆 Vakansiyani bosing — to'liq ma'lumot va aloqa botda ochiladi.");
    if (ci === chunks.length - 1 && more > 0) lines.push(`🔎 Yana <b>${more}</b> ta vakansiya — botda qidiring: @${bot}`);
    let text = lines.join("\n");
    // Telegram chegarasi (4096) — juda uzun bo'lsa oxirgi satrlar qisqaradi
    while (visibleLen(text) > 3900 && lines.length > 6) { lines.splice(lines.length - 4, 1); text = lines.join("\n"); }
    return text;
  });
  return { texts, ids: take.map((x) => x.p.id), more };
}

/** Kun yakunidagi ro'yxatlar (har kanalga kuniga bir marta, belgilangan vaqtdan keyin). */
export async function dailyLists(jobs) {
  const { db } = jobs;
  if (db.get("day_lists") === false) return 0;
  const bot = db.get("seeker_username");
  if (!bot || db.get("seeker_enabled") === false) return 0;
  const t = localNow();
  const at = db.get("day_lists_time") || "21:00";
  if (t.hm < at || jobs.publisher.pauseReason()) return 0;
  const done = db.get("day_lists_done") || {};
  const general = db.get("general_channel_id");
  const maxLists = Number(db.get("day_lists_max")) || 5;
  let sent = 0;
  // viloyat kanali bor viloyatlar — ularning e'lonlari o'sha kanal ro'yxatida chiqadi
  const routed = (await db.all(`SELECT DISTINCT r.region FROM routes r JOIN channels c ON c.chat_id=r.channel_id WHERE c.active=1 AND r.channel_id<>?`, general ?? 0)).map((r) => r.region);
  for (const ch of await db.all("SELECT * FROM channels WHERE active=1 AND bot_ok=1")) {
    if (done[ch.chat_id] === t.date) continue;
    if (jobs.left < maxLists + 2) break;
    const isGen = ch.chat_id === general;
    // umumiy kanalda — viloyat kanali bor e'lonlar o'sha kanal ro'yxatiga tushadi, bu yerda faqat qolganlari
    const rows = await db.all(`SELECT DISTINCT p.* FROM queue q JOIN posts p ON p.id=q.post_id WHERE q.channel_id=? AND p.status='queued' AND p.data_json IS NOT NULL
      ${isGen && routed.length ? `AND p.region NOT IN (${routed.map(() => "?").join(",")})` : ""}
      ORDER BY q.priority DESC, p.created_at DESC LIMIT 400`, ch.chat_id, ...(isGen ? routed : []));
    done[ch.chat_id] = t.date;
    await db.set("day_lists_done", done);
    if (!rows.length) continue;
    const { texts, ids } = buildLists(bot, rows, { general: isGen, maxLists });
    const markup = kb([[["🔔 Mos ish haqida xabar olish", `https://t.me/${bot}?start=d`]]]);
    let ok = 0;
    for (const text of texts) {
      try {
        await jobs.bot.send(ch.chat_id, text, { reply_markup: markup, link_preview_options: { is_disabled: true } });
        ok++;
      } catch (e) { console.warn("ro'yxat", ch.chat_id, e.message); break; }
    }
    if (!ok) continue;
    sent += ok;
    const listed = ids.slice(0, ok * PER_LIST);
    const stmts = [];
    for (const id of listed) {
      stmts.push(["DELETE FROM queue WHERE post_id=? AND channel_id=?", id, ch.chat_id]);
      // boshqa kanal navbatida qolmagan bo'lsa — «ro'yxatda chiqdi» (botda ko'rinib turadi)
      stmts.push(["UPDATE posts SET status=CASE WHEN EXISTS (SELECT 1 FROM publications WHERE post_id=?) THEN 'published' ELSE 'expired' END WHERE id=? AND NOT EXISTS (SELECT 1 FROM queue WHERE post_id=?)", id, id, id]);
    }
    stmts.push(["INSERT INTO events(ts, kind, channel_id, reason) VALUES(?,?,?,?)", now(), "listed", ch.chat_id, String(listed.length)]);
    for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  }
  return sent;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/**
 * Haftalik (dushanba): kanal kunlik limitini ko'rishlarga qarab moslash.
 * Ro'yxatga vakansiya qolgan va bir post ko'rishlari tushmagan bo'lsa — +2; ko'rishlar 20%+ tushsa — −2.
 * Hech qachon admin qo'ygan qiymatdan past va uning 2 baravaridan (ko'pi bilan 40) yuqori bo'lmaydi.
 */
export async function autoLimits(jobs) {
  const { db } = jobs;
  if (db.get("auto_limit") === false) return null;
  const t = localNow();
  const week = `${t.y}-${Math.floor((localDayStart() / 86400 + 3) / 7)}`;
  if (t.wd !== 0 || t.h < 8 || db.get("auto_limit_week") === week) return null;
  await db.set("auto_limit_week", week);
  const base = db.get("auto_limit_base") || {};
  const changes = [];
  const day = 86400, n0 = now();
  for (const ch of await db.all("SELECT * FROM channels WHERE active=1 AND daily_limit>0")) {
    base[ch.chat_id] ||= ch.daily_limit;
    const rows = await db.all("SELECT published_at, views FROM publications WHERE channel_id=? AND published_at>=? AND published_at<? AND views>0",
      ch.chat_id, n0 - 15 * day, n0 - day);
    const a = rows.filter((r) => r.published_at < n0 - 8 * day).map((r) => r.views);
    const b = rows.filter((r) => r.published_at >= n0 - 8 * day).map((r) => r.views);
    if (a.length < 20 || b.length < 20) continue;
    const ma = median(a), mb = median(b);
    const left = (await db.one("SELECT COALESCE(SUM(CAST(reason AS INTEGER)),0) AS n FROM events WHERE kind='listed' AND channel_id=? AND ts>=?", ch.chat_id, n0 - 7 * day)).n;
    let next = ch.daily_limit;
    const max = Math.min(40, base[ch.chat_id] * 2);
    if (mb < ma * 0.8) next = Math.max(base[ch.chat_id], ch.daily_limit - 2);
    else if (mb >= ma * 0.9 && left > 0) next = Math.min(max, ch.daily_limit + 2);
    if (next !== ch.daily_limit) {
      await db.run("UPDATE channels SET daily_limit=? WHERE chat_id=?", next, ch.chat_id);
      changes.push(`• ${esc(ch.title)}: ${ch.daily_limit} → <b>${next}</b> (bir post ko'rishi ${ma} → ${mb}${left ? `, ro'yxatga qolgan ${left} ta` : ""})`);
    }
  }
  await db.set("auto_limit_base", base);
  await db.set("pub_full", {});
  if (changes.length) {
    await jobs.notify(["📈 <b>Kunlik limitlar avtomatik moslandi</b>", "", ...changes, "",
      "<i>Ko'rishlar tushmasa va vakansiya ortib qolsa — limit oshadi; ko'rishlar 20%+ tushsa — kamayadi (siz qo'ygan qiymatdan pastga tushmaydi).</i>"].join("\n"));
  }
  return changes.length;
}
