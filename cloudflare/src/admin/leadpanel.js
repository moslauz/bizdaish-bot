// Admin panel: potensial mijozlar (manbalarda ko'p e'lon beradigan ish beruvchilar).
import { now } from "../db.js";
import { LEAD_STATUSES, fmtPhone, leadCard, leadLine, offerText, rebuildLeads } from "../leads.js";
import { back, esc, kb, on, onInput } from "./core.js";

const PAGE = 10;
const FILTERS = { a: ["yangi", "boglanildi"], m: ["mijoz"], r: ["rad"] };

async function listView(ctx, f = "a", page = 0, note = "") {
  const { db } = ctx;
  const sts = FILTERS[f] || FILTERS.a;
  const where = `status IN (${sts.map(() => "?").join(",")})`;
  const total = (await db.one(`SELECT COUNT(*) AS c FROM leads WHERE ${where}`, ...sts)).c;
  const rows = await db.all(`SELECT * FROM leads WHERE ${where} ORDER BY score DESC LIMIT ? OFFSET ?`, ...sts, PAGE, page * PAGE);
  const cnt = await db.one("SELECT SUM(status='yangi') AS y, SUM(status='boglanildi') AS b, SUM(status='mijoz') AS m, SUM(status='rad') AS r FROM leads") || {};
  const lines = ["🎯 <b>Potensial mijozlar</b> — manba kanallarda oxirgi 30 kunda ko'p e'lon bergan ish beruvchilar", "",
    `🆕 ${cnt.y || 0} · 📞 ${cnt.b || 0} · 🤝 ${cnt.m || 0} · ❌ ${cnt.r || 0}`, ""];
  if (!rows.length) lines.push("Ro'yxat bo'sh. Har kuni o'zi yangilanadi; hozir yangilash uchun «🔄» ni bosing.");
  rows.forEach((l, i) => lines.push(leadLine(l, page * PAGE + i)));
  if (note) lines.push("", note);
  const btns = rows.map((l, i) => [[`${page * PAGE + i + 1}. ${(l.name || fmtPhone(l.phone)).slice(0, 30)}`, `lv:${l.phone}`]]);
  const nav = [];
  if (page > 0) nav.push(["⬅️", `ld:${f}:${page - 1}`]);
  if ((page + 1) * PAGE < total) nav.push(["➡️", `ld:${f}:${page + 1}`]);
  if (nav.length) btns.push(nav);
  btns.push([["Faol", "ld:a:0"], ["🤝 Mijozlar", "ld:m:0"], ["❌ Qiziqmadi", "ld:r:0"]], [["🔄 Hozir yangilash", "lr"]], back());
  return ctx.show(lines.join("\n"), kb(btns));
}
on("ld", (ctx) => listView(ctx));
on("ld:", (ctx, [f, p]) => listView(ctx, f, Number(p) || 0));
on("lr", async (ctx) => {
  const n = await rebuildLeads(ctx.db);
  return listView(ctx, "a", 0, `🔄 Yangilandi: ${n} ta ish beruvchi.`);
});

async function leadView(ctx, phone, note = "") {
  const l = await ctx.db.one("SELECT * FROM leads WHERE phone=?", phone);
  if (!l) return listView(ctx);
  const st = Object.entries(LEAD_STATUSES).filter(([k]) => k !== l.status).map(([k, v]) => [v, `ls:${phone}:${k}`]);
  const rows = [[["✉️ Taklif matni", `lo:${phone}`]]];
  if (l.tg) rows.push([[`✍️ @${l.tg.split(",")[0]} ga yozish`, `https://t.me/${l.tg.split(",")[0]}`]]);
  rows.push(st.slice(0, 2), st.slice(2), [["📝 Izoh", `ln:${phone}`]], [["⬅️ Ro'yxat", "ld"]]);
  return ctx.show(leadCard(l) + (note ? "\n\n" + note : ""), kb(rows));
}
on("lv:", (ctx, [phone]) => leadView(ctx, phone));
on("ls:", async (ctx, [phone, st]) => {
  if (!LEAD_STATUSES[st]) return ctx.answer();
  await ctx.db.run("UPDATE leads SET status=?, status_at=? WHERE phone=?", st, now(), phone);
  return leadView(ctx, phone, `✅ Holat: ${LEAD_STATUSES[st]}`);
});
on("lo:", async (ctx, [phone]) => {
  const l = await ctx.db.one("SELECT * FROM leads WHERE phone=?", phone);
  if (!l) return ctx.answer();
  const hist = ctx.db.get("own_subs") || {};
  const subs = Object.values(hist[Object.keys(hist).sort().at(-1)] || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const text = offerText(ctx.db, l, subs);
  const rows = [];
  if (l.tg) rows.push([[`✍️ @${l.tg.split(",")[0]} ga shu matn bilan yozish`, `https://t.me/${l.tg.split(",")[0]}?text=${encodeURIComponent(text)}`]]);
  rows.push([["📞 Bog'lanildi deb belgilash", `ls:${phone}:boglanildi`]], [["⬅️ Orqaga", `lv:${phone}`]]);
  return ctx.show(`✉️ <b>Taklif matni</b> (bosib nusxa oling, Telegram yoki SMS orqali yuboring):\n\n<code>${esc(text)}</code>`, kb(rows));
});
on("ln:", (ctx, [phone]) => ctx.ask("lead_note", "📝 Izohni yozing (masalan: «dushanba qayta qo'ng'iroq»):", { phone }));
onInput("lead_note", async (ctx, data, msg) => {
  await ctx.db.run("UPDATE leads SET note=? WHERE phone=?", String(msg?.text || "").slice(0, 300), data.phone);
  await ctx.clearState();
  return ctx.reply("✅ Saqlandi", kb([[["🎯 Mijozga qaytish", `lv:${data.phone}`]]]));
});
