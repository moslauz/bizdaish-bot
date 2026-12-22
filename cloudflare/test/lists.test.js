// Kun yakuni ro'yxatlari va avtomatik kunlik limit.
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp } from "../src/app.js";
import { autoLimits, buildLists, dailyLists } from "../src/lists.js";
import { makeEnv } from "./helpers.js";

const GEN = -1001, NAM = -1002;

async function setup() {
  const { env, tg, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  for (const [k, v] of [["admin_id", 777], ["general_channel_id", GEN], ["seeker_username", "ish_bot"], ["seeker_token", "1:x"], ["night_start", "00:00"], ["night_end", "00:00"], ["juma_enabled", false], ["holidays_enabled", false], ["day_lists_time", "00:00"]]) await a.db.set(k, v);
  const t = Math.floor(Date.now() / 1000);
  await a.db.batch([["INSERT INTO routes(region, channel_id) VALUES('namangan', ?)", NAM],
    ["INSERT INTO channels(chat_id, username, title, daily_limit, added_at) VALUES(?,?,?,?,?)", GEN, "bizdaish_uz", "Umumiy", 10, t],
    ["INSERT INTO channels(chat_id, username, title, daily_limit, added_at) VALUES(?,?,?,?,?)", NAM, "bizdaish_nam", "Namangan", 10, t]]);
  return { env, tg, fetchImpl, a, t };
}

test("kun yakuni: navbatdagi hamma vakansiya 20 talik ro'yxatlarda, umumiy kanalda faqat viloyat kanaliga tushmaganlar", async () => {
  const { tg, a, t } = await setup();
  const add = async (region, title, chans) => {
    const r = await a.db.run("INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, data_json, created_at) VALUES(1,?,?,'queued','x',?,?)",
      Math.random() * 1e9 | 0, region, JSON.stringify({ title, salary_text: "5 mln", location: region }), t - 600);
    for (const ch of chans) await a.db.run("INSERT INTO queue(post_id, channel_id, priority, created_at) VALUES(?,?,1,?)", r.lastId, ch, t);
    return r.lastId;
  };
  for (let i = 0; i < 45; i++) await add("namangan", `Nam ${i}`, [NAM, GEN]);
  const only = await add("butun", "Masofaviy operator", [GEN]);
  await add("andijon", "Andijon oshpaz", [GEN]);
  const sent = await dailyLists(a.jobs);
  const toNam = tg.calls.filter((c) => c.chat_id === NAM && c.method === "sendMessage");
  assert.equal(toNam.length, 3, "45 ta → 3 ta ro'yxat");
  assert.match(toNam[0].text, /Kun yakuni: yana 45 ta vakansiya<\/b> \(1\/3\)[\s\S]*<a href="https:\/\/t\.me\/ish_bot\?start=v\d+">Nam/);
  const toGen = tg.calls.filter((c) => c.chat_id === GEN && c.method === "sendMessage");
  assert.equal(toGen.length, 1);
  assert.match(toGen[0].text, /yana 2 ta vakansiya[\s\S]*📍 <b>Andijon[\s\S]*📍 <b>🌐 Butun O'zbekiston<\/b>[\s\S]*Masofaviy operator/);
  assert.ok(!/Nam 1/.test(toGen[0].text), "viloyat kanalidagi e'lonlar umumiyda takrorlanmaydi");
  assert.equal(sent, 4);
  assert.equal((await a.db.one("SELECT COUNT(*) AS c FROM queue")).c, 45, "umumiy kanal navbatidagi viloyat e'lonlari qoladi (ular viloyat ro'yxatida chiqdi)");
  assert.equal((await a.db.one("SELECT status FROM posts WHERE id=?", only)).status, "expired", "ro'yxatda chiqdi, botda ko'rinadi");
  await dailyLists(a.jobs);
  assert.equal(tg.calls.filter((c) => c.chat_id === NAM && c.method === "sendMessage").length, 3, "kuniga bir marta");
});

test("ro'yxat sig'imi: 5 tadan ko'p bo'lsa — botga yo'llanadi", () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ id: i + 1, region: "namangan", data_json: JSON.stringify({ title: "Ish " + i }) }));
  const r = buildLists("ish_bot", rows, { maxLists: 5 });
  assert.equal(r.texts.length, 5);
  assert.equal(r.more, 30);
  assert.match(r.texts[4], /Yana <b>30<\/b> ta vakansiya — botda qidiring: @ish_bot/);
});

