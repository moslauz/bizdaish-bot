// Ochiq kanallarni t.me/s/<username> veb-sahifasi orqali o'qish (userbotsiz).
import { unescapeHtml } from "./formatter.js";
import { htmlToTg } from "./original.js";

const UA = "Mozilla/5.0 (compatible; TelegramPreviewReader/1.0)";

export class TmeError extends Error {
  constructor(msg, permanent = false) {
    super(msg);
    this.permanent = permanent; // kanal yo'q yoki ochiq ko'rinishi o'chirilgan
  }
}

export function parseCount(s) {
  if (!s) return null;
  const m = /^([\d.,]+)\s*([KM]?)/i.exec(s.trim());
  if (!m) return null;
  const n = parseFloat(m[1].replace(",", "."));
  return Math.round(n * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] || 1));
}

function htmlToText(html) {
  const links = [];
  const body = html.replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (_, href, inner) => {
    const label = unescapeHtml(inner.replace(/<[^>]+>/g, "")).trim();
    const url = unescapeHtml(href);
    if (!url.startsWith("?") && !url.startsWith("/") && !url.startsWith("tg:") && label !== url
      && !label.startsWith("#") && !url.includes(label) && !links.includes(url)) links.push(url);
    return inner;
  });
  let text = unescapeHtml(body.replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, ""));
  text = text.replace(/\u00a0/g, " ").trim();
  if (links.length) text += "\n" + links.map((u) => `[havola: ${u}]`).join("\n");
  return text;
}

/** Sahifadan postlar ro'yxati: [{id, text, date, views, forwarded}] (id bo'yicha o'sish tartibida). */
export function parsePage(html) {
  const posts = [];
  const parts = html.split('class="tgme_widget_message_wrap');
  for (const p of parts.slice(1)) {
    const id = /data-post="[^"/]+\/(\d+)"/.exec(p)?.[1];
    if (!id) continue;
    if (p.includes("service_message")) continue;
    const textHtml = /<div class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/.exec(p)?.[1];
    const date = /<time datetime="([^"]+)"/.exec(p)?.[1];
    posts.push({
      id: +id,
      text: textHtml ? htmlToText(textHtml) : "",
      html: textHtml ? htmlToTg(textHtml) : "",
      date: date ? Math.floor(Date.parse(date) / 1000) : null,
      views: parseCount(/tgme_widget_message_views">([^<]+)</.exec(p)?.[1]),
      forwarded: p.includes("tgme_widget_message_forwarded_from"),
    });
  }
  posts.sort((a, b) => a.id - b.id);
  return posts;
}

export function parseTitle(html) {
  const t = /<meta property="og:title" content="([^"]*)"/.exec(html)?.[1];
  return t ? unescapeHtml(t) : null;
}

/** Kanal sahifasini o'qiydi. after — shu raqamdan keyingi postlar. */
export async function fetchChannel(username, { after = null, before = null, fetchImpl = fetch } = {}) {
  let url = `https://t.me/s/${username}`;
  if (after) url += `?after=${after}`;
  else if (before) url += `?before=${before}`;
  let r;
  try {
    r = await fetchImpl(url, { headers: { "User-Agent": UA, "Accept-Language": "en" }, redirect: "manual" });
  } catch (e) {
    throw new TmeError(`t.me bilan aloqa yo'q: ${e.message || e}`);
  }
  if (r.status === 302 || r.status === 301) {
    throw new TmeError("kanal topilmadi yoki uning ochiq ko'rinishi (preview) o'chirilgan", true);
  }
  if (r.status === 429) throw new TmeError("t.me cheklovi (429)");
  if (r.status !== 200) throw new TmeError(`t.me javobi ${r.status}`);
  const html = await r.text();
  if (!html.includes("tgme_channel_info") && !html.includes("tgme_widget_message")) {
    throw new TmeError("kanal topilmadi yoki ochiq emas", true);
  }
  return { posts: parsePage(html), title: parseTitle(html) };
}

/** @username, t.me/username, https://t.me/s/username — kanal nomini ajratadi. Yopiq havolalar uchun null. */
export function parseRef(ref) {
  ref = (ref || "").trim();
  if (/(?:t|telegram)\.me\/(?:\+|joinchat\/)/i.test(ref)) return { private: true };
  const m = /^(?:https?:\/\/)?(?:t|telegram)\.me\/(?:s\/)?([A-Za-z][\w]{3,31})\/?(?:\d+)?\/?$/i.exec(ref)
    || /^@?([A-Za-z][\w]{3,31})$/.exec(ref);
  return m ? { username: m[1].toLowerCase() } : null;
}
