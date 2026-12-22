// Admin panel: bosh menyu, viloyatlar (manbalar), yo'naltirish, kanallar, holat.
import { now } from "../db.js";
import { REGIONS, rname } from "../regions.js";
import { TmeError, fetchChannel, parseRef } from "../tme.js";
import { back, confirm, esc, kb, mainMenu, on, onCommand, onInput, parseIntIn, regionsGrid, toHtml } from "./core.js";
import { setupSummary } from "./setup.js";
import { kqExclude } from "../kqsync.js";
import { localNow } from "../publisher.js";
import { budgetOf, fmtK, usageLevel, utcDay, writeBudgetOf } from "../usage.js";

const PAGE = 10;

// ======================================================================= bosh menyu
async function home(ctx) {
  await ctx.clearState();
  await ctx.show("🏠 <b>Bizda ish — admin panel</b>" + (await setupSummary(ctx)), mainMenu());
}
onCommand("start", home);
onCommand("menu", home);
on("m", home);

async function status(ctx) {
  const { db, app } = ctx;
  const queue = await db.one("SELECT COUNT(*) AS c FROM queue");
  const ch = await db.one("SELECT COUNT(*) AS c, SUM(bot_ok) AS ok FROM channels WHERE active=1");
  const src = await db.one("SELECT COUNT(*) AS c, SUM(error IS NOT NULL) AS e, SUM(active=0) AS p FROM sources");
  const today = await db.one("SELECT SUM(kind='received') AS r, SUM(kind='published') AS p FROM events WHERE ts>=?", now() - 86400);
  const waiting = await db.one("SELECT COUNT(*) AS c FROM posts WHERE status='new'");
  await app.ai.load();
  const pause = app.publisher.pauseReason();
  const aiOn = db.get("ai_enabled");
  let aiState = aiOn ? (app.ai.available ? "✅ " + esc(app.ai.label) : "❌ AI qo'shilmagan") : "⏸ o'chirilgan";
  const streak = db.get("ai_fail_streak") || 0;
  if (streak) aiState += ` (ketma-ket xatolar: ${streak})`;
  const aiw = await db.one("SELECT COUNT(*) AS n, SUM(last_ok_at>=?) AS ok FROM ai_providers WHERE active=1", now() - 6 * 3600);
  if (aiOn && aiw?.n) aiState += ` · 6 soatda ishlagan: ${aiw.ok || 0}/${aiw.n}`;
  const sched = db.get("sched_status");
  const lastRun = sched ? Math.max(0, now() - sched.at) : null;
  // baza o'qishlari (bugun, UTC kun)
  const b = budgetOf(db);
  const urow = await db.one("SELECT reads, writes FROM usage WHERE day=?", utcDay());
  const me = urow?.reads || 0, mw = urow?.writes || 0;
  let kq = null;
  if (app.env.KQ && db.get("kq_key")) {
    try {
      const r = await app.env.KQ.fetch("https://kanalqidiruv/api/usage", { headers: { "X-Key": db.get("kq_key") } });
      if (r.ok) kq = await r.json();
    } catch { /* javob bermadi */ }
  }
  const wb = writeBudgetOf(db);
  const lvl = Math.max(usageLevel(me, b), usageLevel(mw, wb));
  const seek = db.get("seeker_token")
    ? await db.one("SELECT (SELECT COUNT(*) FROM seekers WHERE joined_at>=?) AS nw, (SELECT COUNT(*) FROM seek_apply WHERE at>=?) AS ap", now() - 86400, now() - 86400)
    : null;

  // muammolar va nima qilish kerakligi
  const red = [], yellow = [];
  if (lastRun == null || lastRun > 600) red.push(["Taymer ishlamayapti", "Bir necha daqiqa kuting; davom etsa — menga yozing."]);
  if (ch.c && !ch.ok) red.push(["Birorta kanalga post chiqmayapti", "Botni kanallarga qayta admin qiling (📢 Mening kanallarim)."]);
  else if (ch.c && ch.ok < ch.c) yellow.push([`${ch.c - ch.ok} ta kanalga post chiqmayapti`, "O'sha kanallarda bot adminligini tekshiring."]);
  if (aiOn && !app.ai.available) red.push(["AI ishlamayapti — postlar kutib turibdi", "🤖 AI xizmatlari → yangi bepul AI qo'shing."]);
  else if (aiOn && aiw?.n && (aiw.ok || 0) < 2) yellow.push([`AI zaxirasi kam: ${aiw.ok || 0} ta ishlayapti`, "🤖 AI xizmatlari → 📚 Bepul AI'lar dan yana bittasini qo'shing."]);
  else if (streak >= 5) yellow.push(["AI tez-tez xato beryapti", "🤖 AI xizmatlarida zaxira AI qo'shing."]);
  const lp = Math.round(Math.max(me / b, mw / wb) * 100);
  if (lvl >= 2) red.push([`Baza limiti ${lp}% — tejamkor rejim`, "Hech narsa qilish shart emas: 05:00 da o'zi tiklanadi."]);
  else if (lvl === 1) yellow.push([`Baza limiti ${lp}%`, "Kuzatyapman, hozircha harakat shart emas."]);
  if (src.c && (src.e || 0) > src.c * 0.2) yellow.push([`${src.e} ta manba o'qilmayapti`, "📍 Viloyatlar bo'limida xato manbalarni ko'ring (bot ularni o'chirmaydi)."]);
  if (waiting.c > 100) yellow.push([`AI tekshiruvini ${waiting.c} ta post kutyapti`, "AI limiti tugagan bo'lishi mumkin — zaxira AI qo'shing."]);
  if (queue.c > 300) yellow.push([`Navbatda ${queue.c} ta post`, "Kanal oraliqlarini qisqartirish mumkin (⚙️ Sozlamalar)."]);
  if (pause && pause !== "Tungi tanaffus" && pause !== "Juma tanaffusi") yellow.push([pause, "⚙️ Sozlamalardan qayta yoqing."]);
  if (sched?.errors?.length) yellow.push(["Taymerda xatolar bor", "Pastdagi ro'yxatga qarang."]);
  const head = red.length ? "🔴 <b>E'tibor kerak</b>" : yellow.length ? "🟡 <b>Ishlayapti, kichik muammolar bor</b>" : "🟢 <b>Hammasi joyida</b>";
  const text = [`🩺 <b>Tizim holati</b> — ${localNow().hm}`, "", head];
  for (const [t, fix] of [...red, ...yellow]) text.push(`• ${red.some((x) => x[0] === t) ? "🔴" : "🟡"} ${esc(t)}\n   <i>${esc(fix)}</i>`);
  text.push("",
    `🤖 AI: ${aiState}`,
    `📤 Joylash: ${pause ? "⏸ " + pause : "▶️ ishlayapti"}${db.get("smart_hours") !== false && db.get("hour_weights") ? " · ⏰ faol soatlarga moslashgan" : ""}`,
    `📢 Kanallar: ${ch.ok || 0}/${ch.c} ishlayapti`,
    `📡 Manbalar: ${src.c} ta (${src.e || 0} ta xato, ${src.p || 0} ta to'xtatilgan)`,
    `📋 Navbat: ${queue.c} ta · AI kutayotgan: ${waiting.c} ta`,
    `📈 24 soatda: 📥 ${today.r || 0} keldi, ✅ ${today.p || 0} joylandi`,
    `⏱ Taymer: ${lastRun == null ? "—" : lastRun < 600 ? "✅ ishlayapti" : `⚠️ ${Math.round(lastRun / 60)} daqiqadan beri jim`}`,
    `🗄 Baza (bugun): Bizda ish o'qish ${fmtK(me)} / ${fmtK(b)}, yozish ${fmtK(mw)} / ${fmtK(wb)}${kq?.reads != null ? ` · Kanal qidiruv ${fmtK(kq.reads)} / ${fmtK(kq.budget)}` : ""}`);
  if (seek) text.push(`👤 Izlovchilar boti (24 soat): +${seek.nw || 0} foydalanuvchi · 📨 ${seek.ap || 0} murojaat`);
  if (sched?.errors?.length) text.push("", "Oxirgi xatolar:", ...sched.errors.map((e) => "• " + esc(e)));
  await ctx.show(text.join("\n"), kb([[["🔄 Yangilash", "status"]], back()]));
}
onCommand("holat", status);
onCommand("status", status);
on("status", status);

