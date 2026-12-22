// Ish izlovchilar boti: ulash, ro'yxatdan o'tish, majburiy obuna, qidiruv, xabarlar, yopilgan vakansiya, shikoyat, dayjestlar.
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp } from "../src/app.js";
import { handleUpdate } from "../src/admin/router.js";
import { handleSeekerUpdate, parseMoney } from "../src/seekerbot.js";
import { norm, parseQuery, Seekers } from "../src/seekers.js";
import { searchText } from "../src/stext.js";
import { rebuildSalaryStats } from "../src/seekextra.js";
import { cbq, makeEnv, msg } from "./helpers.js";

const ADMIN = 777, USER = 5001;
const GENERAL = -1001, NAMANGAN = -1002;
const SEEK_TOKEN = "987654321:AAseekerTokenForTestsOnly_1234567890";
const NOW = Date.now;

async function setup() {
  const { env, tg, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  const a = await app();
  await a.db.set("admin_id", ADMIN);
  await a.db.set("general_channel_id", GENERAL);
  await a.db.set("night_start", "00:00"); await a.db.set("night_end", "00:00"); await a.db.set("juma_enabled", false);
  const t = Math.floor(Date.now() / 1000);
  await a.db.batch([
    ["INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)", GENERAL, "bizdaish_uz", "Bizda ish UZ", t],
    ["INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)", NAMANGAN, "bizdaish_namangan", "Bizda ish Namangan", t],
    ["INSERT INTO routes(region, channel_id) VALUES('namangan', ?)", NAMANGAN],
    ["INSERT INTO sources(username, title, region, added_at) VALUES('partner_nam', 'Namangan ishlari', 'namangan', ?)", t],
  ]);
  return { env, tg, app, a };
}

let pid = 1;
async function addPost(db, { title, profession, region = "namangan", status = "queued", ago = 3600, phone = "+998 90 123 45 67", salary = 5000000, text, usernames = [] }) {
  const t = Math.floor(Date.now() / 1000);
  const data = { title, profession, employer: "Baraka", location: "Namangan shahri", salary_text: `${salary / 1e6} mln so'm`, salary_min: salary, salary_max: salary,
    salary_currency: "UZS", salary_period: "month", phones: [phone], usernames, links: [], requirements: ["Tajriba"], benefits: [], language: "uz" };
  const raw = text || `${title} kerak. Namangan. Oylik ${salary / 1e6} mln. Tel ${phone}`;
  const r = await db.run(`INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, data_json, profession, stext, created_at) VALUES(1,?,?,?,?,?,?,?,?)`,
    pid++, region, status, raw, JSON.stringify(data), profession, searchText({ raw_text: raw }, data), t - ago);
  return r.lastId;
}
async function publish(db, postId, channel, msgId) {
  await db.run("INSERT INTO publications(post_id, channel_id, message_id, region, published_at) VALUES(?,?,?,?,?)", postId, channel, msgId, "namangan", Math.floor(Date.now() / 1000) - 600);
  await db.run("UPDATE posts SET status='published' WHERE id=?", postId);
}

const seekerSent = (tg) => tg.calls.filter((c) => c.token === SEEK_TOKEN && (c.method === "sendMessage" || c.method === "editMessageText"));
const lastSeek = (tg) => seekerSent(tg).at(-1);
const lastAdmin = (tg) => tg.calls.filter((c) => c.token !== SEEK_TOKEN && (c.method === "sendMessage" || c.method === "editMessageText")).at(-1);
const buttons = (m) => (m?.reply_markup?.inline_keyboard || []).flat();

test("qidiruv so'rovi va matn: lotin/kirill, viloyat ajratiladi, maosh yozuvlari", () => {
  assert.equal(norm("Ҳайдовчи керак"), norm("haydovchi kerak"));
  assert.equal(norm("Qo'qon"), norm("Қўқон"));
  assert.deepEqual(parseQuery("sotuvchi Namangan"), { regions: ["namangan"], words: ["sotuvc"] });
  assert.deepEqual(parseQuery("Ташкент водитель").regions, ["toshkent_sh"]);
  assert.equal(parseMoney("4 mln"), 4e6);
  assert.equal(parseMoney("800 ming"), 8e5);
  assert.equal(parseMoney("4"), 4e6);
  assert.equal(parseMoney("abc"), null);
});

// tugma bosish: kartochka ustida (jonli xabar) yoki boshqa xabarda (bildirishnoma)
let cbn = 1;
async function onCard(db, uid, data) {
  const s = await db.one("SELECT ui_msg FROM seekers WHERE user_id=?", uid);
  return { update_id: 90000 + cbn, callback_query: { id: "c" + cbn++, from: { id: uid }, data, message: { message_id: s?.ui_msg ?? 1, chat: { id: uid, type: "private" }, text: "karta" } } };
}
const onMsg = (uid, msgId, data, markup) => ({ update_id: 95000 + cbn, callback_query: { id: "m" + cbn++, from: { id: uid }, data,
  message: { message_id: msgId, chat: { id: uid, type: "private" }, text: "xabar", reply_markup: markup } } });
const joinUpd = (chat, uid, status, old = "left") => ({ update_id: 99000 + cbn++, chat_member: { chat: { id: chat, type: "channel" }, from: { id: uid },
  old_chat_member: { status: old, user: { id: uid } }, new_chat_member: { status, user: { id: uid, first_name: "A" } } } });
const toasts = (tg) => tg.calls.filter((c) => c.method === "answerCallbackQuery" && c.token === SEEK_TOKEN).map((c) => c.text || "");

test("ish izlovchilar boti: kanal tugmasi → obuna o'zi seziladi → lenta, 👍/👎, qidiruv, xabarlar, yopildi, shikoyat", async () => {
  const { tg, app, a } = await setup();
  const admin = async (u) => handleUpdate(await app(), u);
  const user = async (u) => handleSeekerUpdate(await app(), u);

  // ---- admin tokenni kiritadi: xabar o'chiriladi, webhook va faqat /start buyrug'i o'rnatiladi
  await admin(cbq(ADMIN, "sk"));
  assert.match(lastAdmin(tg).text, /Bot hali ulanmagan/);
  await admin(cbq(ADMIN, "skt"));
  await admin(msg(ADMIN, a.env.BOT_TOKEN));
  assert.match(tg.last("sendMessage").text, /asosiy botning tokeni/);
  await admin(msg(ADMIN, SEEK_TOKEN));
  const wh = tg.calls.filter((c) => c.method === "setWebhook" && c.token === SEEK_TOKEN).at(-1);
  assert.equal(wh.url, "https://bizdaish.example.workers.dev/seeker");
  assert.deepEqual(tg.calls.filter((c) => c.method === "setMyCommands" && c.token === SEEK_TOKEN).at(-1).commands.map((c) => c.command), ["start"]);
  assert.ok(tg.calls.some((c) => c.method === "deleteMessage"));
  let db = (await app()).db;
  assert.equal(db.get("seeker_token"), SEEK_TOKEN);
  await db.set("seeker_username", "ish_bot");

  // kanal postlarida «Menga mos ish» tugmasi botni viloyat bilan ochadi
  const mk = (await app()).publisher.markup(null, null, "namangan");
  assert.equal(mk.inline_keyboard.at(-1)[0].url, "https://t.me/ish_bot?start=r_namangan");
  assert.equal((await app()).publisher.markup(null, null, "butun").inline_keyboard.at(-1)[0].url, "https://t.me/ish_bot?start=c");
  assert.equal((await app()).publisher.markup(null), undefined, "reklama va boshqa xabarlarda tugma yo'q");

  // vakansiyalar: kanalimizda joylangan, faqat manbada, boshqa kasb, rad etilgan (xarom)
  const oshpaz = await addPost(a.db, { title: "Oshpaz", profession: "Oshpaz", ago: 1800 });
  const pubId = await addPost(a.db, { title: "Sotuvchi", profession: "Sotuvchi", ago: 3600 });
  await publish(a.db, pubId, NAMANGAN, 55);
  const srcOnly = await addPost(a.db, { title: "Sotuvchi-kassir", profession: "Sotuvchi", phone: "+998 91 222 33 44", ago: 7200 });
  await addPost(a.db, { title: "Sotuvchi (bar)", profession: "Sotuvchi", status: "rejected" });

  // ---- kanal tugmasi orqali: savol yo'q, viloyat o'zi; e'lonlardan oldin obuna so'raladi
  tg.memberOf = { [NAMANGAN]: new Set(), [GENERAL]: new Set() };
  await user(msg(USER, "/start r_namangan"));
  let s = await a.db.one("SELECT * FROM seekers WHERE user_id=?", USER);
  assert.equal(s.regions, "namangan");
  assert.equal(s.mode, "auto");
  let m = lastSeek(tg);
  assert.match(m.text, /Bir qadam qoldi[\s\S]*Bizda ish Namangan[\s\S]*o'zi ochiladi/);
  assert.ok(buttons(m).some((b) => b.url === "https://t.me/bizdaish_namangan"));
  assert.ok(!m.reply_markup.keyboard, "pastki klaviatura yo'q — faqat xabar ostidagi tugmalar");
  const gateMsg = s.ui_msg;
  // «Obuna bo'ldim» — hali obuna bo'lmagan
  await user(await onCard(a.db, USER, "chk"));
  assert.match(toasts(tg).at(-1), /Hali obuna bo'lmagansiz/);

  // ---- kanalga qo'shildi: asosiy bot sezadi, shu kartochka o'zi lentaga aylanadi
  tg.memberOf[NAMANGAN].add(USER);
  await admin(joinUpd(NAMANGAN, USER, "member"));
  m = lastSeek(tg);
  assert.equal(m.method, "editMessageText");
  assert.equal(m.message_id, gateMsg);
  assert.match(m.text, /obuna tasdiqlandi[\s\S]*Oshpaz[\s\S]*1 \/ 3 · Namangan/);
  assert.ok(buttons(m).some((b) => b.callback_data === "n:1") && buttons(m).some((b) => b.callback_data === `x:${oshpaz}`));

  // ---- 👎 oshpaz: bunday e'lonlar chiqmaydi, keyingisi — kanalimizdagi sotuvchi (kanalga olib boradi)
  await user(await onCard(a.db, USER, `x:${oshpaz}`));
  m = lastSeek(tg);
  assert.equal(m.method, "editMessageText");
  assert.match(m.text, /Sotuvchi[\s\S]*kanalimizda[\s\S]*1 \/ 2/);
  assert.ok(buttons(m).some((b) => b.url === "https://t.me/bizdaish_namangan/55"));
  assert.ok(buttons(m).some((b) => /t\.me\/share\/url\?url=https%3A%2F%2Ft\.me%2Fish_bot%3Fstart%3Dv/.test(b.url || "")));
  assert.match((await a.db.one("SELECT dislikes FROM seekers WHERE user_id=?", USER)).dislikes, /oshp/);
  // ---- 👍 sotuvchi: qiziqish o'zi aniqlandi; keyingisi — faqat manbadagi e'lon to'liq matn bilan (bot ichida)
  await user(await onCard(a.db, USER, `l:${pubId}`));
  assert.match(toasts(tg).at(-1), /Sotuvchi/);
  m = lastSeek(tg);
  assert.match(m.text, /Endi «Sotuvchi» bo'yicha[\s\S]*Sotuvchi-kassir[\s\S]*\+998 91 222 33 44[\s\S]*firibgarlik/);
  assert.equal((await a.db.one("SELECT keywords FROM seekers WHERE user_id=?", USER)).keywords, "sotuvc");
  await user(await onCard(a.db, USER, "n:0"));
  assert.match(lastSeek(tg).text, /bizdaish_namangan|kanalimizda/);
  // lenta qayta ochilsa — oshpaz yo'q
  await user(await onCard(a.db, USER, "rf"));
  assert.ok(!/Oshpaz/.test(lastSeek(tg).text));

  // ---- yozib qidirish: xabari o'chiriladi, yangi kartochka chiqadi, eskisi o'chiriladi
  const before = (await a.db.one("SELECT ui_msg FROM seekers WHERE user_id=?", USER)).ui_msg;
  tg.clear();
  await user(msg(USER, "оператор"));
  assert.match(lastSeek(tg).text, /«оператор» bo'yicha oxirgi 7 kunda vakansiya topilmadi/);
  assert.ok(buttons(lastSeek(tg)).some((b) => b.callback_data === "qa"));
  assert.ok(tg.calls.some((c) => c.method === "deleteMessage" && c.message_id === before));
  await user(msg(USER, "sotuvchi"));
  m = lastSeek(tg);
  assert.match(m.text, /«sotuvchi»<\/b> — 2 ta vakansiya[\s\S]*1 \/ 2 · 🔎 sotuvchi · Namangan/);
  assert.equal(tg.calls.filter((c) => c.method === "deleteMessage" && c.token === SEEK_TOKEN).length >= 3, true);
  // tezkor kasb tugmalari
  await user(await onCard(a.db, USER, "s"));
  assert.match(lastSeek(tg).text, /Nima qidiramiz/);
  await user(await onCard(a.db, USER, "qp:0"));
  assert.match(lastSeek(tg).text, /🔎 <b>«Sotuvchi»<\/b>/);

  // ---- yangi mos vakansiya: darhol xabar (👍/👎 va «Boshqa vakansiyalar» bilan)
  const fresh = await addPost(a.db, { title: "Sotuvchi-konsultant", profession: "Sotuvchi", ago: 1000 });
  await a.db.set("seek_cursor", fresh - 1);
  let r = await new Seekers(await app()).tick(10);
  assert.equal(r.matched, 1);
  assert.equal(r.instant, 1);
  m = lastSeek(tg);
  assert.match(m.text, /Sizga mos yangi vakansiya[\s\S]*Sotuvchi-konsultant/);
  assert.ok(buttons(m).some((b) => b.callback_data === `l:${fresh}`) && buttons(m).some((b) => b.callback_data === "fd"));
  const notifId = (await a.db.one("SELECT msg_id FROM seek_match WHERE post_id=?", fresh)).msg_id;
  // xabar ostida 👍 — xabar joyida qoladi, baholash tugmalari olinadi
  await user(onMsg(USER, notifId, `l:${fresh}`, m.reply_markup));
  const em = tg.last("editMessageReplyMarkup");
  assert.equal(em.message_id, notifId);
  assert.ok(!em.reply_markup.inline_keyboard.flat().some((b) => /^[lx]:/.test(b.callback_data || "")));
  // ---- yopildi — xabar tahrirlanadi
  await a.db.run("UPDATE posts SET status='closed' WHERE id=?", fresh);
  await a.db.set("seek_closed_at", 0); // yopilganlar 5 daqiqada bir tekshiriladi
  r = await new Seekers(await app()).tick(10);
  assert.equal(r.closed, 1);
  assert.match(tg.last("editMessageText").text, /Bu vakansiya yopildi/);

  // ---- kanaldan chiqdi: xabarlar to'xtaydi, bitta eslatma
  tg.memberOf[NAMANGAN].delete(USER);
  await admin(joinUpd(NAMANGAN, USER, "left", "member"));
  assert.equal((await a.db.one("SELECT sub_ok_at FROM seekers WHERE user_id=?", USER)).sub_ok_at, null);
  const p2 = await addPost(a.db, { title: "Sotuvchi kerak", profession: "Sotuvchi", ago: 1000 });
  await a.db.set("seek_cursor", p2 - 1);
  r = await new Seekers(await app()).tick(10);
  assert.equal(r.instant, 0);
  assert.match(lastSeek(tg).text, /kanalimizdan chiqib ketgansiz/);
  tg.memberOf[NAMANGAN].add(USER);

  // ---- shikoyat: 3 ta — bot ichida yashiriladi, admin xabardor (kanaldagi post joyida)
  for (const uid of [USER, 6001, 6002]) {
    if (uid !== USER) await a.db.run("INSERT INTO seekers(user_id, regions, joined_at, v2) VALUES(?, 'namangan', 0, 1)", uid);
    await user(onMsg(uid, 9, `sh:${srcOnly}`));
  }
  const alert = tg.calls.filter((c) => c.token !== SEEK_TOKEN && c.method === "sendMessage" && /shikoyati/.test(c.text)).at(-1);
  assert.match(alert.text, /\(3 ta\)[\s\S]*avtomatik yashirildi/);
  await user(await onCard(a.db, USER, "rf"));
  await user(await onCard(a.db, USER, "fd"));
  assert.ok(!/Sotuvchi-kassir/.test(lastSeek(tg).text));
  // admin «hammasi joyida» — qaytadan ko'rinadi; «qora ro'yxat» — yashirin qoladi
  await admin(cbq(ADMIN, `cmp:ok:${srcOnly}`));
  assert.equal((await a.db.one("SELECT MIN(resolved) AS r FROM complaints WHERE post_id=?", srcOnly)).r, 1);
  await admin(cbq(ADMIN, `cmp:bl:${srcOnly}`));
  assert.ok(await a.db.one("SELECT 1 FROM blacklist WHERE value='912223344'"));
  assert.equal((await a.db.one("SELECT MIN(resolved) AS r FROM complaints WHERE post_id=?", srcOnly)).r, 2);

  // ---- admin statistikasi
  await admin(cbq(ADMIN, "sk"));
  assert.match(lastAdmin(tg).text, /Foydalanuvchilar: <b>3<\/b>[\s\S]*Qiziqishi aniqlanganlar[\s\S]*sotuv/);
  await admin(cbq(ADMIN, "skic"));
  assert.equal((await app()).db.get("seeker_instant_cap"), 5);

  // ---- sozlamalar: xabarlar avtomatik → kechqurun → o'chiq → avtomatik
  await user(await onCard(a.db, USER, "st"));
  assert.match(lastSeek(tg).text, /Sozlamalar[\s\S]*Namangan[\s\S]*sotuvc[\s\S]*avtomatik/);
  await user(await onCard(a.db, USER, "nt"));
  assert.equal((await a.db.one("SELECT mode FROM seekers WHERE user_id=?", USER)).mode, "daily");
  await user(await onCard(a.db, USER, "nt"));
  assert.equal((await a.db.one("SELECT active FROM seekers WHERE user_id=?", USER)).active, 0);
  await user(await onCard(a.db, USER, "nt"));
  assert.deepEqual({ ...(await a.db.one("SELECT active, mode FROM seekers WHERE user_id=?", USER)) }, { active: 1, mode: "auto" });

  // ---- rezyume: hammasi xabar ostidagi tugmalar bilan, yozilgan javoblar o'chiriladi
  await user(await onCard(a.db, USER, "rz"));
  await user(msg(USER, "Sotuvchi-konsultant"));
  assert.match(lastSeek(tg).text, /2\/5[\s\S]*Tajribangiz/);
  await user(await onCard(a.db, USER, "rze:2"));
  await user(await onCard(a.db, USER, "rzs:5000000"));
  await user(msg(USER, "Kosonsoyda yashayman"));
  await user(await onCard(a.db, USER, "rzph"));
  assert.match(lastSeek(tg).text, /Rezyumengiz[\s\S]*1–3 yil[\s\S]*5 000 000 so'm[\s\S]*Kosonsoy/);
  assert.equal(JSON.parse((await a.db.one("SELECT resume FROM seekers WHERE user_id=?", USER)).resume).salary, 5e6);

  // ---- ma'lumotlarni o'chirish
  await user(await onCard(a.db, USER, "dely"));
  assert.equal(await a.db.one("SELECT 1 FROM seekers WHERE user_id=?", USER), null);
});

test("joylashuv bo'yicha viloyat va eski foydalanuvchining pastki klaviaturasi olib tashlanadi", async () => {
  const { tg, app, a } = await setup();
  await a.db.set("seeker_token", SEEK_TOKEN);
  await a.db.set("seeker_require_sub", false);
  const user = async (u) => handleSeekerUpdate(await app(), u);
  const U2 = 7001;
  await addPost(a.db, { title: "Haydovchi", profession: "Haydovchi", region: "samarqand" });
  await user(msg(U2, "/start"));
  const kbMsg = seekerSent(tg).find((c) => c.reply_markup?.keyboard);
  assert.ok(kbMsg.reply_markup.keyboard[0][0].request_location);
  assert.match(lastSeek(tg).text, /Qaysi viloyatda/);
  assert.ok(buttons(lastSeek(tg)).some((b) => b.callback_data === "r1:samarqand"));
  // Samarqand shahri koordinatalari
  tg.clear();
  await user(msg(U2, undefined, { location: { latitude: 39.65, longitude: 66.96 } }));
  assert.equal((await a.db.one("SELECT regions FROM seekers WHERE user_id=?", U2)).regions, "samarqand");
  assert.ok(tg.calls.some((c) => c.token === SEEK_TOKEN && c.reply_markup?.remove_keyboard));
  assert.match(lastSeek(tg).text, /Viloyatingiz: <b>Samarqand<\/b>[\s\S]*Haydovchi/);
  // O'zbekistondan tashqarida — viloyat so'raladi
  await user(msg(7002, "/start"));
  await user(msg(7002, undefined, { location: { latitude: 55.75, longitude: 37.62 } }));
  assert.match(lastSeek(tg).text, /tashqarida/);

  // eski versiya foydalanuvchisi: pastki klaviatura bir marta olib tashlanadi, eski tugma matni ham ishlaydi
  await a.db.run("INSERT INTO seekers(user_id, regions, joined_at) VALUES(7003, 'samarqand', 0)");
  tg.clear();
  await user(msg(7003, "⚙️ Sozlamalar"));
  assert.ok(tg.calls.some((c) => c.reply_markup?.remove_keyboard));
  assert.match(lastSeek(tg).text, /Sozlamalar/);
  assert.equal((await a.db.one("SELECT v2 FROM seekers WHERE user_id=7003")).v2, 1);
  tg.clear();
  await user(msg(7003, "/start"));
  assert.ok(!tg.calls.some((c) => c.reply_markup?.remove_keyboard), "faqat bir marta");
});

test("kuniga 1 marta to'plam va kanallarda kunlik dayjest", async () => {
  const { tg, app, a } = await setup();
  await a.db.set("seeker_token", SEEK_TOKEN);
  await a.db.set("seeker_username", "bizdaish_ish_bot");
  tg.memberOf = { [NAMANGAN]: new Set([USER]) };
  const t = Math.floor(Date.now() / 1000);
  await a.db.run("INSERT INTO seekers(user_id, regions, keywords, mode, joined_at, last_seen, sub_ok_at, v2) VALUES(?, 'namangan', 'sotuvc', 'daily', ?, ?, ?, 1)", USER, t, t, t);
  // qiziqishi hali yo'q foydalanuvchi — viloyatning eng yaxshi bugungi vakansiyalari
  await a.db.run("INSERT INTO seekers(user_id, regions, mode, joined_at, last_seen, sub_ok_at, v2) VALUES(5002, 'namangan', 'auto', ?, ?, ?, 1)", t, t, t);
  tg.memberOf[NAMANGAN].add(5002);
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push(await addPost(a.db, { title: `Sotuvchi ${i}`, profession: "Sotuvchi", ago: 30 * 60, salary: (3 + i) * 1e6 }));
  for (const [i, id] of ids.entries()) await publish(a.db, id, NAMANGAN, 100 + i);
  try {
    // Toshkent 15:00 — to'plam vaqti emas
    const day = new Date(NOW()); day.setUTCHours(10, 0, 0, 0);
    Date.now = () => day.getTime();
    await a.db.run("UPDATE posts SET created_at=?", Math.floor(day.getTime() / 1000) - 1800);
    await a.db.run("UPDATE publications SET published_at=?", Math.floor(day.getTime() / 1000) - 600);
    let r = await new Seekers(await app()).tick(10);
    assert.equal(r.matched, 4);
    assert.equal(r.daily, 0);
    // 19:30 — to'plam yuboriladi
    Date.now = () => day.getTime() + 4.5 * 3600 * 1000;
    r = await new Seekers(await app()).tick(10);
    assert.equal(r.daily, 2);
    const sent = seekerSent(tg);
    const m = sent.filter((c) => c.chat_id === USER).at(-1);
    assert.match(m.text, /Bugun sizga mos 4 ta vakansiya/);
    const top = sent.filter((c) => c.chat_id === 5002).at(-1);
    assert.match(top.text, /Bugungi eng yaxshi vakansiyalar<\/b> — Namangan[\s\S]*👍[\s\S]*1️⃣ 💼 <b>Sotuvchi 3<\/b>/);
    assert.ok(buttons(m).some((b) => b.url === "https://t.me/bizdaish_namangan/103"));
    r = await new Seekers(await app()).tick(10);
    assert.equal(r.daily, 0, "kuniga bir marta");
    // 20:05 — kanalda dayjest (maosh bo'yicha tartiblangan), bot havolasi bilan
    Date.now = () => day.getTime() + 5.1 * 3600 * 1000;
    const ap = await app();
    await ap.jobs.channelDigests();
    const dg = tg.calls.filter((c) => c.method === "sendMessage" && c.chat_id === NAMANGAN).at(-1);
    assert.match(dg.text, /Bugungi eng yaxshi vakansiyalar[\s\S]*1\. <a href="https:\/\/t\.me\/bizdaish_namangan\/103">Sotuvchi 3<\/a>/);
    assert.match(dg.text, /@bizdaish_ish_bot/);
    assert.equal(buttons(dg)[0].url, "https://t.me/bizdaish_ish_bot?start=d");
    const n = tg.calls.filter((c) => c.method === "sendMessage" && c.chat_id === NAMANGAN).length;
    await (await app()).jobs.channelDigests();
    assert.equal(tg.calls.filter((c) => c.method === "sendMessage" && c.chat_id === NAMANGAN).length, n, "kanalga kuniga bir marta");
    // umumiy kanalda bugun 3 tadan kam post — dayjest chiqmaydi
    assert.ok(!tg.calls.some((c) => c.method === "sendMessage" && c.chat_id === GENERAL && /Bugungi eng yaxshi/.test(c.text)));
  } finally { Date.now = NOW; }
});

test("murojaat, maosh statistikasi, o'xshash vakansiyalar, foydali bo'lim, natijani so'rash", async () => {
  const { tg, app, a } = await setup();
  await a.db.set("seeker_token", SEEK_TOKEN);
  await a.db.set("seeker_username", "ish_bot");
  await a.db.set("seeker_require_sub", false);
  const user = async (u) => handleSeekerUpdate(await app(), u);
  const U = 6001;
  // 6 ta sotuvchi (maosh 3–8 mln) — statistika uchun
  const ids = [];
  for (const [i, sal] of [3e6, 4e6, 5e6, 5e6, 6e6, 8e6].entries()) {
    ids.push(await addPost(a.db, { title: "Sotuvchi", profession: "Sotuvchi", salary: sal, ago: 3600 * (i + 1), usernames: i === 5 ? ["hr_baraka", "kanal_bot"] : [] }));
  }
  assert.ok((await rebuildSalaryStats(a.db, 12800)) >= 2);
  const st = await a.db.one("SELECT * FROM salary_stats WHERE key=? AND region='namangan'", "sotuvc");
  assert.equal(st.n, 6);
  assert.equal(st.med, 5000000);

  await user(msg(U, "/start r_namangan"));
  let m = lastSeek(tg);
  // eng yangisi (3 mln) — o'rtachadan past; maosh qatori va murojaat tugmasi bor
  assert.match(m.text, /Namanganda odatda: <b>5 mln<\/b> \(4,3 mln–5,8 mln\) · bu e'londa 40% past/);
  assert.ok(buttons(m).some((b) => b.callback_data === `ap:${ids[0]}`));
  assert.ok(buttons(m).some((b) => b.callback_data === "mn"));

  // rezyumesiz murojaat: telefon, tayyor matn, rezyume taklifi
  await user(await onCard(a.db, U, `ap:${ids[0]}`));
  m = lastSeek(tg);
  assert.match(m.text, /Murojaat — Sotuvchi[\s\S]*Qo'ng'iroq qiling: <code>\+998 90 123 45 67<\/code>[\s\S]*Tayyor xabar[\s\S]*Rezyume to'ldirsangiz/);
  assert.ok(await a.db.one("SELECT 1 AS x FROM seek_apply WHERE user_id=? AND post_id=?", U, ids[0]));

  // rezyume bilan: Telegram havolasi tayyor matn (rezyume bilan) — bot nomlari olinmaydi
  await a.db.run("UPDATE seekers SET resume=?, first_name='Ali' WHERE user_id=?", JSON.stringify({ prof: "Sotuvchi", exp: "1–3 yil", salary: 5e6, phone: "+998901112233" }), U);
  await user(await onCard(a.db, U, `ap:${ids[5]}`));
  m = lastSeek(tg);
  const tgBtn = buttons(m).find((b) => b.url?.startsWith("https://t.me/hr_baraka?text="));
  assert.ok(tgBtn, "ish beruvchiga yozish tugmasi");
  assert.ok(!buttons(m).some((b) => /kanal_bot/.test(b.url || "")));
  assert.match(decodeURIComponent(tgBtn.url), /Ismim: Ali[\s\S]*Tajribam: 1–3 yil[\s\S]*Telefonim: \+998901112233/);

  // menyu → maoshlar → kasb bo'yicha
  await user(await onCard(a.db, U, "mn"));
  assert.match(lastSeek(tg).text, /Menyu/);
  await user(await onCard(a.db, U, "mx"));
  assert.match(lastSeek(tg).text, /Maoshlar — O'zbekiston[\s\S]*Sotuvchi: <b>5 mln<\/b>/);
  await user(await onCard(a.db, U, "mxq"));
  await user(msg(U, "sotuvchi"));
  assert.match(lastSeek(tg).text, /O'zbekiston bo'yicha: <b>5 mln<\/b>[\s\S]*Namangan: 5 mln/);

  // foydali: suhbat, kasb bo'yicha savollar (rezyumedagi kasbdan), rezyume matni
  await user(await onCard(a.db, U, "fy"));
  await user(await onCard(a.db, U, "ivt"));
  assert.match(lastSeek(tg).text, /Savdo, kassa — suhbatda so'raladigan savollar/);
  await user(await onCard(a.db, U, "fyk:sc"));
  assert.match(lastSeek(tg).text, /Firibgarlikdan saqlanish/);
  await user(await onCard(a.db, U, "rzt"));
  assert.match(lastSeek(tg).text, /REZYUME[\s\S]*Sotuvchi/);

  // 3 kundan keyin natija so'raladi; «bog'lanib bo'lmadi» → o'xshashlar
  await a.db.run("UPDATE seek_apply SET at=at-4*86400");
  const sk = new Seekers(await app());
  assert.equal(await sk.followUps(5), 1);
  m = lastSeek(tg);
  assert.match(m.text, /murojaat qilgandingiz/);
  const ask = buttons(m).find((b) => b.callback_data?.startsWith("ao:n:"));
  await user(onMsg(U, 777, ask.callback_data));
  assert.equal((await a.db.one("SELECT outcome FROM seek_apply WHERE user_id=? AND outcome IS NOT NULL", U)).outcome, "n");
  assert.equal(await sk.followUps(5), 0, "qayta so'ralmaydi");

  // yopilgan vakansiya xabari o'xshash ochiq vakansiyalar bilan almashtiriladi
  await a.db.run("INSERT INTO seek_match(user_id, post_id, at, sent, sent_at, msg_id) VALUES(?,?,?,1,?,321)", U, ids[1], 1, 1);
  await a.db.run("UPDATE posts SET status='closed' WHERE id=?", ids[1]);
  await sk.markClosed(5);
  m = tg.calls.filter((c) => c.method === "editMessageText" && c.message_id === 321).at(-1);
  assert.match(m.text, /yopildi[\s\S]*Shunga o'xshash ochiq vakansiyalar/);
  const sim = buttons(m).filter((b) => b.callback_data?.startsWith("v:"));
  assert.equal(sim.length, 3);
  assert.match(sim[0].text, /Sotuvchi · 8 mln/, "maoshi yuqorisi birinchi");
  await user(await onCard(a.db, U, `sim:${ids[1]}`));
  assert.match(lastSeek(tg).text, /Shunga o'xshash 5 ta ochiq vakansiya/);
});

test("do'st taklifi: obuna bo'lgach hisoblanadi, 3 tadan keyin bonus; haftalik TOP-10", async () => {
  const { tg, app, a } = await setup();
  await a.db.set("seeker_token", SEEK_TOKEN);
  await a.db.set("seeker_username", "ish_bot");
  const user = async (u) => handleSeekerUpdate(await app(), u);
  tg.memberOf = { [NAMANGAN]: new Set([7001]), [GENERAL]: new Set() };
  await user(msg(7001, "/start r_namangan"));
  await user(await onCard(a.db, 7001, "inv"));
  const inv = lastSeek(tg);
  assert.match(inv.text, /Do'stlarni taklif qilish[\s\S]*<code>https:\/\/t\.me\/ish_bot\?start=ref7001<\/code>/);
  assert.ok(buttons(inv).some((b) => b.url?.startsWith("https://t.me/share/url?url=")));

  // o'zini taklif qila olmaydi; do'st obuna bo'lmaguncha hisoblanmaydi
  for (const uid of [7002, 7003, 7004]) {
    await user(msg(uid, "/start ref7001"));
    assert.equal((await a.db.one("SELECT ref_by FROM seekers WHERE user_id=?", uid)).ref_by, 7001);
  }
  await user(msg(7005, "/start ref7005"));
  assert.equal((await a.db.one("SELECT ref_by FROM seekers WHERE user_id=7005")).ref_by, null);
  await user(msg(7002, "/start r_namangan"));
  assert.equal((await a.db.one("SELECT ref_n FROM seekers WHERE user_id=7001")).ref_n, 0, "obunasiz hisoblanmaydi");
  for (const uid of [7002, 7003, 7004]) {
    tg.memberOf[NAMANGAN].add(uid);
    await a.db.run("UPDATE seekers SET regions='namangan' WHERE user_id=?", uid);
    await user(await onCard(a.db, uid, "chk"));
  }
  await user(await onCard(a.db, 7002, "chk"));
  assert.equal((await a.db.one("SELECT ref_n FROM seekers WHERE user_id=7001")).ref_n, 3, "har do'st bir marta");
  const notes = tg.calls.filter((c) => c.token === SEEK_TOKEN && c.chat_id === 7001 && /do'stingiz qo'shildi/.test(c.text || ""));
  assert.equal(notes.length, 3);
  assert.match(notes.at(-1).text, /Jami: <b>3<\/b>[\s\S]*kuniga 2 tasi ko'proq/);

  // haftalik TOP-10: yakshanba 18:00 dan keyin, maoshli 5+ vakansiya bo'lsa
  const t = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 6; i++) {
    const id = await addPost(a.db, { title: `Ish ${i}`, profession: "Sotuvchi", salary: (i + 2) * 1e6 });
    await publish(a.db, id, NAMANGAN, 500 + i);
  }
  const real = Date.now;
  try {
    // yakshanba 19:00 Toshkent = 14:00 UTC (kun boshi publikatsiyalar 7 kun ichida bo'lishi uchun joriy hafta)
    const now0 = new Date(real());
    const daysToSun = (7 - ((now0.getUTCDay() + 6) % 7) - 1) % 7;
    Date.now = () => Date.UTC(now0.getUTCFullYear(), now0.getUTCMonth(), now0.getUTCDate() + daysToSun, 14, 0);
    await a.db.run("UPDATE publications SET published_at=?", Math.floor(Date.now() / 1000) - 3600);
    await a.db.set("seeker_token", null); // dayjest tugmasi asosiy bot orqali
    const b = await app();
    await b.db.set("seeker_username", "ish_bot");
    await b.jobs.weeklyTop();
    const m = tg.calls.filter((c) => c.chat_id === NAMANGAN && /Haftaning TOP-10/.test(c.text || "")).at(-1);
    assert.ok(m, "TOP-10 posti chiqdi");
    assert.match(m.text, /🥇 <a href="https:\/\/t\.me\/bizdaish_namangan\/505">Ish 5<\/a> — 7 mln/);
    await (await app()).jobs.weeklyTop();
    assert.equal(tg.calls.filter((c) => c.chat_id === NAMANGAN && /Haftaning TOP-10/.test(c.text || "")).length, 1, "haftada bir marta");
  } finally { Date.now = real; }
  void t;
});
