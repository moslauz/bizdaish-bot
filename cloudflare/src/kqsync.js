// Kanal qidiruv botidan manbalarni avtomatik olish (har soatda).
// Umumiy qoida: bot HECH QACHON manbani o'zi o'chirmaydi — faqat qo'shadi va ogohlantiradi; o'chirishni admin hal qiladi.
// - har viloyatda faol manbalar `kq_per_region` tagacha to'ldiriladi (faolligi tushgan avtomatik manbalar hisobga kirmaydi);
// - "Kelishildi" kanallar chegarasiz, albatta qo'shiladi;
// - "Rad etdi" va 7 kundan beri post chiqarmayotgan manbalar haqida adminga «❌» tugmasi bilan xabar beriladi.
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { SOURCE_GROUPS, rname } from "./regions.js";
import { kb } from "./tg.js";

const VALID = new Set(SOURCE_GROUPS.map((r) => r.slug));
const SILENT_DAYS = 7;

/** Bir xil ogohlantirish `cooldown` soniyada bir martadan ko'p yuborilmasin. */
async function oncePer(db, key, cooldown) {
  const row = await db.one("SELECT ts FROM notify_log WHERE key=?", key);
  if (row && now() - row.ts < cooldown) return false;
  await db.run("INSERT INTO notify_log(key, ts) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET ts=excluded.ts", key, now());
  return true;
}

/** O'z kanallarimiz va oxirgi obunachilar soni — kanal qidiruv botida «O'sish» varag'i va sinov buyurtmalar uchun. */
async function ownChannels(db) {
  const hist = db.get("own_subs") || {};
  const last = hist[Object.keys(hist).sort().pop()] || {};
  const general = db.get("general_channel_id");
  return (await db.all("SELECT c.chat_id, c.username, c.title, (SELECT r.region FROM routes r WHERE r.channel_id=c.chat_id LIMIT 1) AS region FROM channels c WHERE c.active=1"))
    .map((c) => ({ username: c.username || null, title: c.title || "", subs: last[c.chat_id] ?? null, region: c.chat_id === general ? "butun" : c.region || null }));
}

export async function kqSync({ db, bot, admins, kq }) {
  if (!kq || db.get("kq_auto") === false) return { skipped: true };
  const key = db.get("kq_key");
  if (!key) return { skipped: "kalit yo'q" };
  const all = await db.all("SELECT * FROM sources");
  const res = await kq.fetch("https://kanalqidiruv/api/sources", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Key": key },
    body: JSON.stringify({ sources: all.map((s) => s.username), own: await ownChannels(db) }),
  });
  if (!res.ok) throw new Error(`kanal qidiruv: HTTP ${res.status}`);
  const data = await res.json();
  const ok = (c) => c && /^\w{4,32}$/.test(c.username);
  const channels = (data.channels || []).filter((c) => ok(c) && VALID.has(c.region));
  const agreed = (data.agreed || []).filter(ok).map((c) => ({ ...c, region: VALID.has(c.region) ? c.region : "butun", agreed: true }));
  const rad = new Set((data.rad || []).map((u) => String(u).toLowerCase()));
  const eligible = new Set(channels.map((c) => c.username.toLowerCase()));
  const byName = new Map(all.map((s) => [s.username.toLowerCase(), s]));
  const skip = new Set((await db.all("SELECT username FROM source_skip")).map((r) => r.username.toLowerCase()));

  // qo'shish: kelishilganlar — albatta; qolganlari — viloyatda faol manbalar `per` tagacha
  const per = Number(db.get("kq_per_region")) || 5;
  const count = {};
  for (const s of all) {
    const counts = s.active && (!s.auto || eligible.has(s.username.toLowerCase()));
    if (counts) count[s.region] = (count[s.region] || 0) + 1;
  }
  const added = [];
  const add = async (c) => {
    const r = await db.run("INSERT INTO sources(username, title, region, last_id, next_poll_at, added_at, auto) VALUES(?,?,?,?,?,?,1)",
      c.username, c.title || null, c.region, null, now() + 60, now());
    count[c.region] = (count[c.region] || 0) + 1;
    added.push({ ...c, id: r.lastId });
    byName.set(c.username.toLowerCase(), true);
  };
  for (const c of agreed) {
    const u = c.username.toLowerCase();
    if (byName.has(u)) continue;
    if (skip.has(u)) await db.run("DELETE FROM source_skip WHERE username=?", u); // kelishuv admin rad etganidan keyin tuzilgan
    await add(c);
  }
  for (const c of channels) {
    const u = c.username.toLowerCase();
    if (byName.has(u) || skip.has(u) || rad.has(u) || (count[c.region] || 0) >= per) continue;
    await add(c);
  }

  // ogohlantirishlar (o'chirilmaydi)
  const warn = [];
  for (const s of all) {
    const u = s.username.toLowerCase();
    if (rad.has(u) && await oncePer(db, `kqrad:${s.id}`, 30 * 86400)) warn.push([s, "kanal admini hamkorlikni rad etgan (jadvalda «Rad etdi»)"]);
    const lastSeen = s.last_post_at || s.added_at || 0;
    if (s.active && now() - lastSeen > SILENT_DAYS * 86400 && await oncePer(db, `silent:${s.id}`, SILENT_DAYS * 86400)) {
      warn.push([s, `${SILENT_DAYS} kundan beri yangi post yo'q`]);
    }
  }
  await db.set("kq_last", { at: now(), added: added.length, warned: warn.length, eligible: channels.length, agreed: agreed.length });
  await report(bot, admins(), added, warn);
  return { added: added.length, warned: warn.length };
}

async function report(bot, ids, added, warn) {
  if (!added.length && !warn.length) return;
  const msgs = [];
  for (let i = 0; i < added.length; i += 20) {
    const part = added.slice(i, i + 20);
    const head = i === 0 ? [`🤖 <b>Kanal qidiruvdan yangi manbalar: ${added.length} ta</b>`, ""] : [];
    const lines = part.map((c) => `• ${c.agreed ? "🤝 " : ""}${esc(c.title || c.username)} (@${c.username}) — ${rname(c.region)}${c.ppd ? `, kuniga ~${Math.round(c.ppd)} post` : ""}`);
    const tail = i + 20 >= added.length ? ["", "🤝 — kelishilgan kanal.", "Keraksizini «❌» bilan olib tashlang — u qayta qo'shilmaydi."] : [];
    const buttons = [];
    for (let j = 0; j < part.length; j += 2) buttons.push(part.slice(j, j + 2).map((c) => [`❌ @${c.username}`, `kqx:${c.id}`]));
    msgs.push([[...head, ...lines, ...tail].join("\n"), kb(buttons)]);
  }
  for (let i = 0; i < warn.length; i += 20) {
    const part = warn.slice(i, i + 20);
    const lines = part.map(([s, why]) => `• @${s.username} (${rname(s.region)}) — ${why}`);
    const buttons = [];
    for (let j = 0; j < part.length; j += 2) buttons.push(part.slice(j, j + 2).map(([s]) => [`❌ @${s.username}`, `kqx:${s.id}`]));
    msgs.push([["⚠️ <b>Manbalar bo'yicha ogohlantirish</b>", "", ...lines, "", "Bot hech bir manbani o'zi o'chirmaydi. Olib tashlash kerak bo'lsa — «❌»."].join("\n"), kb(buttons)]);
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
