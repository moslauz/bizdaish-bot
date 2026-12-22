// Inline qidiruv: istalgan chatda «@bot sotuvchi» — vakansiyalar chiqadi va bir bosishda yuboriladi.
// «v123» — bitta vakansiyani ulashish (kartochkadagi «📤 Ulashish» tugmasi shuni ishlatadi).
import { esc } from "./formatter.js";
import { rname } from "./regions.js";
import { ACCEPTED, NOT_HIDDEN, buildList, getSeeker, parseQuery, seekerRegions } from "./seekers.js";

function article(bot, p) {
  const d = JSON.parse(p.data_json);
  const title = String(d.title || d.profession || "Vakansiya").slice(0, 80);
  const where = String(d.location || rname(p.region)).slice(0, 60);
  const lines = [`💼 <b>${esc(title)}</b>`];
  if (d.salary_text) lines.push(`💰 ${esc(String(d.salary_text).slice(0, 80))}`);
  lines.push(`📍 ${esc(where)}`);
  if (d.employer) lines.push(`🏢 ${esc(String(d.employer).slice(0, 80))}`);
  if (d.schedule) lines.push(`🕘 ${esc(String(d.schedule).slice(0, 80))}`);
  lines.push("", "👇 To'liq ma'lumot va aloqa — botda");
  return {
    type: "article", id: String(p.id), title,
    description: [d.salary_text, where].filter(Boolean).join(" · ").slice(0, 120),
    input_message_content: { message_text: lines.join("\n"), parse_mode: "HTML", link_preview_options: { is_disabled: true } },
    reply_markup: { inline_keyboard: [[{ text: "📋 Batafsil va aloqa", url: `https://t.me/${bot}?start=v${p.id}` }]] },
  };
}

export async function onInline(app, sb, iq) {
  const { db } = app;
  const bot = db.get("seeker_username");
  const q = String(iq.query || "").trim().slice(0, 64);
  let rows = [];
  const one = /^v(\d+)$/.exec(q);
  if (one) {
    const p = await db.one(`SELECT p.* FROM posts p WHERE p.id=? AND p.status IN ${ACCEPTED} AND p.data_json IS NOT NULL AND ${NOT_HIDDEN}`, Number(one[1]));
    if (p) rows = [p];
  } else {
    const s = await getSeeker(db, iq.from?.id);
    const pq = parseQuery(q);
    const regs = pq.regions.length ? pq.regions : (s ? seekerRegions(s).filter((r) => r !== "butun") : []);
    const ids = await buildList(db, { regions: regs, words: pq.words }, 20, 150);
    if (ids.length) rows = await db.all(`SELECT * FROM posts WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids.map((x) => x[0]));
    const order = new Map(ids.map((x, i) => [x[0], i]));
    rows.sort((a, b) => order.get(a.id) - order.get(b.id));
  }
  const results = rows.filter((p) => p.data_json).map((p) => article(bot, p));
  await sb.call("answerInlineQuery", {
    inline_query_id: iq.id, results, cache_time: one ? 600 : 300, is_personal: !one,
    button: { text: results.length ? "🔔 Mos ish haqida xabar olish" : "🔎 Botda qidirish", start_parameter: "i" },
  });
  return results.length;
}
