// Hamkor postini asl holida saqlash: faqat boshqa kanallar havolalari olib tashlanadi va tartib to'g'rilanadi.
import { cyrToLat } from "./filters.js";
import { unescapeHtml } from "./formatter.js";

const escText = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => escText(s).replace(/"/g, "&quot;");

const TAGS = {
  b: "b", strong: "b", i: "i", em: "i", u: "u", ins: "u", s: "s", strike: "s", del: "s",
  code: "code", pre: "pre", blockquote: "blockquote", "tg-spoiler": "tg-spoiler",
};
const VOID = new Set(["img", "hr", "wbr", "input", "meta", "link", "source"]);
const TOKEN_RE = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|(<)/g;

/** t.me/s sahifasidagi post HTMLini Telegram qabul qiladigan HTMLga aylantiradi (formatlash saqlanadi). */
export function htmlToTg(html) {
  const src = String(html || "")
    .replace(/<i class="emoji"[^>]*>([\s\S]*?)<\/i>/g, (_, inner) => inner.replace(/<[^>]+>/g, ""))
    .replace(/<tg-emoji[^>]*>([\s\S]*?)<\/tg-emoji>/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n");
  let out = "";
  const stack = [];
  for (const m of src.matchAll(TOKEN_RE)) {
    if (m[4] != null) { out += escText(unescapeHtml(m[4]).replace(/\u00a0/g, " ")); continue; }
    if (m[5] != null) { out += "&lt;"; continue; }
    const closing = m[1] === "/", name = m[2].toLowerCase(), attrs = m[3] || "";
    if (VOID.has(name) || attrs.trim().endsWith("/")) continue;
    if (closing) {
      const t = stack.pop();
      if (t) out += `</${t}>`;
      continue;
    }
    let t = TAGS[name] || null;
    if (name === "span" && /tg-spoiler/.test(attrs)) t = "tg-spoiler";
    if (name === "a") {
      const href = unescapeHtml(/href="([^"]*)"/.exec(attrs)?.[1] || "");
      if (/^(https?:\/\/|mailto:)/i.test(href)) { out += `<a href="${escAttr(href)}">`; stack.push("a"); continue; }
      t = null; // #xeshteg, ichki havolalar — oddiy matn
    }
    if (t) out += `<${t}>`;
    stack.push(t);
  }
  return out.trim();
}

/** Oddiy matndan (HTML yo'q bo'lsa) — xavfsiz HTML. */
export function textToTg(text) {
  return escText(String(text || "").split("\n").filter((l) => !/^\[havola: /.test(l)).join("\n")).trim();
}

const TME_PATH = /^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(.+)$/i;
const SKIP_NAMES = new Set(["addlist", "joinchat", "share", "s", "c", "iv", "proxy", "socks"]);

/** Matndagi @username va t.me/username havolalari (kichik harfda). */
export function usernamesIn(html) {
  const out = new Set();
  const s = String(html || "");
  for (const m of s.matchAll(/(?:^|[^\w@./])@([A-Za-z][\w]{3,31})\b/g)) out.add(m[1].toLowerCase());
  for (const m of s.matchAll(/(?:t|telegram)\.me\/(?:s\/)?([A-Za-z][\w]{3,31})/gi)) {
    const u = m[1].toLowerCase();
    if (!SKIP_NAMES.has(u)) out.add(u);
  }
  return out;
}

/** Havola boshqa kanalga (yoki papka/taklif havolasiga) olib boradimi. */
export function isChannelLink(url, drop) {
  const m = TME_PATH.exec(String(url || "").trim());
  if (!m) return false;
  const path = m[1].toLowerCase();
  if (/^(?:addlist\/|\+|joinchat\/)/.test(path)) return true;
  const user = path.replace(/^s\//, "").split(/[/?#]/)[0];
  return drop.has(user);
}

const MARK = "\u0001";
const DROPPED = "\u0002";
const tagsOnly = (line) => (line.match(/<[^>]+>/g) || []).join("");
const PROMO_NEAR_LINK = /obuna|kanal|канал|подпис|guruh|групп|ulan|присоедин|batafsil|подробн|ko'?proq|ish\s*bor/i;
const PROMO_LINE = /obuna\s*bo|подпиш/i;

/** Telegram HTMLdagi ochilmay/yopilmay qolgan teglarni tuzatadi. */
export function balanceTags(html) {
  let out = "";
  const stack = [];
  for (const m of html.matchAll(/<(\/?)([a-z-]+)([^>]*)>|[^<]+|</g)) {
    if (!m[2]) { out += m[0]; continue; }
    const name = m[2];
    if (m[1]) {
      const i = stack.lastIndexOf(name);
      if (i < 0) continue;
      while (stack.length > i) out += `</${stack.pop()}>`;
    } else {
      stack.push(name);
      out += m[0];
    }
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return out.replace(/<(b|i|u|s|code|tg-spoiler)><\/\1>/g, "");
}

/**
 * Asl postni tozalaydi: drop — olib tashlanadigan kanal username'lari (hamkor va boshqa kanallar).
 * Boshqa hech narsa o'chirilmaydi; o'zbekcha kirill matn lotinga o'tkaziladi (latin=true).
 */
export function cleanOriginal(html, { drop = new Set(), latin = false } = {}) {
  let out = "";
  let skipAnchor = false;
  for (const m of String(html || "").matchAll(/<(\/?)([a-z-]+)([^>]*)>|([^<]+)/g)) {
    if (m[4] != null) {
      if (skipAnchor) continue;
      let t = unescapeHtml(m[4]);
      t = t.replace(/(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/[^\s<]+/gi, (u) => (isChannelLink(u, drop) ? MARK : u));
      t = t.replace(/(^|[^\w@./])@([A-Za-z][\w]{3,31})\b/g, (all, pre, u) => (drop.has(u.toLowerCase()) ? pre + MARK : all));
      if (latin) t = cyrToLat(t);
      out += escText(t);
      continue;
    }
    if (m[2] === "a") {
      if (m[1]) { if (skipAnchor) { skipAnchor = false; continue; } out += m[0]; continue; }
      const href = unescapeHtml(/href="([^"]*)"/.exec(m[3])?.[1] || "");
      if (isChannelLink(href, drop)) { skipAnchor = true; out += MARK; continue; }
    }
    if (!skipAnchor) out += m[0];
  }
  const lines = [];
  for (const line of out.split("\n")) {
    const vis = unescapeHtml(line.replace(/<[^>]+>/g, ""));
    if (vis.includes(MARK)) {
      const rest = vis.replace(new RegExp(MARK, "g"), "").trim();
      const letters = rest.replace(/[^\p{L}\p{N}]/gu, "");
      if (letters.length <= 20 || PROMO_NEAR_LINK.test(rest)) { lines.push(DROPPED + tagsOnly(line)); continue; }
      lines.push(line.replace(new RegExp(`[ \\t]*${MARK}`, "g"), ""));
      continue;
    }
    if (PROMO_LINE.test(vis) && vis.trim().length <= 70) { lines.push(DROPPED + tagsOnly(line)); continue; }
    lines.push(line);
  }
  // tashlangan qator butunlay yo'qoladi (teglari keyingi qatorga qo'shiladi — muvozanat buzilmasin)
  const kept = [];
  let carry = "";
  for (const l of lines) {
    if (l.startsWith(DROPPED)) { carry += l.slice(1); continue; }
    kept.push(carry + l);
    carry = "";
  }
  if (carry) kept.push(carry);
  // tekislash uchun qo'yilgan ortiqcha bo'shliqlar (nbsp) olib tashlanadi
  const text = kept.map((l) => l.replace(/\u00a0/g, " ").replace(/[ \t]{2,}/g, " ").replace(/^[ \t]+|[ \t]+$/g, "")).join("\n")
    .replace(/\n[ \t]*(?=\n)/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  // oxiridagi faqat bezakdan iborat qatorlar (〰️〰️, ➖➖, ———) — olib tashlangan reklamaning ajratgichi
  const res = balanceTags(text).split("\n");
  const hasContent = (l) => /[\p{L}\p{N}]/u.test(unescapeHtml(l.replace(/<[^>]+>/g, "")));
  while (res.length && !hasContent(res[res.length - 1])) {
    const tags = tagsOnly(res.pop());
    if (tags && res.length) res[res.length - 1] += tags;
  }
  // boshidagi mazmunsiz qatorlar (yolg'iz "#", bezak) — olib tashlangan heshteg/havolaning qoldig'i
  while (res.length > 1 && !hasContent(res[0])) {
    const tags = tagsOnly(res.shift());
    if (tags) res[0] = tags + res[0];
  }
  return balanceTags(res.join("\n")).replace(/^\s+|\s+$/g, "");
}

/** Yopilgan vakansiya uchun: formatlash olib tashlanadi, aloqalar yashiriladi (mask — formatter'dan). */
export function plainOf(html) {
  return unescapeHtml(String(html || "").replace(/<[^>]+>/g, ""));
}
export { escText };
