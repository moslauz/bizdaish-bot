// Ish izlovchilar boti: obunachilar, qidiruv (barcha manba kanallardan), mos vakansiyalar haqida xabar, kunlik to'plam,
// yopilgan vakansiyalarni belgilash, kanallarda kunlik dayjest.
// Vakansiya kanalimizda joylangan bo'lsa — kanalga olib boradi; faqat manbada bo'lsa — botning o'zida ko'rsatadi.
import { now } from "./db.js";
import { esc, render, TEXT_LIMIT } from "./formatter.js";
import { inWindow, localDayStart, localNow, postLink } from "./publisher.js";
import { detectRegions, REGION_BY_SLUG, REGIONS, rname } from "./regions.js";
import { Bot, kb, TgError } from "./tg.js";

export const SEARCH_DAYS = 7;
export const ACCEPTED = "('queued','published','unrouted','expired')";
const NOTIFY_DELAY = 15 * 60;       // yangi post kanalga chiqib ulgurishi uchun kutish
const SUB_CACHE = 12 * 3600;        // obuna tekshiruvi natijasi shuncha vaqt eslab qolinadi

import { norm, searchText, stem } from "./stext.js";
export { norm, searchText, stem };

const STOP = new Set(["ish", "ishi", "kerak", "bor", "va", "uchun", "vakansiya", "vakansiyalar", "rabota", "nuzhen", "nuzhna", "trebuetsya", "shaxri", "shaxar", "viloyati", "tumani"]);

/** Qidiruv so'rovi: viloyatlar va kalit so'zlar. */
export function parseQuery(text) {
  const regions = detectRegions(text);
  const low = norm(text);
  for (const r of REGIONS) if (low.includes(norm(r.name))) regions.push(r.slug);
  // viloyat nomlari so'z sifatida qidirilmaydi
  const regionWords = new Set(REGIONS.flatMap((r) => [r.name, ...r.keywords].flatMap((k) => norm(k).split(" "))));
  const words = low.split(" ").filter((w) => w.length >= 3 && !STOP.has(w) && !regionWords.has(w)).slice(0, 5);
  return { regions: [...new Set(regions)], words: [...new Set(words.map(stem))] };
}


/** Oylik maosh so'mda (bilinmasa — null). */
export function salaryUzs(d, usdRate) {
  const v = d?.salary_max || d?.salary_min;
  if (!v || (d.salary_period && d.salary_period !== "month")) return null;
  const rate = { UZS: 1, USD: usdRate, EUR: usdRate * 1.08, RUB: usdRate / 90 }[d.salary_currency || "UZS"];
  if (!rate) return null;
  let uzs = v * rate;
  if (uzs < 300000 && v < 1000 && (!d.salary_currency || d.salary_currency === "UZS")) uzs = v * 1e6;
  return uzs >= 300000 ? Math.round(uzs) : null;
}

export const fmtSum = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " so'm";
const ago = (ts) => {
  const m = Math.max(1, Math.round((now() - ts) / 60));
  return m < 60 ? `${m} daq oldin` : m < 1440 ? `${Math.round(m / 60)} soat oldin` : `${Math.round(m / 1440)} kun oldin`;
};

// ------------------------------------------------------------------ obunachi
const list = (s) => String(s || "").split(",").filter(Boolean);
export const seekerRegions = (s) => list(s.regions);
export const seekerWords = (s) => list(s.keywords);

export async function getSeeker(db, userId) {
  return db.one("SELECT * FROM seekers WHERE user_id=?", userId);
}

export async function saveSeeker(db, userId, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  await db.run(`UPDATE seekers SET ${keys.map((k) => `${k}=?`).join(", ")} WHERE user_id=?`, ...keys.map((k) => patch[k]), userId);
}

