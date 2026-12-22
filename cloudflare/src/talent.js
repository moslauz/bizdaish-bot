// Nomzodlar va rezyumelar bazasi (ish beruvchiga bepul, ikki tomonlama rozilik bilan) hamda «Xodim topdingizmi?» so'rovi.
// Shaxsiy ma'lumot faqat ish izlovchining o'z bosishi bilan beriladi: rezyumeni yuborish yoki taklifga «Qiziqaman».
import * as F from "./filters.js";
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { rname } from "./regions.js";
import { getSeeker, seekerRegions } from "./seekers.js";
import { norm } from "./stext.js";
import { Bot, kb } from "./tg.js";

const INVITES_PER_DAY = 20;

const sbot = (app) => (app.db.get("seeker_token") ? new Bot(app.db.get("seeker_token"), app.fetch) : null);
async function tell(app, userId, text, markup) {
  const b = sbot(app);
  if (!b) return null;
  try { return await b.send(userId, text, { reply_markup: markup }); } catch { return null; }
}

const resumeOf = (s) => { try { return s?.resume ? JSON.parse(s.resume) : null; } catch { return null; } };
const mln = (n) => (n ? `${Math.round(n / 1e5) / 10} mln`.replace(".", ",") : "kelishiladi");

/** Nomzod kartochkasi (ish beruvchi uchun). withContact — rozilik berilgan bo'lsa. */
function candidateText(s, r, withContact) {
  const lines = [`👤 <b>${esc(r.prof || "Nomzod")}</b>`, `📅 Tajriba: ${esc(r.exp || "—")} · 💰 ${mln(r.salary)}`,
    `📍 ${esc(seekerRegions(s).map(rname).join(", ") || "—")}`];
  if (r.about) lines.push(`📝 ${esc(r.about.slice(0, 300))}`);
  if (withContact) {
    lines.push("", `Ism: <a href="tg://user?id=${s.user_id}">${esc(s.first_name || "Nomzod")}</a>${s.username ? ` · @${esc(s.username)}` : ""}`);
    if (r.phone) lines.push(`📞 <code>${esc(r.phone)}</code>`);
  }
  return lines.join("\n");
}

/** Ish beruvchi e'loni (post) → e'lon egasi. */
async function jobOfPost(db, postId) {
  return db.one("SELECT j.* FROM emp_jobs j JOIN posts p ON p.source_id=0 AND p.source_msg_id=j.id WHERE p.id=?", postId);
}

function employerContacts(job, emp) {
  const phones = F.extractPhones(job.text).map(F.fmtPhone).slice(0, 2);
  const users = F.extractUsernames(job.text).slice(0, 2).map((u) => "@" + u);
  if (emp?.username) users.push("@" + emp.username);
  return [...new Set([...phones, ...users])].join(", ") || "—";
}

// ======================================================================= 9 — nomzodlar (murojaatda rezyume yuborish)
/** Murojaat kartochkasiga qo'shimcha tugma: e'lon bot orqali berilgan bo'lsa — rezyumeni to'g'ridan-to'g'ri yuborish. */
export async function applyExtraRow(db, post, s) {
  if (post.source_id !== 0) return null;
  const sent = await db.one("SELECT cv_sent FROM seek_apply WHERE user_id=? AND post_id=?", s.user_id, post.id);
  if (sent?.cv_sent) return [["✅ Rezyumengiz yuborilgan", "noop"]];
  return resumeOf(s) ? [["📄 Rezyumemni ish beruvchiga yuborish", `apr:${post.id}`]] : [["📄 Rezyume to'ldirib yuborish", "rz"]];
}

async function sendCv(ctx, s, postId) {
  const { db, app } = ctx;
  const r = resumeOf(s);
  if (!r) return ctx.answer("Avval rezyumeni to'ldiring", true);
  const job = await jobOfPost(db, postId);
  if (!job) return ctx.answer("Bu e'lon egasiga to'g'ridan-to'g'ri yuborib bo'lmaydi", true);
  await db.run("INSERT INTO seek_apply(user_id, post_id, at, cv_sent) VALUES(?,?,?,1) ON CONFLICT(user_id, post_id) DO UPDATE SET cv_sent=1", ctx.userId, postId, now());
  const title = F.firstLine(job.text).slice(0, 60);
  await tell(app, job.user_id, [`📨 <b>Yangi nomzod</b> — «${esc(title)}»`, "", candidateText(s, r, true)].join("\n"),
    kb([[["✅ Suhbatga chaqirish", `cn:y:${postId}:${ctx.userId}`], ["❌ Mos emas", `cn:n:${postId}:${ctx.userId}`]]]));
  await ctx.answer("✅ Rezyumengiz ish beruvchiga yuborildi. Javobini shu yerga yozaman.", true);
  try {
    const mk = (ctx.msg.reply_markup?.inline_keyboard || []).map((row) => row.map((b) => (b.callback_data === `apr:${postId}` ? { text: "✅ Rezyumengiz yuborilgan", callback_data: "noop" } : b)));
    await ctx.bot.call("editMessageReplyMarkup", { chat_id: ctx.userId, message_id: ctx.msg.message_id, reply_markup: { inline_keyboard: mk } });
  } catch { /* */ }
}

