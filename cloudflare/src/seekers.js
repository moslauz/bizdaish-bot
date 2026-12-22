// Ish izlovchilar boti: obunachilar, vakansiyalar lentasi va qidiruv (barcha manba kanallardan), kartochka ko'rinishi,
// o'zi o'rganadigan qiziqishlar (👍/👎), avtomatik xabarlar (kuniga bir nechta darhol + kechqurun jamlanma),
// yopilgan vakansiyalarni belgilash, kanallarda kunlik dayjest.
// Vakansiya kanalimizda joylangan bo'lsa — kanalga olib boradi; faqat manbada bo'lsa — botning o'zida ko'rsatadi.
import { now } from "./db.js";
import { esc, render, TEXT_LIMIT } from "./formatter.js";
import { inWindow, localDayStart, localNow, postLink } from "./publisher.js";
import { detectRegions, REGION_BY_SLUG, REGIONS, rname } from "./regions.js";
import { norm, searchText, stem } from "./stext.js";
import { Bot, kb, TgError } from "./tg.js";
import { contactsOf, OUTCOMES, salaryLine, similarPosts, simLabel } from "./seekextra.js";
import { kmBetween, PLACE_BY_KEY, placeInText } from "./geo.js";
import { warnLine } from "./phonerep.js";

/** Foydalanuvchi joyi: joylashuv yuborgan bo'lsa — aniq nuqta, aks holda tanlangan tuman markazi. */
export function seekerPoint(s) {
  if (!s) return null;
  if (s.lat != null && s.lon != null) return { lat: s.lat, lon: s.lon, name: PLACE_BY_KEY[s.near]?.name || null };
  const p = PLACE_BY_KEY[s.near];
  return p ? { lat: p.lat, lon: p.lon, name: p.name } : null;
}

/** Vakansiya joyi (matndan) va foydalanuvchigacha masofa. */
export function nearInfo(s, post) {
  const me = seekerPoint(s);
  if (!me) return null;
  const pl = placeInText(post.stext || "", [post.region]);
  if (!pl) return null;
  return { place: pl, km: Math.round(kmBetween(me, pl)) };
}

export { norm, searchText, stem };

export const SEARCH_DAYS = 7;
export const ACCEPTED = "('queued','published','unrouted','expired')";
// 3 ta ko'rib chiqilmagan shikoyat yoki admin tasdiqlagan shikoyat — bot ichida ko'rsatilmaydi (kanaldagi post joyida qoladi)
export const NOT_HIDDEN = "p.id NOT IN (SELECT post_id FROM complaints GROUP BY post_id HAVING SUM(resolved=2)>0 OR SUM(resolved=0)>=3)";
const NOTIFY_DELAY = 15 * 60;       // yangi post kanalga chiqib ulgurishi uchun kutish
const SUB_CACHE = 12 * 3600;        // obuna tekshiruvi natijasi shuncha vaqt eslab qolinadi
const MAX_LIKES = 8, MAX_DISLIKES = 20;

const STOP = new Set(["ish", "ishi", "kerak", "bor", "va", "uchun", "vakansiya", "vakansiyalar", "rabota", "nuzhen", "nuzhna", "trebuetsya", "shaxri", "shaxar", "viloyati", "tumani"]);
// kasbni bildirmaydigan so'zlar (kasb kaliti tanlanayotganda o'tkazib yuboriladi)
const GENERIC = new Set(["ofis", "katta", "bosh", "kichik", "yosh", "tajribali", "malakali", "doimiy", "yangi", "xodim", "ishchi", "ishchilar", "kerak",
  "talab", "ayol", "erkak", "qiz", "yigit", "starshiy", "glavniy", "mladshiy", "opitniy", "sotrudnik", "rabotnik"]);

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