/** Majburiy obuna: tanlangan viloyatlarning kanallari (viloyat kanali bo'lmasa — umumiy kanal). */
export async function requiredChannels(db, seeker) {
  const general = db.get("general_channel_id");
  const out = new Map();
  const regs = seekerRegions(seeker).filter((r) => r !== "butun");
  for (const r of regs) {
    const rows = await db.all(`SELECT c.chat_id, c.username, c.title FROM routes r JOIN channels c ON c.chat_id=r.channel_id
      WHERE r.region=? AND c.active=1 AND c.chat_id<>?`, r, general ?? 0);
    for (const c of rows) out.set(c.chat_id, c);
    if (!rows.length && general) out.set(general, null);
  }
  if ((!regs.length || seekerRegions(seeker).includes("butun")) && general) out.set(general, null);
  for (const [id, c] of out) if (!c) out.set(id, await db.one("SELECT chat_id, username, title FROM channels WHERE chat_id=? AND active=1", id));
  return [...out.values()].filter(Boolean);
}

/** Obuna tekshiruvi (asosiy bot orqali — u kanallarda admin). Xato bo'lsa foydalanuvchi to'xtatilmaydi. */
export async function checkSubs(app, seeker, force = false) {
  if (app.db.get("seeker_require_sub") === false) return { ok: true, missing: [] };
  if (!force && seeker.sub_ok_at && now() - seeker.sub_ok_at < SUB_CACHE) return { ok: true, missing: [] };
  const missing = [];
  for (const c of await requiredChannels(app.db, seeker)) {
    try {
      const m = await app.bot.call("getChatMember", { chat_id: c.chat_id, user_id: seeker.user_id });
      const inside = ["creator", "administrator", "member"].includes(m.status) || (m.status === "restricted" && m.is_member);
      if (!inside) missing.push(c);
    } catch (e) {
      await app.notify(`⚠️ Ish izlovchilar boti obunani tekshira olmadi («${esc(c.title)}»): ${esc(e.message)}\nAsosiy bot kanalda admin ekanini tekshiring.`, "seek_sub_err", 86400);
    }
  }
  if (!missing.length) await saveSeeker(app.db, seeker.user_id, { sub_ok_at: now() });
  else await saveSeeker(app.db, seeker.user_id, { sub_ok_at: null });
  return { ok: !missing.length, missing };
}

export function joinKb(missing, checkData = "chk") {
  return kb([...missing.map((c) => [[`📢 ${c.title || "@" + c.username}`, c.username ? `https://t.me/${c.username}` : "https://t.me"]]), [["✅ Obuna bo'ldim", checkData]]]);
}
export const JOIN_TEXT = "📢 Botdan foydalanish uchun kanalimizga obuna bo'ling — u yerda har kuni yangi vakansiyalar chiqadi.\n\nObuna bo'lgach «✅ Obuna bo'ldim» tugmasini bosing.";

// ------------------------------------------------------------------ vakansiya ko'rinishi
/** Post kanalimizda joylanganmi: foydalanuvchi viloyati kanalidagi havola birinchi. */
export async function channelLinkFor(db, postId, prefer = []) {
  const pubs = await db.all(`SELECT p.message_id, p.closed, c.chat_id, c.username FROM publications p JOIN channels c ON c.chat_id=p.channel_id
    WHERE p.post_id=? ORDER BY p.published_at`, postId);
  if (!pubs.length) return null;
  const best = pubs.find((p) => prefer.includes(p.chat_id)) || pubs[0];
  return { url: postLink(best, best.message_id), closed: !!best.closed };
}

/** Qisqa satr: lavozim — maosh · joy · vaqt. */
export function shortLine(post, d) {
  const title = d.title || d.profession || "Vakansiya";
  const parts = [d.salary_text, d.location || rname(post.region)].filter(Boolean).map((x) => String(x).slice(0, 60));
  return `💼 <b>${esc(title.slice(0, 80))}</b>${parts.length ? " — " + esc(parts.join(" · ")) : ""} <i>(${ago(post.created_at)})</i>`;
}

