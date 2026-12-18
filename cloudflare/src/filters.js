// Matnni tekshirish: kalit so'zlar, aloqa ma'lumotlari, takrorlanish va maosh heshteglari.

/** So'z belgisi (Unicode harf, raqam, _, apostrof) — regex ichida ishlatiladi. */
export const W = "[\\p{L}\\p{N}_']";

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function norm(text) {
  return (text || "").replace(/[ʻʼ‘’`´]/g, "'").toLowerCase();
}

export const PHONE_RE = /(?<!\d)(?:\+?\s?998[\s\-.]?)?\(?(\d{2})\)?[\s\-.]?(\d{3})[\s\-.]?(\d{2})[\s\-.]?(\d{2})(?!\d)/g;
export const USERNAME_RE = /(?<![\p{L}\p{N}_@])@([A-Za-z][A-Za-z0-9_]{3,31})(?![A-Za-z0-9_])/gu;
export const TME_RE = /(?:https?:\/\/)?(?:t|telegram)\.me\/(?:s\/)?([A-Za-z][A-Za-z0-9_]{3,31})(?![A-Za-z0-9_])/gi;
const URL_RE = /https?:\/\/\S+|(?:t|telegram)\.me\/\S+/gi;

/** So'z oxirida bo'sh joy bo'lsa — to'liq so'z; aks holda so'z boshi (qo'shimchalar bilan) mos keladi. */
export function matchWord(word, lowText) {
  let w = norm(word);
  const whole = w.endsWith(" ");
  w = w.trim();
  if (!w) return false;
  const re = new RegExp(`(?<!${W})${reEsc(w)}${whole ? `(?!${W})` : ""}`, "u");
  return re.test(lowText);
}

export function findWord(words, text) {
  const low = norm(text);
  for (const w of words) if (matchWord(w, low)) return w.trim();
  return null;
}

/** Telefon raqamlari 9 xonali ko'rinishda (masalan, 901234567). */
export function extractPhones(text) {
  const out = [];
  for (const m of (text || "").matchAll(PHONE_RE)) {
    const d = m.slice(1, 5).join("");
    if (!out.includes(d)) out.push(d);
  }
  return out;
}

/** Aloqa sifatida yaroqli tashqi havolalar (ariza formasi, sayt). Telegram havolalari bu yerga kirmaydi. */
export function extractLinks(text) {
  const out = [];
  for (const m of (text || "").matchAll(/https?:\/\/[^\s\]\)<>"]+/gi)) {
    let u = m[0].replace(/[.,;!?]+$/, "");
    if (/^https?:\/\/(?:www\.)?(?:t|telegram)\.me\//i.test(u)) continue;
    const i = u.indexOf("http", 8); // yopishib qolgan takror havolalar
    if (i > 0) u = u.slice(0, i);
    if (!out.includes(u)) out.push(u);
  }
  return out;
}

export function extractUsernames(text) {
  const out = [];
  const all = [...(text || "").matchAll(USERNAME_RE), ...(text || "").matchAll(TME_RE)];
  for (const m of all) {
    const u = m[1].toLowerCase();
    if (!out.includes(u) && !u.startsWith("joinchat") && u !== "addlist" && u !== "share") out.push(u);
  }
  return out;
}

export function digitsOf(s) {
  const d = (s || "").replace(/\D/g, "");
  return d.length >= 9 ? d.slice(-9) : d;
}

export function phonesKey(phones) {
  return [...new Set((phones || []).map(digitsOf).filter((d) => d.length === 9))].sort().join(",");
}

/** Tez, sinxron 53-bitli xesh (cyrb53). */
export function hash53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function textHash(text) {
  let low = norm(text).replace(URL_RE, " ").replace(USERNAME_RE, " ");
  low = low.replace(/[^\p{L}\p{N}_]+/gu, " ").replace(/\s+/g, " ").trim();
  return hash53(low.slice(0, 500));
}

export function titleKey(title) {
  return norm(title).replace(/[^\p{L}\p{N}_]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

export function firstLine(text) {
  for (let line of (text || "").split("\n")) {
    line = line.replace(/[^\p{L}\p{N}_\s']/gu, " ").replace(/\s+/g, " ").trim();
    if (line.length >= 3) return line;
  }
  return "";
}

/** Oylik maoshni so'mga keltirib, oraliq heshtegini qaytaradi. */
export function salaryTag(smin, smax, currency, period, usdRate) {
  const value = smax || smin;
  if (!value || (period && period !== "month")) return null;
  const rates = { UZS: 1, USD: usdRate, EUR: usdRate * 1.08, RUB: usdRate / 90 };
  const rate = currency == null ? 1 : rates[currency];
  if (rate == null) return null;
  let uzs = value * rate;
  if (uzs < 300000) {
    if (value < 1000 && (currency == null || currency === "UZS")) uzs = value * 1000000;
    else return null;
  }
  if (uzs < 3000000) return "#3mlngacha";
  if (uzs < 5000000) return "#3_5mln";
  if (uzs < 10000000) return "#5_10mln";
  return "#10mlndan";
}

export function hashtag(word) {
  const w = (word || "").replace(/[ʻʼ‘’`´']/g, "").replace(/[^\p{L}\p{N}_]+/gu, "_").replace(/^_+|_+$/g, "");
  if (!w || w.length > 30) return null;
  return "#" + w[0].toUpperCase() + w.slice(1);
}

export function looksRussian(text) {
  let cyr = 0, uz = 0;
  for (const ch of (text || "").toLowerCase()) {
    if ((ch >= "а" && ch <= "я") || ch === "ё") cyr++;
    if ("ўқғҳ".includes(ch)) uz++;
  }
  return cyr > 20 && uz === 0;
}

export function fmtPhone(d9) {
  return `+998 ${d9.slice(0, 2)} ${d9.slice(2, 5)} ${d9.slice(5, 7)} ${d9.slice(7)}`;
}

// O'zbek kirill → lotin (AI unutib qoldirgan joylar uchun kafolat).
const CYR = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "s", ч: "ch", ш: "sh", щ: "sh",
  ъ: "'", ь: "", ы: "i", э: "e", ю: "yu", я: "ya", ў: "o'", қ: "q", ғ: "g'", ҳ: "h",
};
const VOWELS = "аеёиоуэюяўАЕЁИОУЭЮЯЎ";
export function cyrToLat(text) {
  if (!text || !/[\u0400-\u04FF]/.test(text)) return text;
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const low = ch.toLowerCase();
    let lat = CYR[low];
    if (lat === undefined) { out += ch; continue; }
    const prev = text[i - 1] || " ";
    if (low === "е" && (!/[\u0400-\u04FF]/.test(prev) || VOWELS.includes(prev) || "ъьЪЬ".includes(prev))) lat = "ye";
    if (ch !== low && lat) {
      const next = text[i + 1] || "";
      const wordUpper = next && next !== next.toLowerCase();
      lat = wordUpper ? lat.toUpperCase() : lat[0].toUpperCase() + lat.slice(1);
    }
    out += lat;
  }
  return out;
}

/** AI natijasidagi matn maydonlarini lotinga o'giradi (aloqa ma'lumotlaridan tashqari). */
export function latinizeData(data) {
  const skip = new Set(["phones", "usernames", "links", "language", "salary_currency", "salary_period", "region_guess"]);
  for (const [k, v] of Object.entries(data)) {
    if (skip.has(k)) continue;
    if (typeof v === "string") data[k] = cyrToLat(v);
    else if (Array.isArray(v)) data[k] = v.map((x) => (typeof x === "string" ? cyrToLat(x) : x));
  }
  return data;
}