/** Kasb kaliti: «Sotuvchi-konsultant» → «sotuvc». 👍/👎 shu kalit bo'yicha o'rganiladi. */
export function profKey(profession, title) {
  for (const src of [profession, title]) {
    const w = norm(src).split(" ").find((x) => x.length >= 4 && !GENERIC.has(x) && !/^\d+$/.test(x));
    if (w) return stem(w);
  }
  return "";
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
export const ago = (ts) => {
  const m = Math.max(1, Math.round((now() - ts) / 60));
  return m < 60 ? `${m} daq oldin` : m < 1440 ? `${Math.round(m / 60)} soat oldin` : `${Math.round(m / 1440)} kun oldin`;
};

// ------------------------------------------------------------------ obunachi
const list = (s) => String(s || "").split(",").filter(Boolean);
export const seekerRegions = (s) => list(s.regions);
export const seekerWords = (s) => list(s.keywords);
export const seekerDislikes = (s) => list(s.dislikes);
/** Ro'yxatga qo'shish: yangisi oxirida, eng eskisi chiqib ketadi. */
export const pushList = (arr, w, max) => [...arr.filter((x) => x !== w), w].slice(-max).join(",");

export async function getSeeker(db, userId) {
  return db.one("SELECT * FROM seekers WHERE user_id=?", userId);
}

export async function saveSeeker(db, userId, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  await db.run(`UPDATE seekers SET ${keys.map((k) => `${k}=?`).join(", ")} WHERE user_id=?`, ...keys.map((k) => patch[k]), userId);
}

/** 👍 — kasb qiziqishlarga qo'shiladi (yangi e'lonlar shu bo'yicha keladi); 👎 — bunday e'lonlar ko'rsatilmaydi. */
export async function learn(db, s, key, like) {
  if (!key) return s;
  let likes = seekerWords(s), dis = seekerDislikes(s);
  if (like) { likes = list(pushList(likes, key, MAX_LIKES)); dis = dis.filter((x) => x !== key); }
  else { dis = list(pushList(dis, key, MAX_DISLIKES)); likes = likes.filter((x) => x !== key); }
  const patch = { keywords: likes.join(","), dislikes: dis.join(",") };
  await saveSeeker(db, s.user_id, patch);
  return { ...s, ...patch };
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
  await saveSeeker(app.db, seeker.user_id, { sub_ok_at: missing.length ? null : now() });
  return { ok: !missing.length, missing };
}

// ------------------------------------------------------------------ vakansiya kartochkasi
/** Post kanalimizda joylanganmi: foydalanuvchi viloyati kanalidagi havola birinchi. */
export async function channelLinkFor(db, postId, prefer = []) {
  const pubs = await db.all(`SELECT p.message_id, p.closed, c.chat_id, c.username FROM publications p JOIN channels c ON c.chat_id=p.channel_id
    WHERE p.post_id=? ORDER BY p.published_at`, postId);
  if (!pubs.length) return null;
  const best = pubs.find((p) => prefer.includes(p.chat_id)) || pubs[0];
  return { url: postLink(best, best.message_id), closed: !!best.closed };
}

/** Qisqa satr (ro'yxatlar uchun): lavozim — maosh · joy. */
export function shortLine(post, d) {
  const title = d.title || d.profession || "Vakansiya";
  const parts = [d.salary_text, d.location || rname(post.region)].filter(Boolean).map((x) => String(x).slice(0, 60));
  return `💼 <b>${esc(title.slice(0, 80))}</b>${parts.length ? " — " + esc(parts.join(" · ")) : ""}`;
}

/** To'liq vakansiya matni (botning o'zida). */
export function fullText(db, post, d, closed = false, reserve = 0) {
  const sig = db.get("seeker_signature") || "";
  const warn = "\n\n⚠️ <i>Ish uchun oldindan pul so'rashsa — bu firibgarlik. Pul o'tkazmang.</i>";
  return render(d, post.region, sig, { closed, salaryTag: d.salary_tag, limit: TEXT_LIMIT - warn.length - reserve - 10 }) + (closed ? "" : warn);
}

const shareUrl = (bot, post, d) => bot
  ? `https://t.me/share/url?url=${encodeURIComponent(`https://t.me/${bot}?start=v${post.id}`)}&text=${encodeURIComponent(`💼 ${d.title || d.profession || "Vakansiya"} — ${rname(post.region)}`)}`
  : null;

/**
 * Vakansiya kartochkasi. mode: "list" — lenta/qidiruv (⬅️ ➡️ bilan), "notif" — xabar, "closed" — yopilgan.
 * Kanalimizda bo'lsa: qisqa ma'lumot + «Kanalda ko'rish»; aks holda — to'liq matn (aloqa bilan) shu yerning o'zida.
 */
export async function vacancyCard(app, post, seeker, { mode = "notif", pos = 0, total = 0, label = "" } = {}) {
  const { db } = app;
  const d = JSON.parse(post.data_json);
  const prefer = seeker ? (await requiredChannels(db, seeker)).map((c) => c.chat_id) : [];
  const link = await channelLinkFor(db, post.id, prefer);
  const closed = mode === "closed" || post.status === "closed" || !!link?.closed;
  const footer = mode === "list" && total ? `\n\n<i>${pos + 1} / ${total}${label ? " · " + esc(label) : ""}</i>` : "";
  let text;
  if (link || closed) {
    const lines = [];
    if (closed) lines.push("❌ <b>Bu vakansiya yopildi</b>", "");
    lines.push(`💼 <b>${esc(String(d.title || d.profession || "Vakansiya").slice(0, 100))}</b>`);
    if (d.salary_text) lines.push(`💰 ${esc(String(d.salary_text).slice(0, 80))}`);
    lines.push(`📍 ${esc(String(d.location || rname(post.region)).slice(0, 80))}`);
    const ni = seeker && !closed ? nearInfo(seeker, post) : null;
    if (ni && ni.km <= 30) lines.push(ni.km <= 3 ? `🏠 <b>Sizga yaqin</b> — ${esc(ni.place.name)}` : `🚶 Sizdan ~${ni.km} km (${esc(ni.place.name)})`);
    if (d.employer) lines.push(`🏢 ${esc(String(d.employer).slice(0, 80))}`);
    if (d.schedule) lines.push(`🕘 ${esc(String(d.schedule).slice(0, 80))}`);
    if (!closed) {
      const sl = await salaryLine(app, post, d).catch(() => "");
      if (sl) lines.push(sl);
    }
    lines.push(`🕒 ${ago(post.created_at)}`);
    if (!closed) lines.push("", "👇 To'liq ma'lumot va aloqa — kanalimizda.");
    text = lines.join("\n") + footer;
  } else {
    const sl = await salaryLine(app, post, d).catch(() => "");
    const ni = seeker ? nearInfo(seeker, post) : null;
    const nl = ni && ni.km <= 30 ? (ni.km <= 3 ? `\n🏠 <b>Sizga yaqin</b> — ${esc(ni.place.name)}` : `\n🚶 Sizdan ~${ni.km} km (${esc(ni.place.name)})`) : "";
    text = `🕒 ${ago(post.created_at)}${nl}${sl ? "\n" + sl : ""}\n\n` + fullText(db, post, d, false, footer.length + 120 + sl.length + nl.length) + footer;
  }
  if (!closed) {
    const w = await warnLine(db, post).catch(() => "");
    if (w) text = w + "\n\n" + text;
  }
  if (mode === "closed") return { text, markup: undefined, link: !!link };
  const rows = [];
  if (link && !closed) rows.push([["👁 Kanalda ko'rish", link.url]]);
  const c = contactsOf(d);
  if (!closed && (c.users.length || c.phones.length)) rows.push([["📨 Murojaat qilish", `ap:${post.id}`]]);
  if (closed) rows.push([["🔁 O'xshash ochiq vakansiyalar", `sim:${post.id}`]]);
  // inline yoqilgan bo'lsa — istalgan chatga kartochka bo'lib ulashiladi; aks holda havola
  const share = (db.get("seeker_webhook") || {}).inline ? { switch_inline_query: `v${post.id}` } : shareUrl(db.get("seeker_username"), post, d);
  const rate = [["👍 Mos", `l:${post.id}`], ["👎 Mos emas", `x:${post.id}`]];
  if (mode === "list") {
    if (!closed) rows.push(share ? [...rate, ["📤 Ulashish", share]] : rate);
    rows.push([[pos > 0 ? "⬅️" : "·", pos > 0 ? `n:${pos - 1}` : "noop"], [`${pos + 1}/${total} 🔄`, "rf"], [pos + 1 < total ? "➡️" : "·", pos + 1 < total ? `n:${pos + 1}` : "noop"]]);
    rows.push([["🔎 Qidirish", "s"], ["☰ Menyu", "mn"], ["⚠️", `sh:${post.id}`]]);
  } else {
    if (!closed) rows.push(rate);
    rows.push([["📋 Boshqa vakansiyalar", "fd"], ["⚠️ Shikoyat", `sh:${post.id}`]]);
  }
  return { text, markup: kb(rows), link: !!link };
}

// ------------------------------------------------------------------ lenta va qidiruv
/**
 * Vakansiyalar ro'yxati (faqat id va kasb kaliti — ko'rishda bitta-bittadan o'qiladi).
 * Qiziqishlarga mos kelganlar birinchi, «mos emas» deb belgilangan kasblar chiqarilmaydi.
 */
export async function buildList(db, { regions = [], words = [], likes = [], dislikes = [], days = SEARCH_DAYS, since = null, near = null }, limit = 100, sqlLimit = 400) {
  const where = [`p.status IN ${ACCEPTED}`, "p.data_json IS NOT NULL", "p.created_at>=?", NOT_HIDDEN];
  const params = [since ?? now() - days * 86400];
  if (regions.length) {
    where.push(`p.region IN (${regions.map(() => "?").join(",")})`);
    params.push(...regions);
  }
  for (const w of words) { where.push("p.stext LIKE ?"); params.push(`%${w}%`); }
  const rows = await db.all(`SELECT p.id, p.profession, json_extract(p.data_json, '$.title') AS title, p.stext, p.created_at FROM posts p
    WHERE ${where.join(" AND ")} ORDER BY p.created_at DESC LIMIT ${Number(sqlLimit) || 400}`, ...params);
  const dis = new Set(dislikes);
  const items = [];
  for (const r of rows) {
    const key = profKey(r.profession, r.title);
    const liked = likes.some((w) => (r.stext || "").includes(w));
    if (!words.length && !liked && dis.has(key)) continue;
    // yaqin ish: 3 km ichida — eng oldinda, 8 km ichida — keyin (qiziqishga mos kelganlardan keyin)
    let far = 2;
    if (near) {
      const pl = placeInText(r.stext || "", regions.length ? regions : null);
      const d = pl ? kmBetween(near, pl) : Infinity;
      far = d <= 3 ? 0 : d <= 8 ? 1 : 2;
    }
    items.push({ id: r.id, key, liked, far });
  }
  if (!words.length || near) items.sort((a, b) => (words.length ? 0 : b.liked - a.liked) || a.far - b.far);
  return items.slice(0, limit).map((x) => [x.id, x.key]);
}

export async function logQuery(db, words) {
  if (!words.length) return;
  await db.run("INSERT INTO seek_queries(q, n, last_at) VALUES(?, 1, ?) ON CONFLICT(q) DO UPDATE SET n=n+1, last_at=excluded.last_at", words.join(" "), now());
}

/** Ro'yxat xabari (kunlik jamlanma): satrlar va raqamli tugmalar. */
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

// ------------------------------------------------------------------ mos kelishni aniqlash va yuborish
export function matches(seeker, post, d, usdRate) {
  const regs = seekerRegions(seeker);
  if (regs.length && !regs.includes("butun") && !regs.includes(post.region)) return false;
  const words = seekerWords(seeker);
  if (!words.length || !words.some((w) => (post.stext || "").includes(w))) return false;
  if (seekerDislikes(seeker).includes(profKey(post.profession, d.title))) return false;
  if (seeker.min_salary) {
    const s = salaryUzs(d, usdRate);
    if (s != null && s < seeker.min_salary) return false;
  }
  return true;
}

/** Faollikka qarab xabar tezligi: 3 kundan beri kirmagan — faqat kechki jamlanma; 14 kun — 3 kunda bir; 30 kun — haftada bir. */
export function cadence(s, t = now()) {
  const idle = t - (s.last_seen || s.joined_at || t);
  const dayNo = Math.floor((t + 5 * 3600) / 86400);
  if (idle > 30 * 86400) return { instant: false, digest: dayNo % 7 === 0 };
  if (idle > 14 * 86400) return { instant: false, digest: dayNo % 3 === 0 };
  if (idle > 3 * 86400) return { instant: false, digest: true };
  return { instant: s.mode !== "daily", digest: true };
}

const LEFT_TEXT = "🔕 Siz kanalimizdan chiqib ketgansiz, shuning uchun yangi vakansiyalar haqida xabar to'xtadi.\n\nQayta obuna bo'lsangiz — xabarlar o'zi davom etadi.";

export class Seekers {
  constructor(app) {
    this.app = app;
    this.db = app.db;
    const token = app.db.get("seeker_token");
    this.bot = token ? new Bot(token, app.fetch) : null;
  }

  get enabled() { return !!this.bot && this.db.get("seeker_enabled") !== false; }

  /** Yangi postlarni qiziqishi bor obunachilarga moslaydi (kursor bo'yicha). */
  async matchNew(limit = 40) {
    const cursor = Number(this.db.get("seek_cursor") || 0);
    const rows = await this.db.all("SELECT * FROM posts WHERE id>? AND created_at<=? ORDER BY id LIMIT ?", cursor, now() - NOTIFY_DELAY, limit);
    if (!rows.length) return 0;
    const seekers = await this.db.all("SELECT * FROM seekers WHERE active=1 AND blocked=0 AND regions<>'' AND keywords<>''");
    const usd = Number(this.db.get("usd_rate")) || 12800;
    let last = cursor, n = 0;
    const stmts = [];
    for (const p of rows) {
      // hali tahlil qilinayotgan post — kutamiz (3 soatdan oshsa o'tkazib yuboriladi)
      if (["new", "processing"].includes(p.status) && p.created_at > now() - 3 * 3600) break;
      last = p.id;
      if (!["queued", "published", "unrouted", "expired"].includes(p.status) || !p.data_json) continue;
      const d = JSON.parse(p.data_json);
      if (!p.stext) {
        p.stext = searchText(p, d);
        stmts.push(["UPDATE posts SET stext=? WHERE id=?", p.stext, p.id]);
      }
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
      await this.sendSafe(s.user_id, LEFT_TEXT, kb(r.missing.map((c) => [[`📢 ${c.title || "@" + c.username}`, c.username ? `https://t.me/${c.username}` : "https://t.me"]])));
      await saveSeeker(this.db, s.user_id, { sub_warned_at: now() });
    }
    return false;
  }

  async sentToday(userId) {
    return (await this.db.one("SELECT COUNT(*) AS c FROM seek_match WHERE user_id=? AND sent=1 AND msg_id IS NOT NULL AND sent_at>=?", userId, localDayStart())).c;
  }

  /** Darhol yuboriladigan xabarlar: kuniga seeker_instant_cap tagacha, qolgani kechki jamlanmaga qoladi. */
  async sendInstant(budget) {
    let sent = 0;
    if (inWindow(localNow().hm, this.db.get("night_start"), this.db.get("night_end"))) return 0;
    const cap = Number(this.db.get("seeker_instant_cap")) || 3;
    const rows = await this.db.all(`SELECT m.user_id, m.post_id FROM seek_match m JOIN seekers s ON s.user_id=m.user_id
      WHERE m.sent=0 AND s.mode<>'daily' AND s.active=1 AND s.blocked=0 AND s.last_seen>=? ORDER BY m.at LIMIT ?`, now() - 3 * 86400, budget * 3);
    const allowed = new Map();
    for (const r of rows) {
      if (sent >= budget) break;
      const post = await this.db.one(`SELECT p.* FROM posts p WHERE p.id=? AND ${NOT_HIDDEN}`, r.post_id);
      if (!post?.data_json || !["queued", "published", "unrouted", "expired"].includes(post.status) || post.created_at < now() - 2 * 86400) {
        await this.db.run("UPDATE seek_match SET sent=2 WHERE user_id=? AND post_id=?", r.user_id, r.post_id);
        continue;
      }
      if (!allowed.has(r.user_id)) {
        const s = await getSeeker(this.db, r.user_id);
        // do'stlarini taklif qilganlarga (3+) kuniga 2 ta qo'shimcha darhol xabar
        const myCap = cap + ((s?.ref_n || 0) >= 3 ? 2 : 0);
        allowed.set(r.user_id, s && (await this.sentToday(r.user_id)) < myCap && cadence(s).instant && (await this.subscribed(s)) ? { ...s, myCap } : null);
      }
      const s = allowed.get(r.user_id);
      if (!s) {
        // bugun darhol yuborilmaydi — kechki jamlanmaga o'tkaziladi (har qadamda qayta o'qilmasin)
        await this.db.run("UPDATE seek_match SET sent=3 WHERE user_id=? AND sent=0", r.user_id);
        continue;
      }
      const m = await vacancyCard(this.app, post, s, { mode: "notif" });
      const res = await this.sendSafe(s.user_id, "🔔 <b>Sizga mos yangi vakansiya</b>\n\n" + m.text, m.markup);
      await this.db.run("UPDATE seek_match SET sent=?, msg_id=?, sent_at=?, via_link=? WHERE user_id=? AND post_id=?",
        res ? 1 : 2, res?.message_id ?? null, now(), m.link ? 1 : 0, r.user_id, r.post_id);
      if (res) {
        sent++;
        if ((await this.sentToday(s.user_id)) >= s.myCap) allowed.set(s.user_id, null);
      }
    }
    return sent;
  }

  /** Kechki jamlanma — hamma faol foydalanuvchilarga (qiziqishi bo'lmasa — viloyatining eng yaxshi bugungi vakansiyalari). */
  async sendDaily(budget) {
    const at = this.db.get("seeker_digest_time") || "19:00";
    const t = localNow();
    if (t.hm < at) return 0;
    const users = await this.db.all(`SELECT * FROM seekers WHERE active=1 AND blocked=0 AND regions<>'' AND COALESCE(digest_day,'')<>? LIMIT ?`, t.date, budget);
    const usd = Number(this.db.get("usd_rate")) || 12800;
    let sent = 0;
    for (const s of users) {
      await saveSeeker(this.db, s.user_id, { digest_day: t.date });
      let rows = await this.db.all(`SELECT p.* FROM seek_match m JOIN posts p ON p.id=m.post_id WHERE m.user_id=? AND m.sent IN (0,3)
        AND p.status IN ${ACCEPTED} AND p.data_json IS NOT NULL AND p.created_at>=? AND ${NOT_HIDDEN} ORDER BY p.created_at DESC LIMIT 30`, s.user_id, now() - 2 * 86400);
      const matched = rows.length;
      if (!rows.length && !seekerWords(s).length) {
        // qiziqish hali yo'q: viloyatda bugun chiqqan, maoshi eng yuqori vakansiyalar
        const regs = seekerRegions(s).filter((r) => r !== "butun");
        const ids = await buildList(this.db, { regions: regs, dislikes: seekerDislikes(s), since: localDayStart() }, 40);
        if (ids.length) rows = await this.db.all(`SELECT * FROM posts WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids.map((x) => x[0]));
      }
      await this.db.run("UPDATE seek_match SET sent=2 WHERE user_id=? AND sent IN (0,3)", s.user_id);
      if (!rows.length || !cadence(s).digest || !(await this.subscribed(s))) continue;
      rows = rows.map((p) => ({ p, sal: salaryUzs(JSON.parse(p.data_json), usd) || 0 }))
        .sort((a, b) => (matched ? b.p.created_at - a.p.created_at : b.sal - a.sal || b.p.created_at - a.p.created_at)).slice(0, 10).map((x) => x.p);
      const head = matched
        ? `📰 <b>Bugun sizga mos ${matched} ta vakansiya</b>${matched > rows.length ? ` (eng yangi ${rows.length} tasi)` : ""}`
        : `📰 <b>Bugungi eng yaxshi vakansiyalar</b> — ${esc(seekerRegions(s).map(rname).join(", "))}\n<i>Yoqqan e'lonlarga 👍 bossangiz, keyingi safar o'shanga o'xshashlarini yuboraman.</i>`;
      const m = await listMessage(this.app, rows, s, head, [[["📋 Barchasini ko'rish", "fd"]]]);
      if (await this.sendSafe(s.user_id, m.text, m.markup)) {
        sent++;
        await this.db.batch(rows.map((r) => ["INSERT INTO seek_match(user_id, post_id, at, sent, sent_at) VALUES(?,?,?,1,?) ON CONFLICT(user_id, post_id) DO UPDATE SET sent=1, sent_at=excluded.sent_at",
          s.user_id, r.id, now(), now()]));
      }
    }
    return sent;
  }

  /** Yuborilgan vakansiya yopilsa — xabar «yopildi» deb tahrirlanadi. */
  async markClosed(limit = 5) {
    const rows = await this.db.all(`SELECT m.user_id, m.post_id, m.msg_id FROM seek_match m JOIN posts p ON p.id=m.post_id
      WHERE m.sent=1 AND m.msg_id IS NOT NULL AND m.closed_done=0 AND p.status='closed' LIMIT ?`, limit);
    let n = 0;
    const usd = Number(this.db.get("usd_rate")) || 12800;
    for (const r of rows) {
      const post = await this.db.one("SELECT * FROM posts WHERE id=?", r.post_id);
      const m = await vacancyCard(this.app, post, null, { mode: "closed" });
      // yopilgan vakansiya o'rniga — shu kasbdagi ochiq vakansiyalar (foydalanuvchi viloyatida)
      const s = await getSeeker(this.db, r.user_id);
      const sims = s ? await similarPosts(this.db, post, JSON.parse(post.data_json), seekerRegions(s), usd, 3) : [];
      const text = sims.length ? m.text + "\n\n🔁 <b>Shunga o'xshash ochiq vakansiyalar:</b>" : m.text;
      const markup = sims.length ? kb([...sims.map((x) => [[simLabel(x), `v:${x.r.id}`]]), [["📋 Boshqa vakansiyalar", "fd"]]]) : undefined;
      try {
        await this.bot.call("editMessageText", { chat_id: r.user_id, message_id: r.msg_id, text, parse_mode: "HTML", reply_markup: markup, link_preview_options: { is_disabled: true } });
        n++;
      } catch { /* xabar o'chirilgan yoki juda eski */ }
      await this.db.run("UPDATE seek_match SET closed_done=1 WHERE user_id=? AND post_id=?", r.user_id, r.post_id);
    }
    return n;
  }

  /** Murojaatdan 3 kun o'tgach natijani so'rash (har kishiga bir vaqtda bittadan, kunduzi). */
  async followUps(limit = 3) {
    if (inWindow(localNow().hm, this.db.get("night_start"), this.db.get("night_end"))) return 0;
    const rows = await this.db.all(`SELECT a.user_id, a.post_id FROM seek_apply a JOIN seekers s ON s.user_id=a.user_id
      WHERE a.asked=0 AND a.at<? AND a.at>=? AND s.blocked=0 GROUP BY a.user_id LIMIT ?`, now() - 3 * 86400, now() - 10 * 86400, limit);
    let n = 0;
    for (const r of rows) {
      await this.db.run("UPDATE seek_apply SET asked=1 WHERE user_id=?  AND asked=0 AND at<?", r.user_id, now() - 3 * 86400);
      const p = await this.db.one("SELECT json_extract(data_json,'$.title') AS title, profession FROM posts WHERE id=?", r.post_id);
      if (!p) continue;
      const name = esc(String(p.title || p.profession || "vakansiya").slice(0, 80));
      const res = await this.sendSafe(r.user_id, `📨 Bir necha kun oldin <b>«${name}»</b> vakansiyasiga murojaat qilgandingiz.\nNatija qanday bo'ldi?`,
        kb(Object.entries(OUTCOMES).map(([k, t]) => [[t, `ao:${k}:${r.post_id}`]])));
      if (res) n++;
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
      // yopilganlarni tekshirish — 5 daqiqada bir (har qadamda emas)
      if (now() - Number(this.db.get("seek_closed_at") || 0) >= 300) {
        await this.db.set("seek_closed_at", now());
        out.closed = await this.markClosed(5);
      }
      out.followup = await this.followUps(3);
      if (this.db.get("employer_enabled") !== false) {
        const { employerTick } = await import("./employer.js");
        const e = await employerTick(this.app, this.bot, 10);
        if (e.notified || e.pushed) out.emp = e;
        const { foundTick } = await import("./talent.js");
        await foundTick(this.app);
      }
    } catch (e) {
      if (!(e instanceof TgError && e.retryAfter)) throw e;
    }
    return out;
  }
}

// ------------------------------------------------------------------ kanallarda kunlik dayjest
/** Kanalda bugun joylangan eng yaxshi vakansiyalar (maosh bo'yicha). */
export async function channelDigest(db, ch, usdRate, limit = 10, { since = null, title = null, min = 3 } = {}) {
  const rows = await db.all(`SELECT pb.message_id, p.* FROM publications pb JOIN posts p ON p.id=pb.post_id
    WHERE pb.channel_id=? AND pb.published_at>=? AND pb.closed=0 AND p.status<>'closed' AND p.data_json IS NOT NULL`, ch.chat_id, since ?? localDayStart());
  const seen = new Set();
  const items = rows.filter((r) => !seen.has(r.id) && seen.add(r.id)).map((r) => ({ r, d: JSON.parse(r.data_json) }))
    .map((x) => ({ ...x, s: salaryUzs(x.d, usdRate) || 0 }))
    .filter((x) => !since || x.s > 0)
    .sort((a, b) => b.s - a.s || b.r.created_at - a.r.created_at).slice(0, limit);
  if (items.length < min) return null;
  const t = localNow();
  const lines = [title || `📰 <b>Bugungi eng yaxshi vakansiyalar</b> — ${String(t.d).padStart(2, "0")}.${String(t.mo).padStart(2, "0")}.${t.y}`, ""];
  const medal = ["🥇", "🥈", "🥉"];
  items.forEach(({ r, d }, i) => {
    const name = esc((d.title || d.profession || "Vakansiya").slice(0, 70));
    const extra = [d.salary_text, d.location].filter(Boolean).map((x) => esc(String(x).slice(0, 50))).join(" · ");
    lines.push(`${since && i < 3 ? medal[i] : `${i + 1}.`} <a href="${postLink(ch, r.message_id)}">${name}</a>${extra ? " — " + extra : ""}`);
  });
  const bot = db.get("seeker_username");
  if (bot) lines.push("", `🔔 Kasbingiz bo'yicha yangi vakansiyalardan birinchi bo'lib xabar olish va qidirish: @${bot}`);
  return lines.join("\n");
}

export { REGION_BY_SLUG };