// ======================================================================= viloyatlar (manbalar)
on("rg", async (ctx) => {
  const rows = await ctx.db.all("SELECT region, COUNT(*) AS c FROM sources GROUP BY region");
  const counts = Object.fromEntries(rows.map((r) => [r.region, String(r.c)]));
  await ctx.show("📍 <b>Viloyatlar</b>\n\nViloyatni tanlang va hamkor kanallarni qo'shing.", kb([...regionsGrid("rg", counts), back()]));
});

const srcStatus = (s) => (s.error ? "❌" : !s.active ? "⏸" : s.last_id == null ? "⏳" : "✅");

async function regionView(ctx, [slug, page = "0"]) {
  page = Number(page);
  const total = (await ctx.db.one("SELECT COUNT(*) AS c FROM sources WHERE region=?", slug)).c;
  const rows = await ctx.db.all(
    "SELECT s.*, (SELECT COUNT(*) FROM events e WHERE e.kind='received' AND e.source_id=s.id AND e.ts>=?) AS today "
    + "FROM sources s WHERE region=? ORDER BY id LIMIT ? OFFSET ?", now() - 86400, slug, PAGE, page * PAGE);
  const lines = [`📍 <b>${rname(slug)}</b> — ${total} ta manba`, ""];
  const buttons = [];
  rows.forEach((s, i) => {
    const n = page * PAGE + i + 1;
    const name = s.title || "@" + s.username;
    lines.push(`${n}. ${srcStatus(s)} ${esc(name)} — 📥 bugun: ${s.today}`);
    buttons.push([[`${n}. ${name.slice(0, 30)}`, `sv:${s.id}`]]);
  });
  if (!rows.length) lines.push("Hozircha manba yo'q.");
  lines.push("", "✅ faol · ⏸ to'xtatilgan · ⏳ birinchi tekshiruv kutilmoqda · ❌ xato");
  const nav = [];
  if (page > 0) nav.push(["⬅️", `rg:${slug}:${page - 1}`]);
  if ((page + 1) * PAGE < total) nav.push(["➡️", `rg:${slug}:${page + 1}`]);
  await ctx.show(lines.join("\n"), kb([...buttons, nav, [["➕ Kanal qo'shish", `sa:${slug}`]], back("rg")]));
}
on("rg:", regionView);

