// Kanal qidiruv botidan manbalarni avtomatik olish (har soatda).
// Har viloyatda eng faol kanallar manba qilinadi (jami `kq_per_region` tagacha),
// "rad etdi" belgilangani darhol, faolligini yo'qotgani 24 soatdan keyin olib tashlanadi.
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { SOURCE_GROUPS, rname } from "./regions.js";
import { kb } from "./tg.js";

const VALID = new Set(SOURCE_GROUPS.map((r) => r.slug));
const MISS_LIMIT = 24; // shuncha soat ketma-ket yaroqsiz bo'lsa olib tashlanadi

export async function kqSync({ db, bot, admins, kq }) {
  if (!kq || db.get("kq_auto") === false) return { skipped: true };
  const key = db.get("kq_key");
  if (!key) return { skipped: "kalit yo'q" };
  const all = await db.all("SELECT * FROM sources");
  const res = await kq.fetch("https://kanalqidiruv/api/sources", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Key": key },
    body: JSON.stringify({ sources: all.map((s) => s.username) }),
  });
  if (!res.ok) throw new Error(`kanal qidiruv: HTTP ${res.status}`);
  const data = await res.json();
  const channels = (data.channels || []).filter((c) => c && /^\w{4,32}$/.test(c.username) && VALID.has(c.region));
  const rad = new Set((data.rad || []).map((u) => String(u).toLowerCase()));
  const eligible = new Set(channels.map((c) => c.username.toLowerCase()));
  const byName = new Map(all.map((s) => [s.username.toLowerCase(), s]));
  const skip = new Set((await db.all("SELECT username FROM source_skip")).map((r) => r.username.toLowerCase()));

  // olib tashlash (faqat avtomatik qo'shilganlar)
  const removed = [];
  const stmts = [];
  for (const s of all.filter((x) => x.auto)) {
    const u = s.username.toLowerCase();
    if (rad.has(u)) { removed.push([s, "kanal egasi rad etdi"]); stmts.push(["DELETE FROM sources WHERE id=?", s.id]); continue; }
    if (eligible.has(u)) { if (s.kq_miss) stmts.push(["UPDATE sources SET kq_miss=0 WHERE id=?", s.id]); continue; }
    if (!channels.length) continue; // ro'yxat bo'sh keldi — hech narsani o'chirmaymiz
    if ((s.kq_miss || 0) + 1 >= MISS_LIMIT) { removed.push([s, "faolligi tushib ketdi"]); stmts.push(["DELETE FROM sources WHERE id=?", s.id]); }
    else stmts.push(["UPDATE sources SET kq_miss=kq_miss+1 WHERE id=?", s.id]);
  }
  await db.batch(stmts);
  const gone = new Set(removed.map(([s]) => s.id));

  // qo'shish: har viloyatda faol manbalar soni `per` tagacha
  const per = Number(db.get("kq_per_region")) || 5;
  const count = {};
  for (const s of all) if (s.active && !gone.has(s.id)) count[s.region] = (count[s.region] || 0) + 1;
  const added = [];
  for (const c of channels) {
    const u = c.username.toLowerCase();
    if (byName.has(u) || skip.has(u) || rad.has(u) || (count[c.region] || 0) >= per) continue;
    const r = await db.run("INSERT INTO sources(username, title, region, last_id, next_poll_at, added_at, auto) VALUES(?,?,?,?,?,?,1)",
      c.username, c.title || null, c.region, null, now() + 60, now());
    count[c.region] = (count[c.region] || 0) + 1;
    added.push({ ...c, id: r.lastId });
    byName.set(u, true);
  }
  await db.set("kq_last", { at: now(), added: added.length, removed: removed.length, eligible: channels.length });
  await report(bot, admins(), added, removed);
  return { added: added.length, removed: removed.length };
}

async function report(bot, ids, added, removed) {
  if (!added.length && !removed.length) return;
  const msgs = [];
  for (let i = 0; i < added.length; i += 20) {
    const part = added.slice(i, i + 20);
    const head = i === 0 ? [`🤖 <b>Kanal qidiruvdan yangi manbalar: ${added.length} ta</b>`, ""] : [];
    const lines = part.map((c) => `• ${esc(c.title || c.username)} (@${c.username}) — ${rname(c.region)}, kuniga ~${Math.round(c.ppd || 0)} post`);
    const tail = i + 20 >= added.length ? ["", "Keraksizini «❌» bilan olib tashlang — u qayta qo'shilmaydi."] : [];
    const buttons = [];
    for (let j = 0; j < part.length; j += 2) buttons.push(part.slice(j, j + 2).map((c) => [`❌ @${c.username}`, `kqx:${c.id}`]));
    msgs.push([[...head, ...lines, ...tail].join("\n"), kb(buttons)]);
  }
  if (removed.length) {
    msgs.push([["➖ <b>Avtomatik manbalardan olib tashlandi:</b>", ...removed.map(([s, why]) => `• @${s.username} (${rname(s.region)}) — ${why}`)].join("\n"), undefined]);
  }
  for (const id of ids) {
    for (const [text, markup] of msgs) {
      try { await bot.send(id, text, markup ? { reply_markup: markup } : {}); } catch (e) { console.warn("kq xabari yuborilmadi", e.message); }
    }
  }
}

/** Admin «❌» bosdi: manba o'chiriladi va qayta qo'shilmaydi. */
export async function kqExclude(db, sid) {
  const s = await db.one("SELECT * FROM sources WHERE id=?", Number(sid));
  if (!s) return null;
  await db.run("DELETE FROM sources WHERE id=?", s.id);
  await db.run("INSERT OR IGNORE INTO source_skip(username, added_at) VALUES(?, ?)", s.username.toLowerCase(), now());
  return s;
}