test("avto-limit: ko'rishlar tushmasa va vakansiya ortsa +2, tushsa −2 (admin qiymatidan past emas)", async () => {
  const { a, t } = await setup();
  const real = Date.now;
  try {
    const d0 = new Date(real());
    const toMon = (7 - ((d0.getUTCDay() + 6) % 7)) % 7;
    Date.now = () => Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate() + toMon, 5, 0); // dushanba 10:00
    const n0 = Math.floor(Date.now() / 1000);
    const stmts = [];
    for (let i = 0; i < 25; i++) {
      stmts.push(["INSERT INTO publications(post_id, channel_id, message_id, published_at, views) VALUES(1,?,?,?,?)", NAM, i, n0 - 10 * 86400 + i * 600, 1000]);
      stmts.push(["INSERT INTO publications(post_id, channel_id, message_id, published_at, views) VALUES(1,?,?,?,?)", NAM, 100 + i, n0 - 3 * 86400 + i * 600, 980]);
      stmts.push(["INSERT INTO publications(post_id, channel_id, message_id, published_at, views) VALUES(1,?,?,?,?)", GEN, i, n0 - 10 * 86400 + i * 600, 1000]);
      stmts.push(["INSERT INTO publications(post_id, channel_id, message_id, published_at, views) VALUES(1,?,?,?,?)", GEN, 100 + i, n0 - 3 * 86400 + i * 600, 600]);
    }
    stmts.push(["INSERT INTO events(ts, kind, channel_id, reason) VALUES(?,?,?,?)", n0 - 86400, "listed", NAM, "30"]);
    await a.db.batch(stmts);
    await a.db.run("UPDATE channels SET daily_limit=12 WHERE chat_id=?", GEN);
    await a.db.set("auto_limit_base", { [GEN]: 10 });
    assert.equal(await autoLimits(a.jobs), 2);
    assert.equal((await a.db.one("SELECT daily_limit FROM channels WHERE chat_id=?", NAM)).daily_limit, 12);
    assert.equal((await a.db.one("SELECT daily_limit FROM channels WHERE chat_id=?", GEN)).daily_limit, 10);
    assert.equal(await autoLimits(a.jobs), null, "haftada bir marta");
  } finally { Date.now = real; }
  void t;
});

test("o'zaro reklama: chorshanba har kanalda barcha kanallar ro'yxati", async () => {
  const { tg, a } = await setup();
  await a.db.set("own_subs", { "2026-12-01": { [GEN]: 12000, [NAM]: 3400 } });
  const real = Date.now;
  try {
    const d0 = new Date(real());
    const toWed = (2 - ((d0.getUTCDay() + 6) % 7) + 7) % 7;
    Date.now = () => Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate() + toWed, 8, 0); // chorshanba 13:00
    await a.jobs.crossPromo();
    const m = tg.calls.filter((c) => c.chat_id === NAM && /«Bizda ish» kanallari/.test(c.text || "")).at(-1);
    assert.ok(m);
    assert.match(m.text, /• <a href="https:\/\/t\.me\/bizdaish_uz">Umumiy<\/a> — 12 000 obunachi[\s\S]*📍 <a href="https:\/\/t\.me\/bizdaish_nam">Namangan<\/a> — 3 400 obunachi <i>\(siz shu yerdasiz\)/);
    await a.jobs.crossPromo();
    assert.equal(tg.calls.filter((c) => c.chat_id === NAM && /«Bizda ish» kanallari/.test(c.text || "")).length, 1);
  } finally { Date.now = real; }
});