on("sa:", async (ctx, [slug]) => {
  await ctx.ask("add_sources",
    `📍 <b>${rname(slug)}</b> uchun hamkor kanallarni yuboring.\n\n`
    + "• Bir yoki bir nechta @username (har biri yangi qatorda yoki vergul bilan);\n"
    + "• yoki kanaldan bitta postni shu yerga forward qiling.\n\n"
    + "ℹ️ Faqat <b>ochiq</b> kanallar (username'i bor) qo'shiladi — ular t.me orqali o'qiladi, kanalga hech kim qo'shilmaydi.",
    { region: slug });
});

onInput("add_sources", async (ctx, data, msg) => {
  const region = data.region;
  let tokens = [];
  const origin = msg.forward_origin;
  if (origin?.type === "channel") {
    if (!origin.chat.username) {
      await ctx.reply("🔒 Bu yopiq kanal. Yopiq kanallarni o'qib bo'lmaydi — faqat ochiq (username'i bor) kanallar qo'shiladi.");
      return;
    }
    tokens = ["@" + origin.chat.username];
  } else {
    tokens = (msg.text || "").split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
  }
  const added = [], bad = [], exists = [], priv = [], warn = [];
  let checks = 0;
  for (const t of tokens.slice(0, 50)) {
    const ref = parseRef(t);
    if (!ref) { bad.push(t); continue; }
    if (ref.private) { priv.push(t); continue; }
    const dup = await ctx.db.one("SELECT region FROM sources WHERE username=?", ref.username);
    if (dup) { exists.push(`@${ref.username} — allaqachon ${rname(dup.region)}da bor`); continue; }
    let title = null, last = null;
    if (checks < 15) {
      checks++;
      try {
        const r = await fetchChannel(ref.username, { fetchImpl: ctx.app.fetch });
        title = r.title;
        last = r.posts.length ? r.posts[r.posts.length - 1].id : 0;
      } catch (e) {
        if (e instanceof TmeError && e.permanent) { warn.push(`@${ref.username} — ${e.message}`); continue; }
      }
    }
    await ctx.db.run("INSERT INTO sources(username, title, region, last_id, next_poll_at, added_at) VALUES(?,?,?,?,?,?)",
      ref.username, title, region, last, now() + 60, now());
    added.push(title ? `${esc(title)} (@${ref.username})` : "@" + ref.username);
  }
  await ctx.clearState();
  const lines = [`📍 <b>${rname(region)}</b>`];
  if (added.length) lines.push(`✅ ${added.length} ta qo'shildi:`, ...added.map((a) => "• " + a), "Yangi postlar ~2 daqiqada bir tekshiriladi.");
  for (const x of exists) lines.push(`⚠️ ${x}`);
  for (const x of warn) lines.push(`❌ ${x}`);
  for (const x of priv) lines.push(`🔒 ${esc(x)} — yopiq kanal havolasi. Faqat ochiq kanallar qo'shiladi.`);
  for (const x of bad) lines.push(`❌ ${esc(x)} — tushunarsiz havola`);
  await ctx.reply(lines.join("\n"), kb([[["📍 Viloyatga qaytish", `rg:${region}`]], back()]));
});

