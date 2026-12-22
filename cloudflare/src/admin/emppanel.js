// Admin panel: ish beruvchilar — e'lonlarni tekshirish, to'lovlar, narxlar va to'lov rekviziti.
import { now } from "../db.js";
import { approveJob, BRAND, confirmOrder, orderName, price, rejectJob, SERVICES } from "../employer.js";
import { localDayStart, localNow } from "../publisher.js";
import { rname } from "../regions.js";
import { fmtSum } from "../seekers.js";
import { back, esc, kb, on, onInput, UserError } from "./core.js";

async function empView(ctx, note = "") {
  const { db } = ctx;
  const t = localNow();
  const month = localDayStart() - (t.d - 1) * 86400;
  const st = await db.one(`SELECT (SELECT COUNT(*) FROM employers) AS emp, (SELECT COUNT(*) FROM employers WHERE verified=1 AND brand_until>?) AS brand,
    (SELECT COUNT(*) FROM emp_jobs WHERE created_at>=?) AS jobs, (SELECT COUNT(*) FROM emp_jobs WHERE status='review') AS review,
    (SELECT COUNT(*) FROM orders WHERE status='check') AS chk,
    (SELECT COALESCE(SUM(price),0) FROM orders WHERE status IN ('paid','running','pinned','aired','done') AND paid_at>=?) AS income`, now(), month, month);
  const bot = db.get("seeker_username");
  const pay = String(db.get("emp_pay_info") || "").trim();
  const lines = ["🏢 <b>Ish beruvchilar</b>", "",
    `Bo'lim: ${db.get("employer_enabled") === false ? "❌ yopiq" : "✅ ochiq"} · Pullik xizmatlar: ${db.get("emp_paid") === false ? "❌ o'chiq" : pay ? "✅" : "⚠️ rekvizit kiritilmagan"}`,
    `Ish beruvchilar: ${st.emp} · ⭐ brend paket: ${st.brand}`,
    `Bu oy e'lonlar: ${st.jobs} · ⏳ tekshiruv kutyapti: <b>${st.review}</b>`,
    `💳 Tekshirilmagan to'lovlar: <b>${st.chk}</b> · bu oy tushum: <b>${fmtSum(st.income)}</b>`];
  if (bot) lines.push("", "Kanaldagi «E'lon berish» tugmasiga shu havolani qo'ying (🔘 Tugmalar bo'limida):", `<code>https://t.me/${esc(bot)}?start=e</code>`);
  if (note) lines.push("", note);
  return ctx.show(lines.join("\n"), kb([
    [[`⏳ Tekshiruv (${st.review})`, "epr"], [`💳 To'lovlar (${st.chk})`, "epp"]],
    [["💵 Narxlar", "epx"], ["💳 To'lov rekviziti", "epi"]],
    [["📣 Reklama qabul qilish: " + (db.get("ad_selfserve") === false ? "❌" : Number(db.get("ad_price_per_1000")) > 0 ? "✅" : "⚠️ narx yo'q"), "ept:ad_selfserve"]],
    [["Bo'lim: " + (db.get("employer_enabled") === false ? "❌" : "✅"), "ept:employer_enabled"], ["Pullik: " + (db.get("emp_paid") === false ? "❌" : "✅"), "ept:emp_paid"]],
    back("sk"),
  ]));
}
on("ep", (ctx) => empView(ctx));
on("ept:", async (ctx, [key]) => {
  if (!["employer_enabled", "emp_paid", "ad_selfserve", "emp_post_paid"].includes(key)) return ctx.answer();
  await ctx.db.set(key, ctx.db.get(key) === false);
  return empView(ctx);
});