/** To'liq vakansiya matni (botning o'zida). */
export function fullText(db, post, d, closed = false) {
  const sig = db.get("seeker_signature") || (db.get("seeker_username") ? `🔎 @${db.get("seeker_username")}` : "");
  const warn = "\n\n⚠️ <i>Ish uchun oldindan pul so'rashsa — bu firibgarlik. Pul o'tkazmang.</i>";
  return render(d, post.region, sig, { closed, salaryTag: d.salary_tag, limit: TEXT_LIMIT - warn.length - 10 }) + (closed ? "" : warn);
}

/** Bitta vakansiya xabari: kanalda bo'lsa — qisqa satr + kanalga havola, aks holda — to'liq matn. */
export async function vacancyMessage(app, post, seeker, { closed = false } = {}) {
  const d = JSON.parse(post.data_json);
  const prefer = seeker ? (await requiredChannels(app.db, seeker)).map((c) => c.chat_id) : [];
  const link = await channelLinkFor(app.db, post.id, prefer);
  const isClosed = closed || post.status === "closed" || link?.closed;
  if (link) {
    const text = (isClosed ? "❌ <b>Bu vakansiya yopildi</b>\n\n" : "🆕 ") + shortLine(post, d) + (isClosed ? "" : "\n\n👇 To'liq ma'lumot va aloqa — kanalimizda.");
    const rows = isClosed ? [] : [[["👁 Kanalda ko'rish", link.url]], [["⚠️ Shikoyat", `sh:${post.id}`]]];
    return { text, markup: rows.length ? kb(rows) : undefined, link: true };
  }
  const text = fullText(app.db, post, d, isClosed);
  return { text, markup: isClosed ? undefined : kb([[["⚠️ Shikoyat", `sh:${post.id}`]]]), link: false };
}

// ------------------------------------------------------------------ qidiruv
/** Barcha manba kanallardagi (filtrdan o'tgan, halol) vakansiyalardan qidiradi. */
export async function search(db, { regions = [], words = [] }, offset = 0, limit = 5) {
  const where = [`p.status IN ${ACCEPTED}`, "p.data_json IS NOT NULL", "p.created_at>=?"];
  const params = [now() - SEARCH_DAYS * 86400];
  if (regions.length) {
    where.push(`p.region IN (${regions.map(() => "?").join(",")})`);
    params.push(...regions);
  }
  for (const w of words) { where.push("p.stext LIKE ?"); params.push(`%${w}%`); }
  const rows = await db.all(`SELECT p.* FROM posts p WHERE ${where.join(" AND ")} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`, ...params, limit + 1, offset);
  return { rows: rows.slice(0, limit), more: rows.length > limit };
}

/** Ro'yxat xabari (qidiruv natijasi yoki kunlik to'plam): satrlar va raqamli tugmalar. */
export async function listMessage(app, posts, seeker, head, extraRows = []) {
  const prefer = seeker ? (await requiredChannels(app.db, seeker)).map((c) => c.chat_id) : [];
  const lines = [head, ""];
  const btns = [];
  const nums = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];
  for (const [i, p] of posts.entries()) {
    const d = JSON.parse(p.data_json);
    const link = await channelLinkFor(app.db, p.id, prefer);
    const n = i < nums.length ? nums[i] : `${i + 1}.`;
    lines.push(`${n} ${shortLine(p, d)}${link?.closed ? " ❌ yopilgan" : ""}`);
    btns.push([n, link ? link.url : `v:${p.id}`]);
  }
  lines.push("", "<i>Raqamni bosing: kanalimizdagi e'lonlar kanalda, qolganlari shu yerda ochiladi.</i>");
  const rows = [];
  for (let i = 0; i < btns.length; i += 5) rows.push(btns.slice(i, i + 5));
  return { text: lines.join("\n"), markup: kb([...rows, ...extraRows]) };
}