async function sourceView(ctx, [sid]) {
  const s = await ctx.db.one("SELECT * FROM sources WHERE id=?", Number(sid));
  if (!s) return ctx.answer("Topilmadi");
  const st = await ctx.db.one(
    "SELECT COUNT(*) AS r, SUM(status IN ('published','closed','queued')) AS p, SUM(status IN ('rejected','duplicate')) AS rj "
    + "FROM posts WHERE source_id=? AND created_at>=?", s.id, now() - 30 * 86400);
  const statusText = { "❌": `❌ Xato: ${esc(s.error || "")}`, "⏳": "⏳ Birinchi tekshiruv kutilmoqda", "✅": "✅ Faol", "⏸": "⏸ To'xtatilgan" }[srcStatus(s)];
  const text = [
    `📡 <b>${esc(s.title || "@" + s.username)}</b>`,
    `Havola: https://t.me/${s.username}`,
    `Viloyat: ${rname(s.region)}`,
    `Holat: ${statusText}`,
    ...(s.auto ? ["🤖 Kanal qidiruvdan avtomatik qo'shilgan (o'chirilsa qayta qo'shilmaydi)"] : []), "",
    "<b>Oxirgi 30 kun:</b>",
    `📥 Kelgan: ${st.r || 0}  ✅ O'tgan: ${st.p || 0}  🚫 Rad/takror: ${st.rj || 0}`,
  ].join("\n");
  const rows = [
    [[s.active ? "⏸ To'xtatish" : "▶️ Yoqish", `sp:${s.id}`], ["🔄 Ko'chirish", `sm:${s.id}`]],
    [["🗑 O'chirish", `sd:${s.id}`]],
  ];
  if (s.error) rows.unshift([["🔁 Qayta tekshirish", `sr:${s.id}`]]);
  await ctx.show(text, kb([...rows, back(`rg:${s.region}`)]));
}
on("sv:", sourceView);

on("kqx:", async (ctx, [sid]) => {
  const s = await kqExclude(ctx.db, sid);
  await ctx.answer(s ? `@${s.username} olib tashlandi` : "Allaqachon olib tashlangan");
  // bosilgan tugmani xabardan olib tashlaymiz
  const rows = (ctx.msg?.reply_markup?.inline_keyboard || []).map((r) => r.filter((b) => b.callback_data !== `kqx:${sid}`)).filter((r) => r.length);
  try { await ctx.bot.call("editMessageReplyMarkup", { chat_id: ctx.chatId, message_id: ctx.msg.message_id, reply_markup: { inline_keyboard: rows } }); } catch { /* */ }
});