// ---- tekshiruv: bittadan ko'rsatiladi
on("epr", async (ctx) => {
  const j = await ctx.db.one("SELECT * FROM emp_jobs WHERE status='review' ORDER BY id LIMIT 1");
  if (!j) return empView(ctx, "✅ Tekshiruv kutayotgan e'lon yo'q.");
  return ctx.show([`🏢 <b>E'lon #${j.id}</b> · ${esc(rname(j.region))}`, `Yuboruvchi: <a href="tg://user?id=${j.user_id}">${j.user_id}</a>`, "", esc(j.text.slice(0, 3200))].join("\n"),
    kb([[["✅ Joylash", `emj:ok:${j.id}`], ["❌ Rad etish", `emj:no:${j.id}`]], back("ep")]));
});

on("emj:", async (ctx, [act, id, code]) => {
  const jobId = Number(id);
  if (act === "ok") {
    const ok = await approveJob(ctx.app, jobId);
    await ctx.answer(ok ? "✅ Tekshiruv zanjiriga yuborildi (AI, halollik)" : "Allaqachon ko'rib chiqilgan", true);
    return markDone(ctx, ok ? "✅ Joylashga yuborildi" : "— ko'rib chiqilgan");
  }
  if (act === "no") {
    return ctx.show(`❌ E'lon #${jobId}: rad etish sababi?`, kb([[["🕌 Halol emas", `emj:nr:${jobId}:h`], ["📞 Aloqa yo'q", `emj:nr:${jobId}:c`]],
      [["📄 Vakansiya emas", `emj:nr:${jobId}:v`], ["🔁 Takror", `emj:nr:${jobId}:d`]], [["Boshqa", `emj:nr:${jobId}:o`]]]));
  }
  if (act === "nr") {
    const ok = await rejectJob(ctx.app, jobId, code);
    await ctx.answer(ok ? "Rad etildi, ish beruvchiga xabar berildi" : "Allaqachon ko'rib chiqilgan", true);
    return markDone(ctx, ok ? "❌ Rad etildi" : "— ko'rib chiqilgan");
  }
  return ctx.answer();
});

async function markDone(ctx, label) {
  try {
    await ctx.bot.call("editMessageReplyMarkup", { chat_id: ctx.chatId, message_id: ctx.msg.message_id, reply_markup: kb([[[label, "ep"]]]) });
  } catch { /* */ }
}

// ---- to'lovlar
on("epp", async (ctx) => {
  const rows = await ctx.db.all("SELECT o.*, e.company FROM orders o LEFT JOIN employers e ON e.user_id=o.user_id WHERE o.status='check' ORDER BY o.id LIMIT 10");
  if (!rows.length) return empView(ctx, "✅ Tekshirilmagan to'lov yo'q.");
  const lines = ["💳 <b>Tekshirilmagan to'lovlar</b>", "<i>Chek rasmi ish izlovchilar botiga keladi. Pulingiz kelganini tekshirib, tasdiqlang.</i>", ""];
  const btns = [];
  for (const o of rows) {
    lines.push(`#${o.id} · ${o.kind === "brand" ? "⭐ Brend paket" : o.kind === "ad" ? "📣 Reklama" : SERVICES[o.kind]?.short || o.kind} · <b>${fmtSum(o.price)}</b>${o.company ? " · " + esc(o.company) : ""}`);
    btns.push([[`✅ #${o.id} keldi`, `epo:ok:${o.id}`], [`❌ #${o.id} kelmadi`, `epo:no:${o.id}`]]);
  }
  return ctx.show(lines.join("\n"), kb([...btns, back("ep")]));
});
on("epo:", async (ctx, [act, id]) => {
  const res = await confirmOrder(ctx.app, Number(id), act === "ok");
  await ctx.answer(res, true);
  return empView(ctx, res);
});