async function employerAnswer(ctx, yes, postId, seekerId) {
  const { db, app } = ctx;
  const job = await jobOfPost(db, postId);
  if (!job || job.user_id !== ctx.userId) return ctx.answer();
  const r = await db.run("UPDATE seek_apply SET emp_answer=? WHERE user_id=? AND post_id=? AND emp_answer IS NULL", yes ? "y" : "n", seekerId, postId);
  if (!r.changes) return ctx.answer("Javob allaqachon berilgan", true);
  const emp = await getSeeker(db, ctx.userId);
  const e = await db.one("SELECT company FROM employers WHERE user_id=?", ctx.userId);
  const title = esc(F.firstLine(job.text).slice(0, 60));
  if (yes) {
    await tell(app, seekerId, [`🎉 <b>${e?.company ? `«${esc(e.company)}»` : "Ish beruvchi"} sizni suhbatga chaqirmoqda!</b>`, `Vakansiya: «${title}»`, "",
      `Aloqa: ${esc(employerContacts(job, emp))}`, "", "🗣 Suhbatga tayyorlanish maslahatlari — ☰ Menyu → 📚 Foydali."].join("\n"),
    kb([[["🗣 Suhbatga tayyorlanish", "fyk:iv"]]]));
  } else {
    await tell(app, seekerId, `Ish beruvchi «${title}» vakansiyasi bo'yicha boshqa nomzodni tanladi. Taslim bo'lmang — mana shunga o'xshash vakansiyalar:`,
      kb([[["🔁 O'xshash vakansiyalar", `sim:${postId}`]]]));
  }
  await ctx.answer(yes ? "Nomzodga xabar berildi — u siz bilan bog'lanadi" : "Nomzodga muloyim javob yuborildi", true);
  try { await ctx.bot.call("editMessageReplyMarkup", { chat_id: ctx.userId, message_id: ctx.msg.message_id, reply_markup: kb([[[yes ? "✅ Suhbatga chaqirildi" : "❌ Mos emas", "noop"]]]) }); } catch { /* */ }
}

/** Ish beruvchi: e'lon bo'yicha nomzodlar ro'yxati. */
async function candidates(ctx, jobId) {
  const { db } = ctx;
  const job = await db.one("SELECT * FROM emp_jobs WHERE id=? AND user_id=?", jobId, ctx.userId);
  if (!job?.post_id) return ctx.answer();
  const rows = await db.all(`SELECT a.emp_answer, s.* FROM seek_apply a JOIN seekers s ON s.user_id=a.user_id WHERE a.post_id=? AND a.cv_sent=1 ORDER BY a.at DESC LIMIT 15`, job.post_id);
  const asked = (await db.one("SELECT COUNT(*) AS c FROM seek_apply WHERE post_id=? AND cv_sent=0", job.post_id)).c;
  const lines = [`👥 <b>Nomzodlar</b> — «${esc(F.firstLine(job.text).slice(0, 60))}»`, ""];
  if (!rows.length) lines.push("Hali rezyume yuborganlar yo'q.");
  rows.forEach((s, i) => {
    const r = resumeOf(s) || {};
    lines.push(`${i + 1}. ${s.emp_answer === "y" ? "✅" : s.emp_answer === "n" ? "❌" : "🆕"} <b>${esc(r.prof || "—")}</b> · ${esc(r.exp || "—")} · ${mln(r.salary)}${s.username ? ` · @${esc(s.username)}` : ""}${r.phone ? ` · <code>${esc(r.phone)}</code>` : ""}`);
  });
  if (asked) lines.push("", `Yana ${asked} kishi telefon/Telegram orqali to'g'ridan-to'g'ri murojaat qildi.`);
  lines.push("", "🔎 Ko'proq nomzod — «Rezyumelar bazasi»dan o'zingiz taklif yuboring.");
  return ctx.card(lines.join("\n"), kb([[["🔎 Rezyumelar bazasi", "cvb"]], [["⬅️ E'longa", `emv:${jobId}`]]]));
}

