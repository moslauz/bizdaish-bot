// Potensial mijozlar: manba kanallarda ko'p va qayta-qayta vakansiya beradigan ish beruvchilar (telefon bo'yicha).
// Ular — «Bizda ish»ga bepul joylash, brend paket va pullik xizmatlar uchun eng yaxshi nomzodlar.
import * as F from "./filters.js";
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { rname } from "./regions.js";
import { fmtSum, salaryUzs } from "./seekers.js";

export const LEAD_STATUSES = { yangi: "🆕 Yangi", boglanildi: "📞 Bog'lanildi", mijoz: "🤝 Mijoz bo'ldi", rad: "❌ Qiziqmadi" };

const DAYS = 30;

/** Oxirgi 30 kun: vakansiyalar (qabul qilingan) va takroriy e'lonlar telefon bo'yicha guruhlanadi, ball hisoblanadi. */
export async function rebuildLeads(db) {
  const since = now() - DAYS * 86400;
  const usd = Number(db.get("usd_rate")) || 12800;
  const acc = await db.all(`SELECT region, phones_key, data_json, created_at FROM posts WHERE created_at>=? AND phones_key<>''
    AND data_json IS NOT NULL AND status IN ('queued','published','expired','closed','unrouted')`, since);
  const dup = await db.all("SELECT phones_key FROM posts WHERE created_at>=? AND status='duplicate' AND phones_key<>''", since);
  const bl = await db.blacklist();
  const g = new Map();
  for (const p of acc) {
    const phone = p.phones_key.split(",")[0];
    if (!phone || bl.has(phone)) continue;
    let d;
    try { d = JSON.parse(p.data_json); } catch { continue; }
    if (!g.has(phone)) g.set(phone, { phone, vac: 0, rep: 0, regions: new Set(), names: new Map(), titles: new Map(), tg: new Set(), last: 0, sal: 0 });
    const x = g.get(phone);
    x.vac++;
    x.regions.add(p.region);
    x.last = Math.max(x.last, p.created_at);
    const emp = String(d.employer || "").trim().slice(0, 60);
    if (emp) x.names.set(emp, (x.names.get(emp) || 0) + 1);
    const t = String(d.title || d.profession || "").trim().slice(0, 40);
    if (t) x.titles.set(t, (x.titles.get(t) || 0) + 1);
    for (const u of d.usernames || []) if (/^@?\w{4,32}$/.test(u) && !/bot$/i.test(u)) x.tg.add(String(u).replace(/^@/, ""));
    const s = salaryUzs(d, usd);
    if (s) x.sal = Math.max(x.sal, s);
  }
  for (const p of dup) for (const ph of p.phones_key.split(",")) if (g.has(ph)) g.get(ph).rep++;
  // allaqachon bizga botdan e'lon bergan ish beruvchilar — «mijoz»
  const ours = new Set();
  for (const r of await db.all("SELECT text FROM emp_jobs WHERE created_at>=?", now() - 365 * 86400)) for (const ph of F.extractPhones(r.text)) ours.add(F.digitsOf(ph));
  const stmts = [];
  for (const x of g.values()) {
    // ball: har vakansiya — 3, har qayta e'lon (shoshilib izlayapti) — 1, ko'p viloyat, maosh yozgani, yaqinda faol
    const score = x.vac * 3 + x.rep + (x.regions.size - 1) * 2 + (x.sal ? 2 : 0) + (now() - x.last < 7 * 86400 ? 3 : 0);
    if (x.vac < 2 && x.rep < 2) continue;
    const name = [...x.names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    const titles = [...x.titles.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((e) => e[0]).join(", ");
    stmts.push([`INSERT INTO leads(phone, name, tg, regions, vac, rep, titles, sal, last_at, score, status, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(phone) DO UPDATE SET name=excluded.name, tg=excluded.tg, regions=excluded.regions, vac=excluded.vac, rep=excluded.rep, titles=excluded.titles,
      sal=excluded.sal, last_at=excluded.last_at, score=excluded.score, updated_at=excluded.updated_at,
      status=CASE WHEN excluded.status='mijoz' THEN 'mijoz' ELSE leads.status END`,
    x.phone, name, [...x.tg].slice(0, 2).join(","), [...x.regions].join(","), x.vac, x.rep, titles, x.sal || null, x.last, score,
    ours.has(x.phone) ? "mijoz" : "yangi", now()]);
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  return stmts.length;
}

export const fmtPhone = (p) => (/^\d{9}$/.test(p) ? `+998 ${p.slice(0, 2)} ${p.slice(2, 5)} ${p.slice(5, 7)} ${p.slice(7)}` : p);

/** Ish beruvchiga yuboriladigan tayyor taklif matni (admin nusxa olib yuboradi). */
export function offerText(db, lead, subs) {
  const bot = db.get("seeker_username");
  const name = lead.name ? `«${lead.name}» jamoasi` : "hurmatli ish beruvchi";
  return [`Assalomu alaykum, ${name}!`, "",
    `Siz ${lead.regions.split(",").map(rname).join(", ")} bo'yicha ${lead.titles ? `«${lead.titles.split(", ")[0]}»` : "xodim"} izlayotganingizni ko'rdik.`,
    `«Bizda ish» — ${subs ? `${fmtNum(subs)} obunachili ` : ""}ish e'lonlari kanallari. Vakansiyangizni bizda bepul joylashingiz mumkin:`,
    bot ? `👉 https://t.me/${bot}?start=e` : "", "",
    "E'loningiz kanallarda chiqadi va botimizdagi mos ish izlovchilarga to'g'ridan-to'g'ri yetkaziladi.",
    "Tezroq nomzod kerak bo'lsa — tepaga qadash va «Tasdiqlangan ish beruvchi» paketi ham bor.", "",
    "Hurmat bilan, «Bizda ish» jamoasi"].filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n");
}

const fmtNum = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

export function leadLine(l, i) {
  return `${i + 1}. <b>${esc(l.name || fmtPhone(l.phone))}</b> — ${l.vac} ta vakansiya${l.rep ? `, ${l.rep} marta qayta` : ""} · ${esc(l.regions.split(",").map(rname).join(", "))}`
    + (l.status !== "yangi" ? ` · ${LEAD_STATUSES[l.status]}` : "");
}

export function leadCard(l) {
  return [`🎯 <b>${esc(l.name || "Nomi noma'lum ish beruvchi")}</b>`, "",
    `📞 <code>${fmtPhone(l.phone)}</code>${l.tg ? " · " + l.tg.split(",").map((u) => "@" + esc(u)).join(", ") : ""}`,
    `📍 ${esc(l.regions.split(",").map(rname).join(", "))}`,
    `💼 ${esc(l.titles || "—")}`,
    `📊 30 kunda: ${l.vac} ta vakansiya${l.rep ? `, ${l.rep} marta qayta e'lon` : ""}${l.sal ? ` · maosh ${fmtSum(l.sal)} gacha` : ""}`,
    `🕒 Oxirgi e'lon: ${new Date((l.last_at + 5 * 3600) * 1000).toISOString().slice(0, 10)}`,
    `Holat: ${LEAD_STATUSES[l.status] || l.status}${l.note ? `\n📝 ${esc(l.note)}` : ""}`].join("\n");
}
