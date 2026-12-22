// Pullik e'lon, nomzodlar (rezyume yuborish), rezyumelar bazasi (ikki tomonlama rozilik), «xodim topdingizmi?».
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp } from "../src/app.js";
import { handleUpdate } from "../src/admin/router.js";
import { employerTick } from "../src/employer.js";
import { handleSeekerUpdate } from "../src/seekerbot.js";
import { foundTick } from "../src/talent.js";
import { Bot } from "../src/tg.js";
import { cbq, makeEnv, msg } from "./helpers.js";

const ADMIN = 777, EMP = 8201, SK = 8301, SK2 = 8302, SEEK = "987654321:AAseekerTokenForTestsOnly_1234567890", NAM = -1002;
let n = 1;
const card = (uid, data, mid = 1) => ({ update_id: 60000 + n, callback_query: { id: "t" + n++, from: { id: uid }, data, message: { message_id: mid, chat: { id: uid, type: "private" }, text: "k" } } });
const btns = (m) => (m?.reply_markup?.inline_keyboard || []).flat();

test("pullik e'lon → nomzod rezyumesi → rezyumelar bazasi → xodim topildi", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  const a = await app();
  for (const [k, v] of [["admin_id", ADMIN], ["seeker_token", SEEK], ["seeker_username", "ish_bot"], ["seeker_require_sub", false], ["night_start", "00:00"],
    ["night_end", "00:00"], ["juma_enabled", false], ["ai_enabled", false], ["holidays_enabled", false], ["emp_pay_info", "Karta: test"]]) await a.db.set(k, v);
  const t = Math.floor(Date.now() / 1000);
  await a.db.batch([["INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)", NAM, "bizdaish_namangan", "Bizda ish Namangan", t],
    ["INSERT INTO routes(region, channel_id) VALUES('namangan', ?)", NAM], ["INSERT INTO region_settings(region, active, to_general) VALUES('namangan', 1, 0)"]]);
  const seeker = async (u) => handleSeekerUpdate(await app(), u);
  const to = (uid) => tg.calls.filter((c) => c.token === SEEK && c.chat_id === uid && c.text).at(-1);

  // 1) e'lon berish pullik: chek → admin tasdig'i bilan birga joylanadi
  await seeker(msg(EMP, "/start e"));
  assert.match(to(EMP).text, /30 000 so'm[\s\S]*Nomzodlar[\s\S]*bepul[\s\S]*Rezyumelar bazasi/);
  await seeker(card(EMP, "emn"));
  await seeker(card(EMP, "emr:namangan"));
  await seeker(msg(EMP, "Sotuvchi kerak. Namangan, Baraka Market. Oylik 5 mln so'm. Ish vaqti 9:00-18:00. Tel: +998 90 555 44 33"));
  assert.match(to(EMP).text, /Vakansiya joylash<\/b> — buyurtma #1[\s\S]*30 000 so'm[\s\S]*Karta: test/);
  assert.equal((await a.db.one("SELECT status FROM emp_jobs WHERE id=1")).status, "unpaid");
  await seeker({ update_id: 5, message: { message_id: 70, from: { id: EMP }, chat: { id: EMP, type: "private" }, date: 0, photo: [{ file_id: "CHEKP" }] } });
  assert.ok(tg.calls.some((c) => c.token === SEEK && c.chat_id === ADMIN && /To'lovli vakansiya[\s\S]*Baraka Market/.test(c.text || "")), "admin e'lon matnini ko'radi");
  await handleUpdate(await app(), cbq(ADMIN, "epo:ok:1"));
  assert.match(to(EMP).text, /To'lov tasdiqlandi<\/b> — e'loningiz tekshiruvga tushdi/);
  await (await app()).processor.processPending(10);
  await (await app()).publisher.tick(5);
  const sb = new Bot(SEEK, fetchImpl);
  await employerTick(await app(), sb);
  await employerTick(await app(), sb);
  assert.match(to(EMP).text, /kanalda chiqdi/);
  const postId = (await a.db.one("SELECT post_id FROM emp_jobs WHERE id=1")).post_id;

  // 2) ish izlovchi murojaatda rezyumesini yuboradi → ish beruvchi «suhbatga chaqiradi» → izlovchiga aloqa
  await seeker(msg(SK, "/start r_namangan"));
  await a.db.run("UPDATE seekers SET resume=?, first_name='Ali', username='ali_uz' WHERE user_id=?", JSON.stringify({ prof: "Sotuvchi", exp: "1–3 yil", salary: 5e6, phone: "+998901112233", about: "Chust tumani" }), SK);
  await seeker(card(SK, `ap:${postId}`));
  assert.ok(btns(to(SK)).some((b) => b.callback_data === `apr:${postId}`), "rezyume yuborish tugmasi");
  await seeker(card(SK, `apr:${postId}`));
  const cand = to(EMP);
  assert.match(cand.text, /Yangi nomzod[\s\S]*Sotuvchi[\s\S]*@ali_uz[\s\S]*\+998901112233/);
  await seeker(card(EMP, `cn:y:${postId}:${SK}`));
  assert.match(to(SK).text, /suhbatga chaqirmoqda[\s\S]*\+998 90 555 44 33/);
  await seeker(card(EMP, "emc:1"));
  assert.match(to(EMP).text, /Nomzodlar[\s\S]*✅ <b>Sotuvchi/);

  // 3) rezyumelar bazasi: telefon ko'rinmaydi, taklif → rozilik → kontakt
  await seeker(msg(SK2, "/start r_namangan"));
  await a.db.run("UPDATE seekers SET resume=?, first_name='Vali' WHERE user_id=?", JSON.stringify({ prof: "Kassir-sotuvchi", exp: "Tajribasiz", phone: "+998935556677" }), SK2);
  await seeker(card(SK2, "rz0"));
  await seeker(card(SK2, "rzo"));
  assert.equal((await a.db.one("SELECT cv_open FROM seekers WHERE user_id=?", SK2)).cv_open, 1);
  await seeker(card(EMP, "cvb"));
  assert.match(to(EMP).text, /Bazada: <b>1<\/b>/);
  await seeker(msg(EMP, "sotuvchi"));
  const res = to(EMP);
  assert.match(res.text, /Topildi: 1[\s\S]*Kassir-sotuvchi/);
  assert.ok(!/935556677/.test(res.text), "telefon ko'rinmaydi");
  await seeker(card(EMP, `cvi:${SK2}`));
  assert.match(to(SK2).text, /sizni ishga taklif qilmoqda/);
  await seeker(card(EMP, `cvi:${SK2}`));
  assert.equal((await a.db.one("SELECT COUNT(*) AS c FROM cv_invites")).c, 1, "bir nomzodga bir marta");
  const inv = btns(to(SK2)).find((b) => b.callback_data?.startsWith("ci:y:")).callback_data;
  await seeker(card(SK2, inv));
  assert.match(to(EMP).text, /Nomzod taklifingizga rozi[\s\S]*\+998935556677/);

  // 4) 5 kundan keyin: «xodim topdingizmi?» → topdim → kanalda «Xodim topildi»
  await a.db.run("UPDATE publications SET published_at=? WHERE post_id=?", t - 6 * 86400, postId);
  assert.equal(await foundTick(await app()), 1);
  assert.match(to(EMP).text, /xodim topdingizmi/);
  await seeker(card(EMP, "ef:y:1"));
  assert.match(to(EMP).text, /Xodim topildi/);
  const ed = tg.calls.filter((c) => c.chat_id === NAM && /editMessage/.test(c.method)).at(-1);
  assert.match(ed.text || ed.caption, /XODIM TOPILDI/);
  assert.equal((await a.db.one("SELECT status FROM posts WHERE id=?", postId)).status, "closed");
  assert.equal(await foundTick(await app()), 0, "bir marta so'raladi");
});
