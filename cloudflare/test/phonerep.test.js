// Raqam obro'si, inline qidiruv, yaqin joy.
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp } from "../src/app.js";
import { handleUpdate } from "../src/admin/router.js";
import { handleSeekerUpdate } from "../src/seekerbot.js";
import { searchText } from "../src/stext.js";
import { cbq, makeEnv, msg } from "./helpers.js";

const SEEK = "987654321:AAseekerTokenForTestsOnly_1234567890";

async function setup() {
  const { env, tg, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  const a = await app();
  for (const [k, v] of [["admin_id", 777], ["seeker_token", SEEK], ["seeker_username", "ish_bot"], ["seeker_require_sub", false], ["ai_enabled", false]]) await a.db.set(k, v);
  return { env, tg, fetchImpl, app, a };
}
let n = 1;
async function post(db, { title = "Sotuvchi", region = "namangan", text, phone = "901234567", status = "queued", location }) {
  const t = Math.floor(Date.now() / 1000);
  const raw = text || `${title} kerak. Tel +998 ${phone}`;
  const d = { title, profession: title, phones: ["+998" + phone], usernames: [], location: location || "Namangan" };
  const r = await db.run("INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, data_json, phones_key, profession, stext, created_at) VALUES(1,?,?,?,?,?,?,?,?,?)",
    n++, region, status, raw, JSON.stringify(d), phone, title, searchText({ raw_text: raw }, d), t - 600);
  await db.run("INSERT OR IGNORE INTO post_phones(phone, post_id, created_at) VALUES(?,?,?)", phone, r.lastId, t);
  return r.lastId;
}

test("raqam obro'si: 2 ta firibgarlik → shubhali, yangi e'lon ushlanadi; admin qarori", async () => {
  const { tg, app, a } = await setup();
  const p1 = await post(a.db, { status: "new", text: "Ish bor, oldindan 200 ming to'lov qiling. Tel +998 90 123 45 67" });
  const p2 = await post(a.db, { status: "new", text: "Chet elda ish, depozit to'lang. Tel +998 90 123 45 67" });
  await a.processor.reject({ id: p1, raw_text: "x", phones_key: "901234567" }, "scam");
  assert.equal((await a.db.one("SELECT status FROM phone_rep WHERE phone='901234567'")).status, "");
  await a.processor.reject({ id: p2, raw_text: "x", phones_key: "" , }, "scam").catch(() => {});
  await a.processor.reject({ id: p2, raw_text: "tel +998 90 123 45 67" }, "scam");
  assert.equal((await a.db.one("SELECT status FROM phone_rep WHERE phone='901234567'")).status, "suspect");
  const alert = tg.calls.filter((c) => c.chat_id === 777 && /Shubhali raqam/.test(c.text || "")).at(-1);
  assert.ok(alert);
  assert.ok(alert.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === "pr:bl:901234567"));
  // shu raqamli yangi e'lon AI'gacha ushlanadi
  const p3 = await post(a.db, { status: "new", text: "Kassir kerak. Namangan. Oylik 4 mln. Tel +998 90 123 45 67. Ish vaqti 9-18." });
  await a.db.run("DELETE FROM post_phones WHERE post_id=?", p3);
  await (await app()).processor.processPending(10);
  assert.equal((await a.db.one("SELECT status FROM posts WHERE id=?", p3)).status, "hold");
  // botda ogohlantirish
  const p4 = await post(a.db, { title: "Ofitsiant" });
  const { vacancyCard } = await import("../src/seekers.js");
  const c = await vacancyCard(await app(), await a.db.one("SELECT * FROM posts WHERE id=?", p4), null, { mode: "notif" });
  assert.match(c.text, /shikoyatlar bor — ehtiyot bo'ling/);
  // admin: qora ro'yxat → ushlangan rad etiladi
  await handleUpdate(await app(), cbq(777, "pr:bl:901234567"));
  assert.equal((await a.db.one("SELECT status FROM posts WHERE id=?", p3)).status, "rejected");
  assert.ok(await a.db.one("SELECT 1 AS x FROM blacklist WHERE value='901234567'"));
});

test("inline qidiruv va bitta vakansiyani ulashish; yaqin joy", async () => {
  const { tg, app, a } = await setup();
  await a.db.set("seeker_webhook", { ok: true, inline: true, key: "x", checked: Math.floor(Date.now() / 1000) });
  const near = await post(a.db, { title: "Sotuvchi", region: "toshkent_sh", text: "Sotuvchi kerak Chilonzor tumani. Tel +998 93 111 22 33", phone: "931112233", location: "Chilonzor" });
  const far = await post(a.db, { title: "Sotuvchi-kassir", region: "toshkent_sh", text: "Sotuvchi kerak Sergeli tumani. Tel +998 93 111 22 44", phone: "931112244", location: "Sergeli" });
  await a.db.run("UPDATE posts SET created_at=created_at+100 WHERE id=?", far); // yangiroq
  const user = async (u) => handleSeekerUpdate(await app(), u);
  // inline: so'z bilan
  await user({ update_id: 1, inline_query: { id: "iq1", from: { id: 6100 }, query: "sotuvchi Toshkent", offset: "" } });
  let r = tg.calls.filter((c) => c.method === "answerInlineQuery").at(-1);
  assert.equal(r.results.length, 2);
  assert.match(r.results[0].input_message_content.message_text, /Sotuvchi/);
  assert.equal(r.results[0].reply_markup.inline_keyboard[0][0].url.startsWith("https://t.me/ish_bot?start=v"), true);
  // inline: bitta vakansiya
  await user({ update_id: 2, inline_query: { id: "iq2", from: { id: 6100 }, query: `v${near}`, offset: "" } });
  r = tg.calls.filter((c) => c.method === "answerInlineQuery").at(-1);
  assert.equal(r.results.length, 1);
  assert.equal(r.results[0].id, String(near));

  // yaqin joy: Chilonzor tanlangan — Chilonzordagi ish (eskiroq bo'lsa ham) birinchi, masofa ko'rinadi
  await user(msg(6200, "/start r_toshkent_sh"));
  const ui = (await a.db.one("SELECT ui_msg FROM seekers WHERE user_id=6200")).ui_msg;
  const card = (data) => ({ update_id: 3 + n++, callback_query: { id: "c" + n, from: { id: 6200 }, data, message: { message_id: ui, chat: { id: 6200, type: "private" }, text: "k" } } });
  await user(card("nr"));
  assert.match(tg.calls.filter((c) => c.token === SEEK && c.text).at(-1).text, /Qayerda ishlash qulay/);
  await user(card("nrs:chilonzor"));
  await user(card("fd"));
  const m = tg.calls.filter((c) => c.token === SEEK && /editMessageText|sendMessage/.test(c.method)).at(-1);
  assert.match(m.text, /Sizga yaqin<\/b> — Chilonzor[\s\S]*📍 Chilonzor/);
  // ulashish tugmasi — inline
  assert.ok(m.reply_markup.inline_keyboard.flat().some((b) => b.switch_inline_query === `v${near}`));
});
