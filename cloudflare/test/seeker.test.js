// Ish izlovchilar boti: ulash, ro'yxatdan o'tish, majburiy obuna, qidiruv, xabarlar, yopilgan vakansiya, shikoyat, dayjestlar.
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp } from "../src/app.js";
import { handleUpdate } from "../src/admin/router.js";
import { handleSeekerUpdate, parseMoney } from "../src/seekerbot.js";
import { norm, parseQuery, Seekers } from "../src/seekers.js";
import { searchText } from "../src/stext.js";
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
async function addPost(db, { title, profession, region = "namangan", status = "queued", ago = 3600, phone = "+998 90 123 45 67", salary = 5000000, text }) {
  const t = Math.floor(Date.now() / 1000);
  const data = { title, profession, employer: "Baraka", location: "Namangan shahri", salary_text: `${salary / 1e6} mln so'm`, salary_min: salary, salary_max: salary,
    salary_currency: "UZS", salary_period: "month", phones: [phone], usernames: [], links: [], requirements: ["Tajriba"], benefits: [], language: "uz" };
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

test("ish izlovchilar boti: ulash → ro'yxatdan o'tish → obuna → qidiruv → xabar → yopildi → shikoyat", async () => {
  const { tg, app, a } = await setup();
  const admin = async (u) => handleUpdate(await app(), u);
  const user = async (u) => handleSeekerUpdate(await app(), u);

  // ---- admin tokenni kiritadi: xabar o'chiriladi, webhook va buyruqlar o'rnatiladi
  await admin(cbq(ADMIN, "sk"));
  assert.match(lastAdmin(tg).text, /Bot hali ulanmagan/);
  await admin(cbq(ADMIN, "skt"));
  await admin(msg(ADMIN, a.env.BOT_TOKEN));
  assert.match(tg.last("sendMessage").text, /asosiy botning tokeni/);
  await admin(msg(ADMIN, SEEK_TOKEN));
  const wh = tg.calls.filter((c) => c.method === "setWebhook" && c.token === SEEK_TOKEN).at(-1);
  assert.equal(wh.url, "https://bizdaish.example.workers.dev/seeker");
  assert.ok(tg.calls.some((c) => c.method === "setMyCommands" && c.token === SEEK_TOKEN));
  assert.ok(tg.calls.some((c) => c.method === "deleteMessage"));
  assert.equal((await app()).db.get("seeker_token"), SEEK_TOKEN);

  // vakansiyalar: biri kanalimizda joylangan, biri faqat manbada, biri boshqa kasb, biri rad etilgan (xarom)
  const pubId = await addPost(a.db, { title: "Sotuvchi", profession: "Sotuvchi" });
  await publish(a.db, pubId, NAMANGAN, 55);
  const srcOnly = await addPost(a.db, { title: "Sotuvchi-kassir", profession: "Sotuvchi", phone: "+998 91 222 33 44", ago: 7200 });
  await addPost(a.db, { title: "Oshpaz", profession: "Oshpaz" });
  await addPost(a.db, { title: "Sotuvchi (bar)", profession: "Sotuvchi", status: "rejected" });

  // ---- foydalanuvchi: /start → viloyat → obuna talab qilinadi
  await user(msg(USER, "/start"));
  assert.match(lastSeek(tg).text, /Qaysi viloyatda/);
  await user(cbq(USER, "rgok:1"));
  assert.ok(tg.calls.some((c) => c.method === "answerCallbackQuery" && /Kamida bitta/.test(c.text || "")));
  await user(cbq(USER, "rgt:namangan"));
  assert.match(lastSeek(tg).text, /Tanlangan: Namangan/);
  tg.memberOf = { [NAMANGAN]: new Set() };
  await user(cbq(USER, "rgok:1"));
  assert.match(lastSeek(tg).text, /kanalimizga obuna bo'ling/);
  assert.ok(buttons(lastSeek(tg)).some((b) => b.url === "https://t.me/bizdaish_namangan"));
  await user(cbq(USER, "chk:1"));
  assert.ok(tg.calls.some((c) => c.method === "answerCallbackQuery" && /Hali obuna bo'lmagansiz/.test(c.text || "")));
  tg.memberOf[NAMANGAN].add(USER);
  await user(cbq(USER, "chk:1"));
  assert.match(lastSeek(tg).text, /Qaysi kasb/);
  await user(cbq(USER, "kww"));
  await user(msg(USER, "sotuvchi"));
  assert.match(lastSeek(tg).text, /Siz yozgan so'zlar: sotuvc|Qaysi kasb/);
  await user(cbq(USER, "kwok:1"));
  assert.match(lastSeek(tg).text, /qanday yuboray/);
  await user(cbq(USER, "md:instant:1"));
  assert.match(lastSeek(tg).text, /Tayyor![\s\S]*Namangan[\s\S]*sotuvc/);

  // ---- qidiruv: kanalimizdagi — kanalga havola, faqat manbadagi — botda ochiladi, xarom chiqmaydi
  await user(msg(USER, "sotuvchi"));
  let m = lastSeek(tg);
  assert.match(m.text, /1️⃣ 💼 <b>Sotuvchi<\/b>[\s\S]*2️⃣ 💼 <b>Sotuvchi-kassir/);
  assert.doesNotMatch(m.text, /bar\)/);
  assert.doesNotMatch(m.text, /Oshpaz/);
  const bs = buttons(m);
  assert.ok(bs.some((b) => b.url === "https://t.me/bizdaish_namangan/55"));
  assert.ok(bs.some((b) => b.callback_data === `v:${srcOnly}`));
  await user(cbq(USER, `v:${srcOnly}`));
  m = lastSeek(tg);
  assert.match(m.text, /Sotuvchi-kassir[\s\S]*\+998 91 222 33 44[\s\S]*firibgarlik/);
  assert.ok(buttons(m).some((b) => b.callback_data === `sh:${srcOnly}`));
  // kirillcha yozsa ham topiladi
  await user(msg(USER, "Сотувчи"));
  assert.match(lastSeek(tg).text, /Sotuvchi-kassir/);
  assert.equal((await a.db.one("SELECT n FROM seek_queries WHERE q='sotuvc'")).n, 2);

  // ---- yangi mos vakansiya → darhol xabar (15 daqiqadan keyin), boshqa kasb — yo'q
  await a.db.set("seek_cursor", srcOnly + 10);
  const fresh = await addPost(a.db, { title: "Sotuvchi-konsultant", profession: "Sotuvchi", ago: 20 * 60, phone: "+998 93 777 66 55" });
  await addPost(a.db, { title: "Haydovchi", profession: "Haydovchi", ago: 20 * 60 });
  await a.db.set("seek_cursor", fresh - 1);
  const before = seekerSent(tg).length;
  let r = await new Seekers(await app()).tick(10);
  assert.equal(r.matched, 1);
  assert.equal(r.instant, 1);
  assert.equal(seekerSent(tg).length, before + 1);
  m = lastSeek(tg);
  assert.equal(m.chat_id, USER);
  assert.match(m.text, /Sotuvchi-konsultant[\s\S]*\+998 93 777 66 55/);
  r = await new Seekers(await app()).tick(10);
  assert.equal(r.instant, 0, "ikkinchi marta yuborilmaydi");

  // ---- vakansiya yopildi → xabar tahrirlanadi
  await a.db.run("UPDATE posts SET status='closed' WHERE id=?", fresh);
  r = await new Seekers(await app()).tick(10);
  assert.equal(r.closed, 1);
  m = tg.calls.filter((c) => c.method === "editMessageText" && c.token === SEEK_TOKEN).at(-1);
  assert.match(m.text, /YOPILDI/);
  assert.doesNotMatch(m.text, /777 66 55/);

  // ---- foydalanuvchi kanaldan chiqdi → xabarlar to'xtaydi, bitta eslatma
  tg.memberOf[NAMANGAN].delete(USER);
  await a.db.run("UPDATE seekers SET sub_ok_at=NULL");
  const p2 = await addPost(a.db, { title: "Sotuvchi 2", profession: "Sotuvchi", ago: 20 * 60 });
  await a.db.set("seek_cursor", p2 - 1);
  r = await new Seekers(await app()).tick(10);
  assert.equal(r.instant, 0);
  assert.match(lastSeek(tg).text, /kanalimizdan chiqib ketgansiz/);
  tg.memberOf[NAMANGAN].add(USER);

  // ---- shikoyat → adminga tugmalar bilan; admin raqamni qora ro'yxatga qo'shadi
  await user(cbq(USER, `sh:${srcOnly}`));
  const toAdmin = tg.calls.filter((c) => c.method === "sendMessage" && c.chat_id === ADMIN && c.token !== SEEK_TOKEN).at(-1);
  assert.match(toAdmin.text, /Ish izlovchi shikoyati[\s\S]*Sotuvchi-kassir/);
  await user(cbq(USER, `sh:${srcOnly}`)); // ikkinchi marta — hisobga olinmaydi
  assert.equal((await a.db.one("SELECT COUNT(*) AS c FROM complaints")).c, 1);
  await admin(cbq(ADMIN, `cmp:bl:${srcOnly}`));
  assert.ok(await a.db.one("SELECT 1 FROM blacklist WHERE value='912223344'"));

  // ---- admin panelida statistika
  await admin(cbq(ADMIN, "sk"));
  assert.match(lastAdmin(tg).text, /Foydalanuvchilar: <b>1<\/b>[\s\S]*sotuvc — 2/);

  // ---- rezyume (ixtiyoriy)
  await user(cbq(USER, "rz"));
  await user(msg(USER, "Sotuvchi-konsultant"));
  await user(cbq(USER, "rze:2"));
  await user(msg(USER, "5 mln"));
  await user(msg(USER, "Kosonsoyda yashayman"));
  await user(msg(USER, "⏭ O'tkazib yuborish"));
  assert.match(lastSeek(tg).text, /Rezyumengiz[\s\S]*1–3 yil[\s\S]*5 000 000 so'm/);
  const rz = JSON.parse((await a.db.one("SELECT resume FROM seekers WHERE user_id=?", USER)).resume);
  assert.equal(rz.salary, 5e6);

  // ---- ma'lumotlarni o'chirish
  await user(cbq(USER, "dely"));
  assert.equal(await a.db.one("SELECT 1 FROM seekers WHERE user_id=?", USER), null);
});

test("kuniga 1 marta to'plam va kanallarda kunlik dayjest", async () => {
  const { tg, app, a } = await setup();
  await a.db.set("seeker_token", SEEK_TOKEN);
  await a.db.set("seeker_username", "bizdaish_ish_bot");
  tg.memberOf = { [NAMANGAN]: new Set([USER]) };
  const t = Math.floor(Date.now() / 1000);
  await a.db.run("INSERT INTO seekers(user_id, regions, keywords, mode, joined_at, sub_ok_at) VALUES(?, 'namangan', 'sotuvc', 'daily', ?, ?)", USER, t, t);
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
    assert.equal(r.daily, 1);
    const m = lastSeek(tg);
    assert.match(m.text, /Bugun sizga mos 4 ta vakansiya/);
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