export async function logQuery(db, words) {
  if (!words.length) return;
  await db.run("INSERT INTO seek_queries(q, n, last_at) VALUES(?, 1, ?) ON CONFLICT(q) DO UPDATE SET n=n+1, last_at=excluded.last_at", words.join(" "), now());
}

// ------------------------------------------------------------------ mos kelishni aniqlash va yuborish
export function matches(seeker, post, d, usdRate) {
  const regs = seekerRegions(seeker);
  if (regs.length && !regs.includes(post.region)) return false;
  const words = seekerWords(seeker);
  if (words.length && !words.some((w) => (post.stext || "").includes(w))) return false;
  if (seeker.min_salary) {
    const s = salaryUzs(d, usdRate);
    if (s != null && s < seeker.min_salary) return false;
  }
  return true;
}

export class Seekers {
  constructor(app) {
    this.app = app;
    this.db = app.db;
    const token = app.db.get("seeker_token");
    this.bot = token ? new Bot(token, app.fetch) : null;
  }

  get enabled() { return !!this.bot && this.db.get("seeker_enabled") !== false; }

  /** Yangi postlarni obunachilarga moslaydi (kursor bo'yicha). */
  async matchNew(limit = 40) {
    const cursor = Number(this.db.get("seek_cursor") || 0);
    const rows = await this.db.all("SELECT * FROM posts WHERE id>? AND created_at<=? ORDER BY id LIMIT ?", cursor, now() - NOTIFY_DELAY, limit);
    if (!rows.length) return 0;
    const seekers = await this.db.all("SELECT * FROM seekers WHERE active=1 AND blocked=0 AND regions<>''");
    const usd = Number(this.db.get("usd_rate")) || 12800;
    let last = cursor, n = 0;
    const stmts = [];
    for (const p of rows) {
      // hali tahlil qilinayotgan post — kutamiz (3 soatdan oshsa o'tkazib yuboriladi)
      if (["new", "processing"].includes(p.status) && p.created_at > now() - 3 * 3600) break;
      last = p.id;
      if (!["queued", "published", "unrouted", "expired"].includes(p.status) || !p.data_json) continue;
      if (!p.stext) {
        p.stext = searchText(p, JSON.parse(p.data_json));
        stmts.push(["UPDATE posts SET stext=? WHERE id=?", p.stext, p.id]);
      }
      const d = JSON.parse(p.data_json);
      for (const s of seekers) {
        if (!matches(s, p, d, usd)) continue;
        stmts.push(["INSERT OR IGNORE INTO seek_match(user_id, post_id, at) VALUES(?,?,?)", s.user_id, p.id, now()]);
        n++;
      }
    }
    for (let i = 0; i < stmts.length; i += 80) await this.db.batch(stmts.slice(i, i + 80));
    if (last !== cursor) await this.db.set("seek_cursor", last);
    return n;
  }

  async sendSafe(userId, text, markup) {
    try {
      return await this.bot.send(userId, text, { reply_markup: markup });
    } catch (e) {
      if (e instanceof TgError && (e.code === 403 || /chat not found|user is deactivated/i.test(e.message))) {
        await saveSeeker(this.db, userId, { blocked: 1, active: 0 });
        return null;
      }
      if (e instanceof TgError && e.retryAfter) { await this.db.set("seek_flood_until", now() + e.retryAfter + 1); throw e; }
      return null;
    }
  }

  /** Obuna bo'lmaganlarga bir marta eslatma; xabarlar ularga borib turmaydi. */
  async subscribed(s) {
    const r = await checkSubs(this.app, s);
    if (r.ok) return true;
    if (!s.sub_warned_at || now() - s.sub_warned_at > 3 * 86400) {
      await this.sendSafe(s.user_id, "🔕 Siz kanalimizdan chiqib ketgansiz, shuning uchun yangi vakansiyalar haqida xabar to'xtadi.\n\n" + JOIN_TEXT, joinKb(r.missing));
      await saveSeeker(this.db, s.user_id, { sub_warned_at: now() });
    }
    return false;
  }

