// Ish beruvchilar: e'lon yuborish → admin tekshiruvi → AI → kanal → natija; pullik xizmatlar va brend paket.
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp } from "../src/app.js";
import { handleUpdate } from "../src/admin/router.js";
import { employerTick } from "../src/employer.js";
import { handleSeekerUpdate } from "../src/seekerbot.js";
import { Bot } from "../src/tg.js";
import { cbq, makeEnv, msg } from "./helpers.js";

const ADMIN = 777, EMP = 8001, SEEK_TOKEN = "987654321:AAseekerTokenForTestsOnly_1234567890";
const NAMANGAN = -1002, GENERAL = -1001;
const buttons = (m) => (m?.reply_markup?.inline_keyboard || []).flat();
let n = 1;
const card = (uid, data, mid = 1) => ({ update_id: 70000 + n, callback_query: { id: "e" + n++, from: { id: uid }, data, message: { message_id: mid, chat: { id: uid, type: "private" }, text: "k" } } });

test("ish beruvchi: e'lon → tekshiruv → kanal → natija; to'lov → xizmatlar; brend paket", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  const a = await app();
  for (const [k, v] of [["admin_id", ADMIN], ["general_channel_id", GENERAL], ["seeker_token", SEEK_TOKEN], ["seeker_username", "ish_bot"],
    ["seeker_require_sub", false], ["night_start", "00:00"], ["night_end", "00:00"], ["juma_enabled", false], ["ai_enabled", false], ["holidays_enabled", false]]) await a.db.set(k, v);
  const t = Math.floor(Date.now() / 1000);
  await a.db.batch([
    ["INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)", NAMANGAN, "bizdaish_namangan", "Bizda ish Namangan", t],
    ["INSERT INTO routes(region, channel_id) VALUES('namangan', ?)", NAMANGAN],
    ["INSERT INTO region_settings(region, active, to_general) VALUES('namangan', 1, 0)"],
  ]);
  const seeker = async (u) => handleSeekerUpdate(await app(), u);
  const admin = async (u) => handleUpdate(await app(), u);
  const toEmp = () => tg.calls.filter((c) => c.token === SEEK_TOKEN && c.chat_id === EMP && /sendMessage|editMessageText/.test(c.method)).at(-1);
  const toAdmin = () => tg.calls.filter((c) => c.token !== SEEK_TOKEN && c.chat_id === ADMIN && c.method === "sendMessage").at(-1);

  // kanaldagi «E'lon berish» havolasi to'g'ridan-to'g'ri bo'limni ochadi (viloyat so'ralmaydi)
  await seeker(msg(EMP, "/start e"));
  assert.match(toEmp().text, /Ish beruvchilar uchun[\s\S]*bepul/);
  assert.ok(!buttons(toEmp()).some((b) => b.callback_data === "emb"), "rekvizit yo'q — pullik xizmatlar ko'rinmaydi");
  await seeker(card(EMP, "emn"));
  await seeker(card(EMP, "emr:namangan"));
  await seeker(msg(EMP, "Sotuvchi kerak"));
  assert.match(toEmp().text, /juda qisqa/);
  await seeker(msg(EMP, "Sotuvchi kerak. Namangan shahri, Baraka do'koni. Oylik 5 mln so'm. Ish vaqti 9:00-18:00. Tajriba shart emas."));
  assert.match(toEmp().text, /Telefon raqami yoki Telegram/);
  await seeker(msg(EMP, "Sotuvchi kerak. Namangan shahri, Baraka do'koni. Oylik 5 mln so'm. Ish vaqti 9:00-18:00. Tel: +998 90 555 44 33"));
  assert.match(toEmp().text, /qabul qilindi! Tekshiruvdan so'ng/);
  assert.match(toAdmin().text, /Ish beruvchidan yangi vakansiya<\/b> #1 · Namangan[\s\S]*Baraka/);

  // admin tasdiqlaydi → odatdagi zanjir (bu testda AI o'chiq) → navbat → kanal
  await admin(cbq(ADMIN, "emj:ok:1"));
  let b = await app();
  await b.processor.processPending(10);
  const sb = new Bot(SEEK_TOKEN, fetchImpl);
  await employerTick(b, sb);
  assert.match(toEmp().text, /navbatga qo'yildi/);
  await (await app()).publisher.tick(5);
  await employerTick(await app(), sb);
  assert.match(toEmp().text, /kanalda chiqdi/);
  assert.ok(!buttons(toEmp()).some((x) => x.callback_data?.startsWith("eb:")), "rekvizit yo'q — xizmat taklif qilinmaydi");

  // rad etish: admin sabab tanlaydi, ish beruvchiga yoziladi
  await seeker(card(EMP, "emn"));
  await seeker(card(EMP, "emr:namangan"));
  await seeker(msg(EMP, "Ofitsiant kerak. Namangan, Chorsu kafe. Oylik 3 mln. Tel +998 91 222 11 00. Har kuni 10:00-22:00."));
  await admin(cbq(ADMIN, "emj:no:2"));
  await admin(cbq(ADMIN, "emj:nr:2:c"));
  assert.match(toEmp().text, /joylanmadi[\s\S]*aloqa/);

  // pullik xizmat: rekvizit → «Ko'proq nomzod» → to'plam → chek → admin tasdiqlaydi
  await (await app()).db.set("emp_pay_info", "Karta: 8600 0000 0000 0000 (Test)");
  // nomzodlar: mos qiziqishli, boshqa qiziqishli va qiziqishi aniqlanmagan
  const db = (await app()).db;
  for (const [uid, kw] of [[9001, "sotuvc"], [9002, "haydov"], [9003, ""]]) {
    await db.run("INSERT INTO seekers(user_id, regions, keywords, mode, v2, joined_at, last_seen) VALUES(?,?,?,'auto',1,?,?)", uid, "namangan", kw, t, t);
  }
  await seeker(card(EMP, "emv:1"));
  assert.match(toEmp().text, /kanalda[\s\S]*Kanalda ko'rishlar/);
  await seeker(card(EMP, "eb:1"));
  assert.match(toEmp().text, /To'plam[\s\S]*80 000 so'm/);
  await seeker(card(EMP, "ebo:1:all"));
  assert.match(toEmp().text, /Buyurtma #1[\s\S]*80 000 so'm[\s\S]*8600 0000/);
  await seeker(msg(EMP, "mana"));
  assert.match(toEmp().text, /rasmini/);
  await seeker({ update_id: 1, message: { message_id: 50, from: { id: EMP }, chat: { id: EMP, type: "private" }, date: 0, photo: [{ file_id: "SMALL" }, { file_id: "CHEK1" }] } });
  assert.match(toEmp().text, /Chek qabul qilindi/);
  const rc = tg.calls.filter((c) => c.method === "sendPhoto" && c.token === SEEK_TOKEN).at(-1);
  assert.equal(rc.photo, "CHEK1");
  assert.equal(rc.chat_id, ADMIN);
  // admin chek ostidagi tugmani bosadi (ish izlovchilar botida)
  await seeker(card(ADMIN, "pay:ok:1", 99));
  assert.match(toEmp().text, /To'lov tasdiqlandi[\s\S]*Shoshilinch[\s\S]*tepaga qadaldi[\s\S]*Mos nomzodlarga/);
  assert.ok(tg.calls.some((c) => c.method === "pinChatMessage" && c.chat_id === NAMANGAN));
  const edited = tg.calls.filter((c) => c.method === "editMessageText" && c.chat_id === NAMANGAN).at(-1);
  assert.match(edited.text, /^🔥 <b>SHOSHILINCH!<\/b>/);
  // nomzodlarga: mos qiziqishli va qiziqishi yo'q oladi, boshqa kasbga qiziquvchi olmaydi
  await employerTick(await app(), sb);
  const got = new Set(tg.calls.filter((c) => c.token === SEEK_TOKEN && /Ish beruvchidan taklif/.test(c.text || "")).map((c) => c.chat_id));
  assert.deepEqual([...got].sort(), [9001, 9003]);
  assert.match(toEmp().text, /2<\/b> ta mos ish izlovchiga yuborildi/);
  // 24 soatdan keyin pin olinadi
  await db.run("UPDATE orders SET unpin_at=1 WHERE id=1");
  await employerTick(await app(), sb);
  assert.ok(tg.calls.some((c) => c.method === "unpinChatMessage"));
  assert.equal((await db.one("SELECT status FROM orders WHERE id=1")).status, "done");

  // brend paket: korxona nomi → chek → admin paneldan tasdiq → keyingi e'lon navbatsiz va belgili
  await seeker(card(EMP, "emb"));
  await seeker(card(EMP, "ebo:0:brand"));
  await seeker(msg(EMP, "Baraka Market"));
  assert.match(toEmp().text, /Brend paket[\s\S]*300 000 so'm/);
  await seeker({ update_id: 2, message: { message_id: 51, from: { id: EMP }, chat: { id: EMP, type: "private" }, date: 0, photo: [{ file_id: "CHEK2" }] } });
  await admin(cbq(ADMIN, "epp"));
  assert.match(tg.calls.filter((c) => c.chat_id === ADMIN && c.token !== SEEK_TOKEN).at(-1).text, /#2 · ⭐ Brend paket · <b>300 000 so'm/);
  await admin(cbq(ADMIN, "epo:ok:2"));
  assert.match(toEmp().text, /Brend paket yoqildi/);
  await seeker(card(EMP, "emn"));
  await seeker(card(EMP, "emr:namangan"));
  await seeker(msg(EMP, "Kassir kerak. Namangan, Baraka Market. Oylik 4 mln so'm. Tel +998 93 777 66 55. Ish vaqti 8:00-17:00."));
  assert.match(toEmp().text, /brend paket — navbatsiz/);
  b = await app();
  await b.processor.processPending(10);
  const p = await b.db.one("SELECT data_json FROM posts WHERE source_id=0 AND source_msg_id=3");
  assert.equal(JSON.parse(p.data_json).verified, "Baraka Market");
  const e = await b.db.one("SELECT * FROM employers WHERE user_id=?", EMP);
  assert.equal(e.quota_jobs, 14);

  // admin panel bo'limi
  await admin(cbq(ADMIN, "ep"));
  assert.match(tg.calls.filter((c) => c.chat_id === ADMIN && c.token !== SEEK_TOKEN).at(-1).text, /Ish beruvchilar[\s\S]*brend paket: 1[\s\S]*tushum: <b>380 000 so'm[\s\S]*start=e/);
});

test("reklama botdan: kanal → vaqt → pin → post → halollik → chek → admin → rejalashtiriladi → chiqadi → hisobot", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  const a = await app();
  for (const [k, v] of [["admin_id", ADMIN], ["seeker_token", SEEK_TOKEN], ["seeker_username", "ish_bot"], ["seeker_require_sub", false],
    ["night_start", "00:00"], ["night_end", "00:00"], ["juma_enabled", false], ["ai_enabled", false], ["holidays_enabled", false],
    ["ad_price_per_1000", 20000], ["emp_pay_info", "Karta: test"]]) await a.db.set(k, v);
  const t = Math.floor(Date.now() / 1000);
  await a.db.run("INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)", NAMANGAN, "bizdaish_namangan", "Bizda ish Namangan", t);
  await a.db.set("own_subs", { "2026-12-01": { [NAMANGAN]: 5000 } });
  const seeker = async (u) => handleSeekerUpdate(await app(), u);
  const U = 8101;
  const last = () => tg.calls.filter((c) => c.token === SEEK_TOKEN && c.chat_id === U && c.text).at(-1);
  await seeker(msg(U, "/start e"));
  await seeker(card(U, "mn"));
  assert.ok(buttons(last()).some((b) => b.callback_data === "rk0"), "menyuda reklama");
  await seeker(card(U, "rk0"));
  assert.match(last().text, /Bizda ish Namangan — 5 000 obunachi, 100 000 so'm/);
  await seeker(card(U, "rkn"));
  await seeker(card(U, `rkc:${NAMANGAN}`));
  await seeker(card(U, "rkt"));
  const slot = buttons(last()).find((b) => b.callback_data?.startsWith("rks:")).callback_data;
  await seeker(card(U, slot));
  await seeker(card(U, "rkp:24"));
  await seeker(msg(U, "Kazino va tikish — katta yutuq!"));
  assert.match(last().text, /qoidalarimizga mos kelmadi|halollik/);
  await seeker(msg(U, "Baraka Market — yangi filial ochildi! Chegirmalar 20%. Manzil: Namangan, Chorsu."));
  assert.match(last().text, /Tekshiring[\s\S]*Narx: <b>150 000 so'm/);
  await seeker(card(U, "rky"));
  assert.match(last().text, /Buyurtma #1[\s\S]*Karta: test/);
  await seeker({ update_id: 9, message: { message_id: 60, from: { id: U }, chat: { id: U, type: "private" }, date: 0, photo: [{ file_id: "CHEKAD" }] } });
  // admin chek bilan birga reklama postining o'zini ham ko'radi
  assert.ok(tg.calls.some((c) => c.token === SEEK_TOKEN && c.chat_id === ADMIN && /Baraka Market — yangi filial/.test(c.text || "")));
  await seeker(card(ADMIN, "pay:ok:1", 99));
  assert.match(last().text, /reklama .* da chiqadi/);
  const ad = await a.db.one("SELECT * FROM ads");
  assert.equal(ad.pin_hours, 24);
  assert.equal(JSON.parse(ad.channels_json)[0], NAMANGAN);
  // vaqti keldi — chiqadi, reklamachiga havola, 24 soatdan keyin hisobot
  await a.db.run("UPDATE ads SET start_at=?", t - 60);
  const b = await app();
  await b.jobs.ads();
  assert.ok(tg.calls.some((c) => c.method === "copyMessage" && c.chat_id === NAMANGAN));
  await employerTick(await app(), new Bot(SEEK_TOKEN, fetchImpl));
  assert.match(last().text, /Reklamangiz chiqdi/);
  await a.db.run("UPDATE ads SET start_at=?", t - 25 * 3600);
  await employerTick(await app(), new Bot(SEEK_TOKEN, fetchImpl));
  assert.match(last().text, /Reklamangiz natijasi/);
});