// ======================================================================= 10 — rezyumelar bazasi (ikki tomonlama rozilik)
async function canBrowse(db, userId) {
  const e = await db.one("SELECT verified, brand_until FROM employers WHERE user_id=?", userId);
  if (e?.verified && e.brand_until > now()) return true;
  return !!(await db.one("SELECT 1 AS x FROM emp_jobs WHERE user_id=? AND status='approved' LIMIT 1", userId));
}

async function baseStart(ctx) {
  const { db } = ctx;
  if (!(await canBrowse(db, ctx.userId))) {
    return ctx.card(["🔎 <b>Rezyumelar bazasi</b>", "", "Bazadan foydalanish uchun avval bitta vakansiya joylang — keyin u siz uchun <b>bepul</b> ochiladi.",
      "Nomzodlarning telefoni ko'rinmaydi: siz taklif yuborasiz, nomzod «Qiziqaman» desa — kontaktlar almashiladi."].join("\n"),
    kb([[["➕ Vakansiya joylash", "emn"]], [["⬅️ Orqaga", "em"]]]));
  }
  const n = (await db.one("SELECT COUNT(*) AS c FROM seekers WHERE cv_open=1 AND resume IS NOT NULL AND blocked=0")).c;
  await ctx.setState({ action: "cv_q" });
  return ctx.card(["🔎 <b>Rezyumelar bazasi</b>", "", `Bazada: <b>${n}</b> ta ochiq rezyume.`,
    "Qaysi kasb kerak? Yozing, masalan: <code>sotuvchi</code> yoki <code>haydovchi Andijon</code>.", "",
    "<i>Telefonlar ko'rinmaydi: siz taklif yuborasiz, nomzod rozi bo'lsa — kontaktlar almashiladi. Kuniga 20 tagacha taklif.</i>"].join("\n"),
  kb([[["⬅️ Orqaga", "em"]]]));
}

async function baseSearch(ctx, s, msg) {
  const { db } = ctx;
  await ctx.setState({ action: null });
  const q = norm(String(msg.text || "")).split(" ").filter((w) => w.length >= 3);
  const { REGIONS } = await import("./regions.js");
  const regs = REGIONS.filter((r) => q.some((w) => norm(r.name).startsWith(w.slice(0, 5)))).map((r) => r.slug);
  const words = q.filter((w) => !REGIONS.some((r) => norm(r.name).startsWith(w.slice(0, 5)))).map((w) => (w.length >= 6 ? w.slice(0, -2) : w));
  const job = await db.one("SELECT region FROM emp_jobs WHERE user_id=? ORDER BY id DESC LIMIT 1", ctx.userId);
  const region = regs[0] || (job?.region !== "butun" ? job?.region : null);
  const rows = await db.all("SELECT * FROM seekers WHERE cv_open=1 AND resume IS NOT NULL AND blocked=0 AND user_id<>? ORDER BY last_seen DESC LIMIT 500", ctx.userId);
  const found = rows.filter((x) => {
    const r = resumeOf(x);
    if (!r) return false;
    const text = norm(`${r.prof} ${r.about || ""}`);
    if (words.length && !words.some((w) => text.includes(w))) return false;
    return !region || seekerRegions(x).includes(region) || seekerRegions(x).includes("butun");
  }).slice(0, 8);
  if (!found.length) {
    await ctx.setState({ action: "cv_q" });
    return ctx.card(`🔎 «${esc(msg.text || "")}» bo'yicha${region ? ` (${esc(rname(region))})` : ""} ochiq rezyume topilmadi. Boshqa so'z bilan yozib ko'ring:`, kb([[["⬅️ Orqaga", "em"]]]));
  }
  const lines = [`🔎 <b>Topildi: ${found.length}</b>${region ? ` · ${esc(rname(region))}` : ""}`, ""];
  const btns = [];
  found.forEach((x, i) => {
    const r = resumeOf(x);
    const ago = Math.max(0, Math.round((now() - (x.last_seen || x.joined_at)) / 86400));
    lines.push(`${i + 1}. <b>${esc(r.prof)}</b> · ${esc(r.exp || "—")} · ${mln(r.salary)} · ${ago ? `${ago} kun oldin faol` : "bugun faol"}${r.about ? `\n   <i>${esc(r.about.slice(0, 90))}</i>` : ""}`);
    btns.push([[`📩 ${i + 1}. ${String(r.prof).slice(0, 25)} — taklif yuborish`, `cvi:${x.user_id}`]]);
  });
  btns.push([["🔎 Boshqa qidiruv", "cvb"], ["⬅️ Orqaga", "em"]]);
  return ctx.card(lines.join("\n"), kb(btns));
}