  /** Darhol yuboriladigan xabarlar. */
  async sendInstant(budget) {
    let sent = 0;
    const night = inWindow(localNow().hm, this.db.get("night_start"), this.db.get("night_end"));
    if (night) return 0;
    const cap = Number(this.db.get("seeker_daily_cap")) || 30;
    const rows = await this.db.all(`SELECT m.user_id, m.post_id FROM seek_match m JOIN seekers s ON s.user_id=m.user_id
      WHERE m.sent=0 AND s.mode='instant' AND s.active=1 AND s.blocked=0 ORDER BY m.at LIMIT ?`, budget * 2);
    const checked = new Map();
    for (const r of rows) {
      if (sent >= budget) break;
      const s = await getSeeker(this.db, r.user_id);
      const post = await this.db.one("SELECT * FROM posts WHERE id=?", r.post_id);
      if (!s || !post?.data_json || post.status === "rejected" || post.status === "closed" || post.created_at < now() - 2 * 86400) {
        await this.db.run("UPDATE seek_match SET sent=2 WHERE user_id=? AND post_id=?", r.user_id, r.post_id);
        continue;
      }
      if (!checked.has(s.user_id)) {
        const today = (await this.db.one("SELECT COUNT(*) AS c FROM seek_match WHERE user_id=? AND sent=1 AND sent_at>=?", s.user_id, localDayStart())).c;
        checked.set(s.user_id, today < cap && (await this.subscribed(s)));
      }
      if (!checked.get(s.user_id)) {
        await this.db.run("UPDATE seek_match SET sent=2 WHERE user_id=? AND post_id=?", r.user_id, r.post_id);
        continue;
      }
      const m = await vacancyMessage(this.app, post, s);
      const res = await this.sendSafe(s.user_id, m.text, m.markup);
      await this.db.run("UPDATE seek_match SET sent=?, msg_id=?, sent_at=?, via_link=? WHERE user_id=? AND post_id=?",
        res ? 1 : 2, res?.message_id ?? null, now(), m.link ? 1 : 0, r.user_id, r.post_id);
      if (res) sent++;
    }
    return sent;
  }

  /** Kuniga bir marta to'plam (foydalanuvchi shuni tanlagan bo'lsa). */
  async sendDaily(budget) {
    const at = this.db.get("seeker_digest_time") || "19:00";
    const t = localNow();
    if (t.hm < at) return 0;
    const users = await this.db.all(`SELECT s.* FROM seekers s WHERE s.mode='daily' AND s.active=1 AND s.blocked=0 AND COALESCE(s.digest_day,'')<>?
      AND EXISTS (SELECT 1 FROM seek_match m WHERE m.user_id=s.user_id AND m.sent=0) LIMIT ?`, t.date, budget);
    let sent = 0;
    for (const s of users) {
      await saveSeeker(this.db, s.user_id, { digest_day: t.date });
      const rows = await this.db.all(`SELECT p.* FROM seek_match m JOIN posts p ON p.id=m.post_id WHERE m.user_id=? AND m.sent=0
        AND p.status IN ${ACCEPTED} AND p.data_json IS NOT NULL AND p.created_at>=? ORDER BY p.created_at DESC LIMIT 10`, s.user_id, now() - 2 * 86400);
      const total = (await this.db.one("SELECT COUNT(*) AS c FROM seek_match WHERE user_id=? AND sent=0", s.user_id)).c;
      await this.db.run("UPDATE seek_match SET sent=2 WHERE user_id=? AND sent=0", s.user_id);
      if (!rows.length || !(await this.subscribed(s))) continue;
      const head = `📰 <b>Bugun sizga mos ${total} ta vakansiya</b>${total > rows.length ? ` (eng yangi ${rows.length} tasi)` : ""}`;
      const m = await listMessage(this.app, rows, s, head, [[["🔎 Ko'proq qidirish", "find"]]]);
      if (await this.sendSafe(s.user_id, m.text, m.markup)) sent++;
      await this.db.run(`UPDATE seek_match SET sent=1, sent_at=? WHERE user_id=? AND post_id IN (${rows.map(() => "?").join(",")})`, now(), s.user_id, ...rows.map((r) => r.id));
    }
    return sent;
  }

