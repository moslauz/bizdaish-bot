// Vakansiyani yagona shablonga keltirish (Telegram HTML).
import { PHONE_RE, TME_RE, USERNAME_RE, hashtag } from "./filters.js";
import { REGION_BY_SLUG } from "./regions.js";

export const CAPTION_LIMIT = 1024;
export const TEXT_LIMIT = 4096;

export const esc = (s) => (s == null ? "" : String(s)).trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const NAMED = {
  nbsp: "\u00a0", laquo: "«", raquo: "»", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘",
  ldquo: "“", rdquo: "”", apos: "'", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", times: "×",
  euro: "€", deg: "°", shy: "", zwj: "\u200d", zwnj: "\u200c",
};
export function unescapeHtml(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (all, n) => NAMED[n.toLowerCase()] ?? all)
    .replace(/&amp;/g, "&");
}

/** Telegram ko'radigan uzunlik (UTF-16 birliklarida, teglarsiz). */
export const visibleLen = (html) => unescapeHtml(html.replace(/<[^>]+>/g, "")).length;

function contacts(data) {
  const parts = [];
  for (const p of data.phones || []) parts.push(esc(p));
  for (let u of data.usernames || []) {
    u = (u || "").trim();
    if (u && !u.startsWith("@") && !u.startsWith("http") && !u.includes("t.me")) u = "@" + u;
    parts.push(esc(u));
  }
  for (const l of data.links || []) {
    let host = "";
    try { host = new URL(l).hostname.replace(/^www\./, ""); } catch { continue; }
    const label = /docs\.google\.com\/forms|forms\.gle/i.test(l) ? (data.language === "ru" ? "Анкета" : "Ariza to'ldirish") : host;
    parts.push(`🔗 <a href="${esc(l).replace(/"/g, "&quot;")}">${esc(label)}</a>`);
  }
  return parts.filter(Boolean).join(", ");
}

export function maskContacts(text) {
  return text.replace(PHONE_RE, "—").replace(TME_RE, "—").replace(USERNAME_RE, "—");
}

const cut = (s, n) => {
  s = s.trim();
  return n == null || s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…";
};

/** data — AI natijasi yoki AIsiz rejimdagi {raw_fallback, ...}. */
export function render(data, region, signature, { closed = false, salaryTag = null, limit = CAPTION_LIMIT } = {}) {
  let reqs = (data.requirements || []).filter((r) => r && r.trim());
  const build = (d, reqs_, reqLen) => {
    const lines = [];
    if (closed && d.filled) {
      lines.push(d.language === "ru" ? "✅ <b>СОТРУДНИК НАЙДЕН</b>" : "✅ <b>XODIM TOPILDI</b>", "");
    } else if (closed) {
      lines.push(d.language === "ru" ? "❌ <b>ВАКАНСИЯ ЗАКРЫТА</b>" : "❌ <b>VAKANSIYA YOPILDI</b>", "");
    } else if (d.hot) {
      lines.push(d.language === "ru" ? "🔥 <b>СРОЧНО!</b>" : "🔥 <b>SHOSHILINCH!</b>", "");
    }
    if (d.original_html) {
      lines.push(closed ? esc(maskContacts(unescapeHtml(d.original_html.replace(/<[^>]+>/g, "")))) : d.original_html);
    } else if (d.raw_fallback) {
      lines.push(esc(closed ? maskContacts(d.raw_fallback) : d.raw_fallback));
    } else {
      if (d.title) lines.push(`💼 <b>${esc(d.title)}</b>`);
      for (const [emoji, key] of [["🏢", "employer"], ["📍", "location"], ["💰", "salary_text"], ["🕘", "schedule"]]) {
        if (d[key]) lines.push(`${emoji} ${esc(d[key])}`);
      }
      if (reqs_.length) {
        lines.push("", "📋");
        for (const r of reqs_) lines.push("• " + esc(cut(r, reqLen)));
      }
      const bens = (d.benefits || []).filter((r) => r && r.trim()).slice(0, 6);
      if (bens.length) {
        lines.push("", "✅");
        for (const r of bens) lines.push("• " + esc(cut(r, reqLen)));
      }
      const c = contacts(d);
      if (c && !closed) lines.push("", `📞 ${c}`);
    }
    if (d.verified) lines.push("", `✅ <b>Tasdiqlangan ish beruvchi</b>${typeof d.verified === "string" ? ": " + esc(d.verified) : ""}`);
    const tags = [];
    const reg = REGION_BY_SLUG[region];
    if (reg) tags.push("#" + reg.hashtag);
    const prof = hashtag(d.profession || "");
    if (prof) tags.push(prof);
    if (salaryTag) tags.push(salaryTag);
    if (tags.length) lines.push("", tags.join(" "));
    if (signature) lines.push("", signature.trim());
    return lines.join("\n");
  };

  let text = build(data, reqs, null);
  for (const n of [120, 80, 50]) {
    if (visibleLen(text) <= limit) break;
    text = build(data, reqs, n);
  }
  while (visibleLen(text) > limit && reqs.length) {
    reqs = reqs.slice(0, -1);
    text = build(data, reqs, 50);
  }
  if (visibleLen(text) > limit && data.original_html) {
    // juda uzun (kamdan-kam): formatlashsiz qisqartiriladi
    const raw = unescapeHtml(data.original_html.replace(/<[^>]+>/g, ""));
    const overflow = visibleLen(text) - limit + 2;
    return build({ ...data, original_html: esc(raw.slice(0, Math.max(0, raw.length - overflow))) + "…" }, [], null);
  }
  if (visibleLen(text) > limit && data.raw_fallback) {
    const raw = data.raw_fallback;
    const overflow = visibleLen(text) - limit + 2;
    text = build({ ...data, raw_fallback: raw.slice(0, Math.max(0, raw.length - overflow)) + "…" }, [], null);
  }
  return text;
}

/** AI ishlamay qolganda: hamkor kanal havolalari va imzosini olib tashlash. */
export function stripSourceMentions(text, sourceUsernames) {
  const out = (text || "").split("\n").filter((line) => {
    const low = line.toLowerCase();
    return ![...sourceUsernames].some((u) => low.includes("@" + u) || low.includes("t.me/" + u));
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