async function invite(ctx, seekerId) {
  const { db, app } = ctx;
  if (!(await canBrowse(db, ctx.userId))) return ctx.answer();
  const today = (await db.one("SELECT COUNT(*) AS c FROM cv_invites WHERE emp_id=? AND at>=?", ctx.userId, now() - 86400)).c;
  if (today >= INVITES_PER_DAY) return ctx.answer(`Kuniga ${INVITES_PER_DAY} tagacha taklif yuborish mumkin`, true);
  const dup = await db.one("SELECT 1 AS x FROM cv_invites WHERE emp_id=? AND seeker_id=? AND at>=?", ctx.userId, seekerId, now() - 30 * 86400);
  if (dup) return ctx.answer("Bu nomzodga taklif allaqachon yuborilgan", true);
  const s = await getSeeker(db, seekerId);
  if (!s?.cv_open || s.blocked) return ctx.answer("Nomzod rezyumesini yopgan", true);
  const job = await db.one("SELECT * FROM emp_jobs WHERE user_id=? AND status='approved' ORDER BY id DESC LIMIT 1", ctx.userId);
  const e = await db.one("SELECT company FROM employers WHERE user_id=?", ctx.userId);
  const r = await db.run("INSERT INTO cv_invites(emp_id, seeker_id, job_id, status, at) VALUES(?,?,?,'sent',?)", ctx.userId, seekerId, job?.id || null, now());
  const jobText = job ? esc(job.text.slice(0, 700)) : "";
  await tell(app, seekerId, [`🏢 <b>${e?.company ? `«${esc(e.company)}»` : "Ish beruvchi"} sizni ishga taklif qilmoqda!</b>`,
    "Rezyumengiz «Ish beruvchilar ko'rsin» deb belgilangan edi.", "", jobText ? `📄 Vakansiya:\n${jobText}` : "", "",
    "Qiziqsangiz — kontaktingiz ish beruvchiga yuboriladi va u siz bilan bog'lanadi."].filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n"),
  kb([[["✅ Qiziqaman", `ci:y:${r.lastId}`], ["❌ Yo'q, rahmat", `ci:n:${r.lastId}`]], [["🙈 Rezyumemni bazadan yashirish", "rzo"]]]));
  return ctx.answer("📩 Taklif yuborildi. Nomzod rozi bo'lsa — kontaktini shu yerga yuboraman.", true);
}

async function inviteAnswer(ctx, s, yes, inviteId) {
  const { db, app } = ctx;
  const inv = await db.one("SELECT * FROM cv_invites WHERE id=? AND seeker_id=?", inviteId, ctx.userId);
  if (!inv || inv.status !== "sent") return ctx.answer("Javob allaqachon berilgan", true);
  await db.run("UPDATE cv_invites SET status=?, answered_at=? WHERE id=?", yes ? "yes" : "no", now(), inviteId);
  if (yes) {
    const r = resumeOf(s) || {};
    await tell(app, inv.emp_id, ["✅ <b>Nomzod taklifingizga rozi!</b>", "", candidateText(s, r, true), "", "Nomzod bilan bog'laning."].join("\n"));
    const job = inv.job_id ? await db.one("SELECT * FROM emp_jobs WHERE id=?", inv.job_id) : null;
    const emp = await getSeeker(db, inv.emp_id);
    await ctx.answer("✅ Kontaktingiz yuborildi — ish beruvchi siz bilan bog'lanadi", true);
    if (job) await tell(app, ctx.userId, `📞 Ish beruvchi bilan o'zingiz ham bog'lanishingiz mumkin: ${esc(employerContacts(job, emp))}`);
  } else {
    await tell(app, inv.emp_id, "Nomzod hozircha taklifni qabul qilmadi. Bazadan boshqa nomzodlarni ko'ring.", kb([[["🔎 Rezyumelar bazasi", "cvb"]]]));
    await ctx.answer("Rahmat, javobingiz yuborildi", true);
  }
  try { await ctx.bot.call("editMessageReplyMarkup", { chat_id: ctx.userId, message_id: ctx.msg.message_id, reply_markup: kb([[[yes ? "✅ Qiziqaman" : "❌ Rad etildi", "noop"]]]) }); } catch { /* */ }
}