on("sp:", async (ctx, [sid]) => {
  await ctx.db.run("UPDATE sources SET active=1-active, next_poll_at=0 WHERE id=?", Number(sid));
  await sourceView(ctx, [sid]);
});
on("sr:", async (ctx, [sid]) => {
  await ctx.db.run("UPDATE sources SET error=NULL, fail_count=0, next_poll_at=0 WHERE id=?", Number(sid));
  await ctx.answer("Bir daqiqada qayta tekshiriladi");
  await sourceView(ctx, [sid]);
});
on("sm:", async (ctx, [sid]) => {
  await ctx.show("🔄 Qaysi viloyatga ko'chiramiz?", kb([...regionsGrid(`smv:${sid}`), back(`sv:${sid}`)]));
});
on("smv:", async (ctx, [sid, slug]) => {
  await ctx.db.run("UPDATE sources SET region=? WHERE id=?", slug, Number(sid));
  await ctx.answer(`${rname(slug)}ga ko'chirildi`);
  await sourceView(ctx, [sid]);
});
on("sd:", async (ctx, [sid]) => ctx.show("🗑 Rostdan ham bu manba o'chirilsinmi?", confirm(`sdy:${sid}`, `sv:${sid}`)));
on("sdy:", async (ctx, [sid]) => {
  const s = await ctx.db.one("SELECT region, auto FROM sources WHERE id=?", Number(sid));
  if (s?.auto) await kqExclude(ctx.db, sid); // avtomatik manba — qayta qo'shilmasin
  await ctx.db.run("DELETE FROM sources WHERE id=?", Number(sid));
  await ctx.answer("O'chirildi");
  await regionView(ctx, [s ? s.region : "butun"]);
});

// ======================================================================= yo'naltirish
on("rt", async (ctx) => {
  const lines = ["🔀 <b>Yo'naltirish</b>", ""];
  const all = await ctx.db.all("SELECT rt.region, c.title, c.username FROM routes rt JOIN channels c ON c.chat_id=rt.channel_id");
  const rs = Object.fromEntries((await ctx.db.all("SELECT * FROM region_settings")).map((r) => [r.region, r]));
  for (const r of REGIONS) {
    const chans = all.filter((x) => x.region === r.slug);
    const target = chans.map((c) => (c.username ? "@" + c.username : esc(c.title))).join(", ") || "❌ ulanmagan";
    lines.push(`${r.name}${rs[r.slug] && !rs[r.slug].active ? " ⏸" : ""} → ${target}`);
  }
  const general = ctx.db.get("general_channel_id");
  const g = general ? await ctx.db.one("SELECT title FROM channels WHERE chat_id=?", general) : null;
  lines.push("", `🌐 Umumiy kanal: ${g ? esc(g.title) : "❌ belgilanmagan (Mening kanallarim bo'limida)"}`);
  await ctx.show(lines.join("\n"), kb([...regionsGrid("rt", null, false), back()]));
});

async function routeView(ctx, [slug]) {
  const chans = await ctx.db.all("SELECT * FROM channels ORDER BY title");
  const linked = new Set((await ctx.db.all("SELECT channel_id FROM routes WHERE region=?", slug)).map((r) => r.channel_id));
  const rs = await ctx.db.regionSetting(slug);
  const general = ctx.db.get("general_channel_id");
  const rows = [];
  for (const c of chans) {
    if (c.chat_id === general) continue;
    rows.push([[(linked.has(c.chat_id) ? "✅ " : "▫️ ") + String(c.title || c.chat_id).slice(0, 35), `rtt:${slug}:${c.chat_id}`]]);
  }
  rows.push([["➕ Viloyat kanalini qo'shish", "chadd"]]);
  rows.push([["🌐 Umumiy kanalga ham: " + (rs.to_general ? "✅" : "❌"), `rtg:${slug}`]]);
  rows.push([["Viloyat: " + (rs.active ? "▶️ yoqilgan" : "⏸ o'chirilgan"), `rta:${slug}`]]);
  const g = general ? await ctx.db.one("SELECT title FROM channels WHERE chat_id=?", general) : null;
  const note = (rows.length === 1 ? "\n\n❗ Hali viloyat kanali qo'shilmagan. «➕ Viloyat kanalini qo'shish»ni bosing." : "")
    + (g ? `\n\n🌐 <b>${esc(g.title)}</b> — umumiy kanal, bu ro'yxatda ko'rinmaydi: unga postlar «Umumiy kanalga ham» orqali o'zi tushadi.` : "");
  await ctx.show(`🔀 <b>${rname(slug)}</b>\n\nKanalni bir bosishda ulang yoki uzing:${note}`, kb([...rows, back("rt")]));
}
on("rt:", routeView);