  /** Yuborilgan vakansiya yopilsa — xabar «yopildi» deb tahrirlanadi. */
  async markClosed(limit = 5) {
    const rows = await this.db.all(`SELECT m.user_id, m.post_id, m.msg_id FROM seek_match m JOIN posts p ON p.id=m.post_id
      WHERE m.sent=1 AND m.msg_id IS NOT NULL AND m.closed_done=0 AND p.status='closed' LIMIT ?`, limit);
    let n = 0;
    for (const r of rows) {
      const post = await this.db.one("SELECT * FROM posts WHERE id=?", r.post_id);
      const m = await vacancyMessage(this.app, post, null, { closed: true });
      try {
        await this.bot.call("editMessageText", { chat_id: r.user_id, message_id: r.msg_id, text: m.text, parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        n++;
      } catch { /* xabar o'chirilgan yoki juda eski */ }
      await this.db.run("UPDATE seek_match SET closed_done=1 WHERE user_id=? AND post_id=?", r.user_id, r.post_id);
    }
    return n;
  }

  /** Har qadamda (ozgina so'rov bilan). */
  async tick(budget = 15) {
    if (!this.enabled) return { skipped: true };
    if (now() < Number(this.db.get("seek_flood_until") || 0)) return { flood: true };
    const out = {};
    out.matched = await this.matchNew();
    try {
      out.instant = await this.sendInstant(budget);
      out.daily = await this.sendDaily(Math.max(2, Math.floor(budget / 3)));
      out.closed = await this.markClosed(3);
    } catch (e) {
      if (!(e instanceof TgError && e.retryAfter)) throw e;
    }
    return out;
  }
}

// ------------------------------------------------------------------ kanallarda kunlik dayjest
/** Kanalda bugun joylangan eng yaxshi vakansiyalar (maosh bo'yicha). */
export async function channelDigest(db, ch, usdRate, limit = 10) {
  const rows = await db.all(`SELECT pb.message_id, p.* FROM publications pb JOIN posts p ON p.id=pb.post_id
    WHERE pb.channel_id=? AND pb.published_at>=? AND pb.closed=0 AND p.data_json IS NOT NULL`, ch.chat_id, localDayStart());
  const items = rows.map((r) => ({ r, d: JSON.parse(r.data_json) })).map((x) => ({ ...x, s: salaryUzs(x.d, usdRate) || 0 }))
    .sort((a, b) => b.s - a.s || b.r.created_at - a.r.created_at).slice(0, limit);
  if (items.length < 3) return null;
  const t = localNow();
  const lines = [`📰 <b>Bugungi eng yaxshi vakansiyalar</b> — ${String(t.d).padStart(2, "0")}.${String(t.mo).padStart(2, "0")}.${t.y}`, ""];
  items.forEach(({ r, d }, i) => {
    const title = esc((d.title || d.profession || "Vakansiya").slice(0, 70));
    const extra = [d.salary_text, d.location].filter(Boolean).map((x) => esc(String(x).slice(0, 50))).join(" · ");
    lines.push(`${i + 1}. <a href="${postLink(ch, r.message_id)}">${title}</a>${extra ? " — " + extra : ""}`);
  });
  const bot = db.get("seeker_username");
  if (bot) lines.push("", `🔔 Kasbingiz bo'yicha yangi vakansiyalardan birinchi bo'lib xabar olish va qidirish: @${bot}`);
  return lines.join("\n");
}

export { REGION_BY_SLUG };