// ======================================================================= 13 — «Xodim topdingizmi?»
/** E'lon kanalda chiqqanidan 5 kun o'tgach ish beruvchidan bir marta so'raladi. */
export async function foundTick(app) {
  const { db } = app;
  const rows = await db.all(`SELECT j.* FROM emp_jobs j WHERE j.status='approved' AND j.found_asked=0 AND j.notified>=2 AND j.post_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM publications p WHERE p.post_id=j.post_id AND p.published_at<?) LIMIT 3`, now() - 5 * 86400);
  for (const j of rows) {
    await db.run("UPDATE emp_jobs SET found_asked=1 WHERE id=?", j.id);
    await tell(app, j.user_id, `🤝 <b>«${esc(F.firstLine(j.text).slice(0, 60))}»</b> — xodim topdingizmi?`,
      kb([[["✅ Ha, topdim", `ef:y:${j.id}`]], [["⏳ Hali izlayapman", `ef:n:${j.id}`]]]));
  }
  return rows.length;
}

async function foundAnswer(ctx, yes, jobId) {
  const { db, app } = ctx;
  const j = await db.one("SELECT * FROM emp_jobs WHERE id=? AND user_id=?", jobId, ctx.userId);
  if (!j || j.found != null) return ctx.answer("Javob allaqachon berilgan", true);
  await db.run("UPDATE emp_jobs SET found=? WHERE id=?", yes ? 1 : 0, jobId);
  const post = j.post_id ? await db.one("SELECT * FROM posts WHERE id=?", j.post_id) : null;
  if (yes && post?.data_json) {
    // kanaldagi post «✅ Xodim topildi» deb belgilanadi, botda ko'rsatilmaydi
    const data = { ...JSON.parse(post.data_json), filled: true };
    await db.batch([["UPDATE posts SET status='closed', data_json=? WHERE id=?", JSON.stringify(data), post.id], ["DELETE FROM queue WHERE post_id=?", post.id],
      ["INSERT INTO events(ts, kind, region) VALUES(?,?,?)", now(), "filled", post.region]]);
    for (const pub of await db.all("SELECT * FROM publications WHERE post_id=? AND closed=0", post.id)) {
      await app.publisher.editPublication(pub, await app.publisher.renderFor(pub, post, data, true));
      await db.run("UPDATE publications SET closed=1 WHERE id=?", pub.id);
    }
    return ctx.card("🎉 <b>Tabriklaymiz!</b> E'loningiz «✅ Xodim topildi» deb belgilandi — nomzodlar endi murojaat qilmaydi.\n\nYana xodim kerak bo'lsa — shu yerdan joylang.",
      kb([[["➕ Yangi vakansiya", "emn"]], [["🏢 Ish beruvchilar bo'limi", "em"]]]));
  }
  // hali izlayapti: mos nomzodlarga bir marta bepul qayta yuboriladi
  if (post) await db.run("INSERT INTO orders(user_id, kind, job_id, price, status, created_at, paid_at) VALUES(?,?,?,0,'running',?,?)", ctx.userId, "push", jobId, now(), now());
  const rows = [[["🔎 Rezyumelar bazasidan izlash", "cvb"]], [["👥 Nomzodlar", `emc:${jobId}`]]];
  return ctx.card(["⏳ Tushunarli. E'loningizni viloyatdagi mos ish izlovchilarga <b>bepul qayta yuboramiz</b> (bir marta).", "",
    "Tezroq topish uchun «Rezyumelar bazasi»dan nomzodlarga o'zingiz taklif yuborishingiz mumkin."].join("\n"), kb(rows));
}

// ======================================================================= tugmalar
export async function talentCallback(ctx, s, key, args) {
  switch (key) {
    case "apr": await sendCv(ctx, s, Number(args[0])); return true;
    case "cn": await employerAnswer(ctx, args[0] === "y", Number(args[1]), Number(args[2])); return true;
    case "emc": await candidates(ctx, Number(args[0])); return true;
    case "cvb": await baseStart(ctx); return true;
    case "cvi": await invite(ctx, Number(args[0])); return true;
    case "ci": await inviteAnswer(ctx, s, args[0] === "y", Number(args[1])); return true;
    case "ef": await foundAnswer(ctx, args[0] === "y", Number(args[1])); return true;
    case "rzo": {
      const open = s.cv_open ? 0 : 1;
      await ctx.db.run("UPDATE seekers SET cv_open=? WHERE user_id=?", open, ctx.userId);
      s.cv_open = open;
      await ctx.answer(open ? "👀 Rezyumengiz ish beruvchilarga ko'rinadi (telefoningiz — faqat roziligingiz bilan)" : "🙈 Rezyumengiz bazadan yashirildi", true);
      return false; // rezyume kartochkasi qayta chiziladi (seekerbot)
    }
    default: return false;
  }
}

export const TALENT_INPUTS = { cv_q: baseSearch };