on("rtt:", async (ctx, [slug, chatId]) => {
  chatId = Number(chatId);
  const exists = await ctx.db.one("SELECT 1 AS x FROM routes WHERE region=? AND channel_id=?", slug, chatId);
  if (exists) {
    await ctx.db.run("DELETE FROM routes WHERE region=? AND channel_id=?", slug, chatId);
    await ctx.answer("Uzildi");
  } else {
    await ctx.db.run("INSERT INTO routes(region, channel_id) VALUES(?,?)", slug, chatId);
    const n = await ctx.app.processor.enqueueUnrouted(slug);
    await ctx.answer("Ulandi" + (n ? `, ${n} ta kutayotgan post navbatga qo'yildi` : ""), !!n);
  }
  await routeView(ctx, [slug]);
});
on("rtg:", async (ctx, [slug]) => {
  const rs = await ctx.db.regionSetting(slug);
  await ctx.db.setRegionSetting(slug, "to_general", rs.to_general ? 0 : 1);
  await routeView(ctx, [slug]);
});
on("rta:", async (ctx, [slug]) => {
  const rs = await ctx.db.regionSetting(slug);
  await ctx.db.setRegionSetting(slug, "active", rs.active ? 0 : 1);
  await routeView(ctx, [slug]);
});

// ======================================================================= mening kanallarim
on("ch", async (ctx) => {
  const chans = await ctx.db.all("SELECT * FROM channels ORDER BY title");
  const general = ctx.db.get("general_channel_id");
  const rows = chans.map((c) => {
    const st = c.active && c.bot_ok ? "✅" : !c.bot_ok ? "⚠️" : "⏸";
    return [[`${st} ${c.chat_id === general ? "🌐 " : ""}${String(c.title || "").slice(0, 35)}`, `cv:${c.chat_id}`]];
  });
  await ctx.show("📢 <b>Mening kanallarim</b>\n\nYangi kanal qo'shish uchun botni kanalga admin qiling "
    + "(post joylash, tahrirlash, o'chirish huquqlari bilan) — kanal shu yerda o'zi paydo bo'ladi.\n\n"
    + "Bot oldinroq admin qilingan bo'lsa-yu, kanal bu yerda ko'rinmasa — «➕ Mavjud kanalni qo'shish»ni bosing.",
  kb([...rows, [["➕ Mavjud kanalni qo'shish", "chadd"]], back()]));
});

on("chadd", (ctx) => ctx.ask("ch_add",
  "➕ Kanalni qo'shish uchun quyidagilardan birini yuboring:\n"
  + "• kanal <b>@username</b>i yoki havolasi (bir nechtasini har birini yangi qatorda yuborsa bo'ladi);\n"
  + "• yopiq kanal bo'lsa — o'sha kanaldan istalgan postni shu yerga <b>forward</b> qiling.\n\n"
  + "Bot kanalda admin ekanini o'zi tekshiradi."));

onInput("ch_add", async (ctx, data, msg) => {
  const ids = [];
  const fwd = msg.forward_origin?.type === "channel" ? msg.forward_origin.chat : msg.forward_from_chat;
  if (fwd?.id) ids.push(fwd.id);
  else {
    for (const part of String(msg.text || "").split(/[\s,]+/).filter(Boolean).slice(0, 20)) {
      if (/^-100\d{5,}$/.test(part)) { ids.push(Number(part)); continue; }
      const ref = parseRef(part);
      if (ref?.username) ids.push("@" + ref.username);
    }
  }
  if (!ids.length) return ctx.reply("Kanal topilmadi. @username, t.me havola yuboring yoki kanaldan postni forward qiling.");
  const me = await ctx.bot.call("getMe");
  const lines = [];
  for (const id of ids) {
    let chat;
    try { chat = await ctx.bot.call("getChat", { chat_id: id }); } catch (e) {
      lines.push(`❌ ${esc(String(id))}: kanal topilmadi yoki bot unda yo'q`); continue;
    }
    if (chat.type !== "channel") { lines.push(`❌ ${esc(chat.title || String(id))}: bu kanal emas`); continue; }
    let member;
    try { member = await ctx.bot.call("getChatMember", { chat_id: chat.id, user_id: me.id }); } catch { member = null; }
    if (member?.status !== "administrator") { lines.push(`❌ ${esc(chat.title)}: bot bu kanalda admin emas`); continue; }
    lines.push(await registerChannel(ctx.app, chat, member));
  }
  await ctx.clearState();
  await ctx.reply(lines.join("\n\n"), kb([[["➕ Yana qo'shish", "chadd"]], [["📢 Mening kanallarim", "ch"], ["🔀 Yo'naltirish", "rt"]]]));
});