// ---- narxlar va rekvizit
on("epx", async (ctx) => {
  const { db } = ctx;
  const b = db.get("emp_brand") || {};
  const lines = ["💵 <b>Narxlar</b>", ""];
  lines.push(`📝 Vakansiya joylash: <b>${fmtSum(price(db, "post"))}</b>${db.get("emp_post_paid") === false ? " <i>(hozir bepul)</i>" : ""}`);
  for (const [k, s] of Object.entries(SERVICES)) lines.push(`${s.name}: <b>${fmtSum(price(db, k))}</b>`);
  lines.push(`⭐ Brend paket (30 kun): <b>${fmtSum(price(db, "brand"))}</b> — ${Number(b.jobs) || BRAND.jobs} ta e'lon, ${Number(b.pins) || BRAND.pins} ta pin`);
  lines.push("", "<i>Pul faqat xizmat uchun olinadi; ishga oluvchi yoki ish izlovchidan «ishga joylash» uchun pul olinmaydi.</i>");
  const rows = [[["📝 Vakansiya joylash narxi", "epxs:post"], ["E'lon pullik: " + (db.get("emp_post_paid") === false ? "❌" : "✅"), "ept:emp_post_paid"]],
    ...Object.entries(SERVICES).map(([k, s]) => [[s.short, `epxs:${k}`]])];
  rows.push([["⭐ Brend paket narxi", "epxs:brand"], ["⭐ Paket tarkibi", "epxb"]], back("ep"));
  return ctx.show(lines.join("\n"), kb(rows));
});
on("epxs:", (ctx, [kind]) => ctx.ask("ep_price", `💵 Yangi narxni so'mda yozing (masalan <code>30000</code>).\nHozir: <b>${fmtSum(price(ctx.db, kind))}</b>`, { kind }));
onInput("ep_price", async (ctx, data, msg) => {
  const v = Number(String(msg?.text || "").replace(/\D/g, ""));
  if (!v || v < 1000 || v > 100_000_000) throw new UserError("1 000 dan 100 000 000 gacha son yozing");
  const p = { ...(ctx.db.get("emp_prices") || {}), [data.kind]: v };
  await ctx.db.set("emp_prices", p);
  await ctx.clearState();
  return ctx.reply(`✅ Saqlandi: ${fmtSum(v)}`, kb([[["💵 Narxlar", "epx"]]]));
});
on("epxb", (ctx) => ctx.ask("ep_brand", "⭐ Paket tarkibini yozing: <code>e'lonlar soni, pinlar soni</code> (masalan <code>15, 3</code>)."));
onInput("ep_brand", async (ctx, data, msg) => {
  const m = /^\s*(\d{1,3})\s*[, ]\s*(\d{1,2})\s*$/.exec(msg?.text || "");
  if (!m) throw new UserError("Masalan: 15, 3");
  await ctx.db.set("emp_brand", { jobs: Number(m[1]), pins: Number(m[2]) });
  await ctx.clearState();
  return ctx.reply("✅ Saqlandi", kb([[["💵 Narxlar", "epx"]]]));
});
on("epi", (ctx) => {
  const cur = String(ctx.db.get("emp_pay_info") || "").trim();
  return ctx.ask("ep_payinfo", ["💳 <b>To'lov rekviziti</b> — ish beruvchilarga ko'rsatiladi.", "",
    "Masalan: <code>Karta: 8600 1234 5678 9012 (Ism Familiya)\nClick/Payme: +998 90 123 45 67</code>", "",
    cur ? `Hozirgi:\n${esc(cur)}` : "Hozircha kiritilmagan — pullik xizmatlar ish beruvchilarga ko'rinmaydi.",
    "", "O'chirish uchun <code>-</code> yuboring."].join("\n"));
});
onInput("ep_payinfo", async (ctx, data, msg) => {
  const t = String(msg?.text || "").trim();
  if (!t) throw new UserError("Matn yuboring");
  await ctx.db.set("emp_pay_info", t === "-" ? "" : t.slice(0, 500));
  await ctx.clearState();
  return ctx.reply(t === "-" ? "✅ Rekvizit o'chirildi — pullik xizmatlar yashirildi." : "✅ Saqlandi. Endi ish beruvchilar pullik xizmatlarni ko'radi.", kb([[["🏢 Ish beruvchilar", "ep"]]]));
});

