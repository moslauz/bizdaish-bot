// Ish izlovchilar uchun qo'shimchalar: murojaat (tayyor matn + natijani so'rash), maosh statistikasi,
// yopilgan vakansiya o'rniga o'xshashlari, «Foydali» bo'lim matnlari.
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { rname } from "./regions.js";
import { ACCEPTED, NOT_HIDDEN, profKey, salaryUzs, seekerRegions } from "./seekers.js";

// ------------------------------------------------------------------ maosh statistikasi
const mln = (n) => {
  const v = n / 1e6;
  return (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10).toString().replace(".", ",") + " mln";
};
export const fmtMln = mln;

const pct = (arr, q) => {
  const i = (arr.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(arr[lo] + (arr[hi] - arr[lo]) * (i - lo));
};

/**
 * Kuniga bir marta: oxirgi 60 kundagi vakansiyalardan kasb × viloyat bo'yicha maosh (25%, mediana, 75%).
 * Natija salary_stats jadvalida — kartochkada bitta qator o'qiladi.
 */
export async function rebuildSalaryStats(db, usdRate, days = 60) {
  const rows = await db.all(`SELECT region, profession, json_extract(data_json,'$.title') AS title, json_extract(data_json,'$.salary_min') AS smin,
    json_extract(data_json,'$.salary_max') AS smax, json_extract(data_json,'$.salary_currency') AS cur, json_extract(data_json,'$.salary_period') AS per
    FROM posts WHERE status IN ${ACCEPTED.replace(")", ",'closed')")} AND data_json IS NOT NULL AND created_at>=?
    AND (json_extract(data_json,'$.salary_min') IS NOT NULL OR json_extract(data_json,'$.salary_max') IS NOT NULL)`, now() - days * 86400);
  const groups = new Map();
  const add = (key, region, name, v) => {
    const k = key + "|" + region;
    if (!groups.has(k)) groups.set(k, { key, region, vals: [], names: new Map() });
    const g = groups.get(k);
    g.vals.push(v);
    if (name) g.names.set(name, (g.names.get(name) || 0) + 1);
  };
  for (const r of rows) {
    // oraliq bo'lsa — o'rtasi (salaryUzs yuqori chegarani oladi)
    const mid = r.smin && r.smax ? (r.smin + r.smax) / 2 : null;
    const v = salaryUzs({ salary_max: mid || r.smax || r.smin, salary_currency: r.cur, salary_period: r.per }, usdRate);
    if (!v || v > 100e6) continue;
    const key = profKey(r.profession, r.title);
    if (!key) continue;
    const name = String(r.profession || r.title || "").trim().slice(0, 30);
    add(key, r.region, name, v);
    add(key, "butun", name, v);
  }
  const stmts = [["DELETE FROM salary_stats"]];
  for (const g of groups.values()) {
    if (g.vals.length < 3) continue;
    g.vals.sort((a, b) => a - b);
    const name = [...g.names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || g.key;
    stmts.push(["INSERT INTO salary_stats(key, region, name, n, p25, med, p75, at) VALUES(?,?,?,?,?,?,?,?)",
      g.key, g.region, name, g.vals.length, pct(g.vals, 0.25), pct(g.vals, 0.5), pct(g.vals, 0.75), now()]);
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return stmts.length - 1;
}

/** Kasb bo'yicha statistika: avval viloyat, bo'lmasa butun respublika (kamida 5 ta e'lon). */
export async function salaryFor(db, key, region) {
  if (!key) return null;
  const rows = await db.all("SELECT * FROM salary_stats WHERE key=? AND region IN (?, 'butun')", key, region || "butun");
  const reg = rows.find((r) => r.region === region && r.n >= 5);
  return reg || rows.find((r) => r.region === "butun" && r.n >= 5) || null;
}

/** Kartochka uchun bitta qator: «📊 Odatda: 4,2 mln (3,5–5 mln) · bu maosh o'rtachadan 15% yuqori». */
export async function salaryLine(app, post, d) {
  const st = await salaryFor(app.db, profKey(post.profession, d.title), post.region);
  if (!st) return "";
  const where = st.region === "butun" ? "O'zbekiston bo'yicha" : rname(st.region) + "da";
  let cmp = "";
  const v = salaryUzs(d, Number(app.db.get("usd_rate")) || 12800);
  if (v) {
    const diff = Math.round(((v - st.med) / st.med) * 100);
    cmp = diff >= 10 ? ` · bu e'londa <b>${diff}% yuqori</b> ⬆️` : diff <= -10 ? ` · bu e'londa ${-diff}% past` : " · bu e'londa o'rtacha";
  }
  return `📊 ${where} odatda: <b>${mln(st.med)}</b> (${mln(st.p25)}–${mln(st.p75)})${cmp}`;
}

/** «💰 Maoshlar» kartochkasi: viloyatdagi eng ko'p e'lon qilinadigan kasblar maoshi. */
export async function salaryOverview(db, s) {
  const reg = seekerRegions(s).find((r) => r !== "butun") || "butun";
  let rows = await db.all("SELECT * FROM salary_stats WHERE region=? AND n>=5 ORDER BY n DESC LIMIT 12", reg);
  let where = reg === "butun" ? "O'zbekiston" : rname(reg);
  if (rows.length < 4 && reg !== "butun") {
    rows = await db.all("SELECT * FROM salary_stats WHERE region='butun' AND n>=5 ORDER BY n DESC LIMIT 12");
    where = "O'zbekiston";
  }
  if (!rows.length) return { text: "💰 <b>Maoshlar</b>\n\nHali yetarli ma'lumot yig'ilmadi — bir-ikki kundan keyin qarab ko'ring.", rows };
  rows.sort((a, b) => b.med - a.med);
  const lines = [`💰 <b>Maoshlar — ${esc(where)}</b>`, "<i>Oxirgi 2 oydagi e'lonlar bo'yicha, oylik (o'rtacha va odatiy oraliq):</i>", ""];
  for (const r of rows) lines.push(`• ${esc(cap(r.name))}: <b>${mln(r.med)}</b> <i>(${mln(r.p25)}–${mln(r.p75)}, ${r.n} ta e'lon)</i>`);
  lines.push("", "🔎 Boshqa kasbni bilish uchun «Kasb bo'yicha» ni bosib, nomini yozing.");
  return { text: lines.join("\n"), rows };
}

/** Bitta kasb: viloyatlar bo'yicha taqqoslash. */
export async function salaryByProfession(db, text) {
  const key = profKey(text, "");
  if (!key) return null;
  const rows = await db.all("SELECT * FROM salary_stats WHERE key=? AND n>=3 ORDER BY med DESC", key);
  const all = rows.find((r) => r.region === "butun");
  if (!all) return null;
  const lines = [`💰 <b>${esc(cap(all.name))}</b> — oylik maosh`, "",
    `🇺🇿 O'zbekiston bo'yicha: <b>${mln(all.med)}</b> (${mln(all.p25)}–${mln(all.p75)}, ${all.n} ta e'lon)`];
  const regs = rows.filter((r) => r.region !== "butun").slice(0, 8);
  if (regs.length) {
    lines.push("", "<b>Viloyatlar bo'yicha:</b>");
    for (const r of regs) lines.push(`• ${esc(rname(r.region))}: ${mln(r.med)}${r.n < 5 ? " <i>(kam ma'lumot)</i>" : ""}`);
  }
  return lines.join("\n");
}

const cap = (s) => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1);

// ------------------------------------------------------------------ o'xshash vakansiyalar
/** Shu kasbdagi (bo'lmasa shu viloyatdagi) ochiq vakansiyalar — maoshi yuqorilari birinchi. */
export async function similarPosts(db, post, d, regions, usdRate, limit = 3) {
  const key = profKey(post.profession, d.title);
  const regs = regions.filter((r) => r !== "butun");
  const regSql = regs.length ? `AND p.region IN (${regs.map(() => "?").join(",")})` : "";
  const base = `SELECT p.* FROM posts p WHERE p.id<>? AND p.status IN ${ACCEPTED} AND p.data_json IS NOT NULL AND p.created_at>=? ${regSql} AND ${NOT_HIDDEN}`;
  let rows = key ? await db.all(`${base} AND p.stext LIKE ? ORDER BY p.created_at DESC LIMIT 30`, post.id, now() - 7 * 86400, ...regs, `%${key}%`) : [];
  rows = rows.filter((r) => r.status !== "expired");
  return rows.map((r) => ({ r, d: JSON.parse(r.data_json) })).map((x) => ({ ...x, s: salaryUzs(x.d, usdRate) || 0 }))
    .sort((a, b) => b.s - a.s || b.r.created_at - a.r.created_at).slice(0, limit);
}

export const simLabel = ({ d }) => {
  const t = String(d.title || d.profession || "Vakansiya").slice(0, 32);
  return d.salary_text ? `${t} · ${String(d.salary_text).slice(0, 18)}` : t;
};

// ------------------------------------------------------------------ murojaat
/** Vakansiyadagi Telegram aloqasi (kanal/bot emas, odam bo'lishi ehtimoli yuqori). */
export function contactsOf(d) {
  const users = (d.usernames || []).map((u) => String(u).replace(/^@/, "")).filter((u) => /^\w{4,32}$/.test(u) && !/bot$/i.test(u));
  const phones = (d.phones || []).filter(Boolean).slice(0, 3);
  return { users: users.slice(0, 2), phones };
}

export function applyText(s, d) {
  const title = String(d.title || d.profession || "vakansiya").slice(0, 80);
  const r = s?.resume ? JSON.parse(s.resume) : null;
  const lines = [`Assalomu alaykum! «Bizda ish» kanalida «${title}» vakansiyasini ko'rdim, ishlashga qiziqyapman.`];
  if (r) {
    lines.push("", `Ismim: ${s.first_name || "—"}`);
    if (r.prof) lines.push(`Kasbim: ${r.prof}`);
    if (r.exp) lines.push(`Tajribam: ${r.exp}`);
    if (r.salary) lines.push(`Kutayotgan maoshim: ${mln(r.salary)} so'm`);
    if (r.about) lines.push(`O'zim haqimda: ${r.about.slice(0, 300)}`);
    if (r.phone) lines.push(`Telefonim: ${r.phone}`);
  }
  lines.push("", "Suhbatga qachon kelsam bo'ladi?");
  return lines.join("\n");
}

export async function logApply(db, userId, postId) {
  await db.run("INSERT OR IGNORE INTO seek_apply(user_id, post_id, at) VALUES(?,?,?)", userId, postId, now());
}

export const OUTCOMES = {
  h: "🎉 Ishga kirdim",
  w: "⏳ Hali javob yo'q",
  r: "🙅 Rad etishdi",
  n: "📵 Bog'lanib bo'lmadi",
};

// ------------------------------------------------------------------ «Foydali» bo'lim
export const USEFUL = {
  iv: ["🗣 <b>Suhbatga tayyorlanish</b>", "",
    "<b>Oldindan:</b>",
    "• Kompaniya haqida 5 daqiqa o'qing: nima bilan shug'ullanadi, qayerda joylashgan.",
    "• Manzilni oldindan aniqlang, 10 daqiqa erta boring.",
    "• Pasport, diplom (bo'lsa) va rezyume nusxasini oling.",
    "• Toza, oddiy kiyim — ish turiga mos.", "",
    "<b>Ko'p beriladigan savollar va qanday javob berish:</b>",
    "• <i>«O'zingiz haqingizda gapiring»</i> — 1 daqiqa: tajriba, nimani yaxshi qilasiz, nega shu ish.",
    "• <i>«Nega oldingi ishdan ketdingiz?»</i> — oldingi ish beruvchini yomonlamang: «o'sishni xohlayman» deng.",
    "• <i>«Kuchli tomoningiz?»</i> — misol bilan: «kassada 2 yil, birorta kamomad bo'lmagan».",
    "• <i>«Qancha maosh kutyapsiz?»</i> — oraliq ayting (botdagi 💰 Maoshlar bo'limiga qarang).",
    "• <i>«Savolingiz bormi?»</i> — albatta so'rang: ish vaqti, maosh qachon beriladi, sinov muddati, rasmiylashtirish.", "",
    "<b>Oxirida:</b> javobni qachon kutishni so'rang va rahmat ayting. 2–3 kunda javob bo'lmasa, o'zingiz qo'ng'iroq qiling."].join("\n"),
  cv: ["📄 <b>Yaxshi rezyume qanday bo'ladi</b>", "",
    "• <b>Qisqa</b> — 1 sahifa. Ish beruvchi 30 soniyada ko'rib chiqadi.",
    "• <b>Tepada:</b> ism, telefon, shahar, qaysi lavozimga.",
    "• <b>Tajriba:</b> oxirgi ishdan boshlab — qayerda, qachondan qachongacha, nima qildingiz (raqamlar bilan: «kuniga 100+ mijoz»).",
    "• <b>Ko'nikmalar:</b> kompyuter, tillar, haydovchilik toifasi, 1C, kassa apparati…",
    "• <b>Rasm</b> — oddiy, toza fon.",
    "• Imlo xatolarini tekshiring — bu birinchi taassurot.", "",
    "💡 Botdagi rezyumeni to'ldirsangiz, «📨 Murojaat qilish» bosilganda u ish beruvchiga yoziladigan xabarga o'zi qo'shiladi."].join("\n"),
  sc: ["🛡 <b>Firibgarlikdan saqlanish</b>", "",
    "Quyidagilar — <b>xavf belgisi</b>:",
    "• Ishga olish uchun oldindan pul so'rashadi (hujjat, forma, o'qish, «depozit»).",
    "• Karta ma'lumotlari, SMS kod yoki parol so'rashadi.",
    "• «Kuniga 1–2 soat, oyiga 10 mln» — juda katta va oson daromad va'dasi.",
    "• Chet elda ish: vizani «tez» qilib berishni va'da qilib, pul so'rashadi.",
    "• Pasportingizni «saqlab qo'yish» uchun olib qolishmoqchi.",
    "• Manzil yo'q, faqat Telegram orqali gaplashishadi.", "",
    "✅ <b>Halol ish beruvchi</b> ishga olish uchun pul olmaydi.",
    "Shubhali e'lonni ko'rsangiz — kartochka ostidagi ⚠️ ni bosing, biz tekshiramiz."].join("\n"),
  lw: ["⚖️ <b>Huquqlaringiz (qisqacha)</b>", "",
    "• Ishga qabul <b>yozma mehnat shartnomasi</b> bilan rasmiylashtiriladi — nusxasini so'rang.",
    "• Sinov muddati <b>3 oydan</b> oshmaydi va shartnomada yozilishi kerak.",
    "• Oddiy ish vaqti haftasiga <b>40 soatdan</b> oshmaydi.",
    "• Har yili kamida <b>21 kalendar kun</b> haq to'lanadigan ta'til beriladi.",
    "• Ish haqi shartnomada yozilgan miqdorda va o'z vaqtida to'lanadi.", "",
    "<i>Bu qisqa eslatma, yuridik maslahat emas. Batafsil — O'zbekiston Respublikasi Mehnat kodeksida.</i>"].join("\n"),
};

/** Kasb turi bo'yicha suhbat savollari (rezyumedagi kasbga qarab tanlanadi). */
export const IV_TYPES = [
  { id: "sav", name: "🛒 Savdo, kassa", re: /sot|kass|savdo|prodav|konsult|market/, q: [
    "Mijoz norozi bo'lsa nima qilasiz?", "Kassada kamomad chiqsa nima qilasiz?", "Mahsulotni qanday taklif qilasiz? (shu yerda sotib ko'rsating)",
    "Kuniga nechta mijoz bilan ishlagansiz?"] },
  { id: "hay", name: "🚗 Haydovchi, kuryer", re: /hayd|voditel|kuryer|kurer|dostav|ekspeditor|taksi/, q: [
    "Qaysi toifadagi guvohnomangiz bor, staj qancha?", "Shaharni qanchalik yaxshi bilasiz?", "Yo'lda buzilish bo'lsa nima qilasiz?",
    "Kechikib qolsangiz mijozga nima deysiz?"] },
  { id: "osh", name: "🍳 Oshpaz, ofitsiant", re: /osh|povar|ofits|bar|kafe|restoran|novvoy|qandolat|konditer/, q: [
    "Qaysi taomlarni yaxshi tayyorlaysiz?", "Gavjum vaqtda bir nechta buyurtmani qanday boshqarasiz?", "Sanitariya talablariga qanday rioya qilasiz?",
    "Mijoz taomdan norozi bo'lsa nima qilasiz?"] },
  { id: "ofi", name: "💼 Ofis, menejer", re: /menej|admin|operator|hisob|buxgal|kotib|ofis|kadr|hr|yurist/, q: [
    "Qaysi dasturlarda ishlay olasiz (Excel, 1C, CRM)?", "Bir vaqtda ko'p ish tushsa, qaysi birini birinchi qilasiz?",
    "Xatoga yo'l qo'ygan vaqtingiz va undan nima o'rgandingiz?", "5 yildan keyin o'zingizni qayerda ko'rasiz?"] },
  { id: "it", name: "💻 IT, dizayn", re: /dastur|program|develop|frontend|backend|dizayn|design|smm|it\b/, q: [
    "Portfoliongizdagi eng yaxshi ishingizni ko'rsating va tushuntiring.", "Muddat yaqin, vazifa tugamagan — nima qilasiz?",
    "Yangi texnologiyani qanday o'rganasiz?", "Jamoada kelishmovchilik bo'lsa nima qilasiz?"] },
  { id: "qur", name: "🔨 Qurilish, usta", re: /qurilish|usta|svarsh|payvand|elektr|santex|malyar|stroit|montaj/, q: [
    "Qaysi ishlarni mustaqil bajara olasiz?", "O'z asboblaringiz bormi?", "Xavfsizlik qoidalariga qanday rioya qilasiz?",
    "Oldingi obyektlaringizdan rasm ko'rsata olasizmi?"] },
];

export function ivTypeFor(text) {
  const t = String(text || "").toLowerCase();
  return IV_TYPES.find((x) => x.re.test(t)) || null;
}

export function ivTypeText(t) {
  return [`🗣 <b>${t.name.replace(/^\S+\s/, "")} — suhbatda so'raladigan savollar</b>`, "",
    ...t.q.map((q, i) => `${i + 1}. ${q}`), "",
    "💡 Har biriga 1–2 jumlali javobni oldindan o'ylab qo'ying, iloji bo'lsa — hayotiy misol bilan."].join("\n");
}

/** Rezyumeni boshqalarga yuborish uchun tayyor matn. */
export function resumeText(s) {
  const r = s?.resume ? JSON.parse(s.resume) : null;
  if (!r) return null;
  return ["📄 REZYUME", "", `👤 ${s.first_name || ""}`.trim(), `💼 ${r.prof || ""}`, `📅 Tajriba: ${r.exp || "—"}`,
    `💰 Kutilgan maosh: ${r.salary ? mln(r.salary) + " so'm" : "kelishiladi"}`, r.about ? `📝 ${r.about}` : null, r.phone ? `📞 ${r.phone}` : null]
    .filter((x) => x != null).join("\n");
}