async function channelView(ctx, [chatId]) {
  chatId = Number(chatId);
  const c = await ctx.db.one("SELECT * FROM channels WHERE chat_id=?", chatId);
  if (!c) return ctx.answer("Topilmadi");
  const isGeneral = chatId === ctx.db.get("general_channel_id");
  const regions = (await ctx.db.all("SELECT region FROM routes WHERE channel_id=?", chatId)).map((r) => rname(r.region));
  const defInt = ctx.db.get(isGeneral ? "interval_general_sec" : "interval_region_sec");
  const text = [
    `📢 <b>${esc(c.title)}</b>` + (isGeneral ? " — 🌐 UMUMIY KANAL" : ""),
    c.username ? `Username: @${c.username}` : "Yopiq kanal (ko'rishlar soni hisoblanmaydi)",
    `Bot: ${c.bot_ok ? "✅ admin" : "⚠️ huquqi yo'q"}`,
    `Holat: ${c.active ? "▶️ faol" : "⏸ to'xtatilgan"}`,
    `Viloyatlar: ${regions.join(", ") || "—"}`,
    `Interval: ${c.interval_sec || defInt} soniya` + (c.interval_sec ? "" : " (standart)"),
    `Kunlik limit: ${c.daily_limit || "yo'q"}`,
    `Imzo: ${c.signature ? "alohida" : "umumiy"}`,
    `Surat: ${c.image_file_id ? "alohida" : "umumiy"}`,
  ].join("\n");
  const rows = [
    [["✍️ Imzo", `cs:${chatId}`], ["🖼 Surat", `ci:${chatId}`]],
    [["⏱ Interval", `cn:${chatId}`], ["📈 Kunlik limit", `cl:${chatId}`]],
    [[c.active ? "⏸ To'xtatish" : "▶️ Yoqish", `ca:${chatId}`]],
    isGeneral ? [] : [["🌐 Umumiy kanal qilish", `cg:${chatId}`]],
    [["♻️ Alohida sozlamalarni tozalash", `cr:${chatId}`]],
    [["🗑 Ro'yxatdan o'chirish", `cx:${chatId}`]],
  ];
  await ctx.show(text, kb([...rows, back("ch")]));
}
on("cv:", channelView);

on("ca:", async (ctx, [id]) => { await ctx.db.run("UPDATE channels SET active=1-active WHERE chat_id=?", Number(id)); await channelView(ctx, [id]); });
on("cg:", async (ctx, [id]) => {
  await ctx.db.set("general_channel_id", Number(id));
  await ctx.db.run("DELETE FROM routes WHERE channel_id=?", Number(id));
  await ctx.answer("Umumiy kanal belgilandi");
  await channelView(ctx, [id]);
});
on("cr:", async (ctx, [id]) => {
  await ctx.db.run("UPDATE channels SET signature=NULL, image_file_id=NULL, interval_sec=NULL, daily_limit=NULL WHERE chat_id=?", Number(id));
  await channelView(ctx, [id]);
});
on("cx:", async (ctx, [id]) => ctx.show("🗑 Kanal ro'yxatdan o'chirilsinmi? (Kanalning o'zi o'chmaydi.)", confirm(`cxy:${id}`, `cv:${id}`)));
on("cxy:", async (ctx, [id]) => {
  id = Number(id);
  await ctx.db.batch([["DELETE FROM channels WHERE chat_id=?", id], ["DELETE FROM routes WHERE channel_id=?", id], ["DELETE FROM queue WHERE channel_id=?", id]]);
  if (ctx.db.get("general_channel_id") === id) await ctx.db.set("general_channel_id", null);
  await ctx.answer("O'chirildi");
  await ctx.show("✅ Kanal ro'yxatdan o'chirildi.", kb([[["📢 Kanallar", "ch"]], back()]));
});

const backToChannel = (id) => kb([[["⬅️ Kanalga qaytish", `cv:${id}`]]]);
on("cs:", (ctx, [id]) => ctx.ask("ch_signature", "✍️ Bu kanal uchun imzo matnini yuboring (havola va qalin yozuv mumkin).\nUmumiy imzoga qaytish uchun: <code>-</code>", { chat_id: Number(id) }));
onInput("ch_signature", async (ctx, data, msg) => {
  const value = (msg.text || "").trim() === "-" ? null : toHtml(msg.text, msg.entities);
  await ctx.db.run("UPDATE channels SET signature=? WHERE chat_id=?", value, data.chat_id);
  await ctx.clearState();
  await ctx.reply("✅ Saqlandi.", backToChannel(data.chat_id));
});
on("ci:", (ctx, [id]) => ctx.ask("ch_image", "🖼 Bu kanal uchun standart suratni yuboring.\nUmumiy suratga qaytish uchun: <code>-</code>", { chat_id: Number(id) }));
onInput("ch_image", async (ctx, data, msg) => {
  let fileId;
  if ((msg.text || "").trim() === "-") fileId = null;
  else if (msg.photo) fileId = msg.photo[msg.photo.length - 1].file_id;
  else return ctx.reply("Surat yuboring (fayl emas, rasm sifatida).");
  await ctx.db.run("UPDATE channels SET image_file_id=? WHERE chat_id=?", fileId, data.chat_id);
  await ctx.clearState();
  await ctx.reply("✅ Saqlandi.", backToChannel(data.chat_id));
});
on("cn:", (ctx, [id]) => ctx.ask("ch_number", "⏱ Postlar orasidagi intervalni soniyada yuboring (masalan, 180).\nStandartga qaytish: <code>0</code>", { chat_id: Number(id), field: "interval_sec" }));
on("cl:", (ctx, [id]) => ctx.ask("ch_number", "📈 Kunlik post limitini yuboring.\nLimitsiz: <code>0</code>", { chat_id: Number(id), field: "daily_limit" }));
onInput("ch_number", async (ctx, data, msg) => {
  const v = parseIntIn(msg.text, 0, 100000);
  if (!["interval_sec", "daily_limit"].includes(data.field)) return;
  await ctx.db.run(`UPDATE channels SET ${data.field}=? WHERE chat_id=?`, v || null, data.chat_id);
  if (data.field === "daily_limit") {
    await ctx.db.set("pub_full", {}); // limit oshirilsa — bugun yana joylay boshlaydi
    // avtomatik moslash uchun asos — admin qo'ygan qiymat
    await ctx.db.set("auto_limit_base", { ...(ctx.db.get("auto_limit_base") || {}), [data.chat_id]: v || undefined });
  }
  await ctx.clearState();
  await ctx.reply("✅ Saqlandi.", backToChannel(data.chat_id));
});

// ======================================================================= bot kanalga qo'shilganda
/** Kanalni ro'yxatga oladi (yoki yangilaydi), admin uchun matn qaytaradi. */
export async function registerChannel(app, chat, m) {
  const username = (chat.username || "").toLowerCase() || null;
  const exists = await app.db.one("SELECT chat_id FROM channels WHERE chat_id=?", chat.id);
  if (exists) await app.db.run("UPDATE channels SET title=?, username=?, bot_ok=1 WHERE chat_id=?", chat.title, username, chat.id);
  else await app.db.run("INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)", chat.id, username, chat.title, now());
  const ok = m.can_post_messages !== false && m.can_edit_messages !== false;
  const first = !(await app.db.one("SELECT COUNT(*) AS c FROM channels WHERE chat_id<>?", chat.id)).c;
  let hint = "🔀 Yo'naltirish bo'limida viloyatga ulang yoki «Mening kanallarim»da umumiy kanal qilib belgilang.";
  if (first && !app.db.get("general_channel_id")) {
    await app.db.set("general_channel_id", chat.id);
    hint = "🌐 Bu birinchi kanal bo'lgani uchun <b>umumiy kanal</b> qilib belgilandi (o'zgartirish mumkin).";
  }
  return `📢 ${exists ? "Kanal yangilandi" : "Yangi kanal ulandi"}: <b>${esc(chat.title)}</b>`
    + `${ok ? "" : "\n⚠️ Botga «xabar joylash» va «tahrirlash» huquqlarini bering!"}\n${hint}`;
}

export async function onMyChatMember(app, upd) {
  const chat = upd.chat;
  if (chat.type !== "channel") return;
  const m = upd.new_chat_member;
  if (m.status === "administrator") {
    await app.notify(await registerChannel(app, chat, m));
  } else if (["left", "kicked", "member", "restricted"].includes(m.status)) {
    await app.db.run("UPDATE channels SET bot_ok=0 WHERE chat_id=?", chat.id);
    await app.notify(`⚠️ Bot «${esc(chat.title)}» kanalida adminlikdan chiqarildi! Postlar u yerga chiqmaydi.`);
  }
}
