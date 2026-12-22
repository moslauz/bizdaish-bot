// Potensial mijozlar: telefon bo'yicha guruhlash, ball, holat saqlanishi, taklif matni.
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp } from "../src/app.js";
import { handleUpdate } from "../src/admin/router.js";
import { rebuildLeads } from "../src/leads.js";
import { cbq, makeEnv } from "./helpers.js";

test("potensial mijozlar ro'yxati", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  await a.db.set("admin_id", 777);
  await a.db.set("seeker_username", "ish_bot");
  const t = Math.floor(Date.now() / 1000);
  let n = 1;
  const add = async (phone, status, d) => a.db.run("INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, data_json, phones_key, created_at) VALUES(1,?,?,?,?,?,?,?)",
    n++, d?.region || "namangan", status, "x", d ? JSON.stringify(d) : null, phone, t - 3600);
  for (const title of ["Sotuvchi", "Kassir", "Sotuvchi"]) await add("901112233", "published", { title, employer: "Baraka Market", usernames: ["@baraka_hr", "@kanal_bot"], salary_max: 5e6, salary_currency: "UZS", salary_period: "month" });
  await add("901112233", "duplicate");
  await add("901112233", "duplicate");
  await add("935556677", "queued", { title: "Oshpaz", employer: "Kafe" });                         // bitta e'lon — ro'yxatga kirmaydi
  await add("977778899", "queued", { title: "Haydovchi", employer: "Taksi", region: "andijon" });
  await add("977778899", "queued", { title: "Haydovchi", employer: "Taksi", region: "andijon" });
  await a.db.run("INSERT INTO emp_jobs(user_id, region, text, status, created_at) VALUES(5, 'andijon', 'Haydovchi kerak tel +998 97 777 88 99', 'approved', ?)", t);
  assert.equal(await rebuildLeads(a.db), 2);
  const top = await a.db.all("SELECT * FROM leads ORDER BY score DESC");
  assert.equal(top[0].phone, "901112233");
  assert.equal(top[0].name, "Baraka Market");
  assert.equal(top[0].vac, 3);
  assert.equal(top[0].rep, 2);
  assert.equal(top[0].tg, "baraka_hr", "bot username olinmaydi");
  assert.equal(top[1].status, "mijoz", "botdan e'lon bergan — mijoz");

  // holat qayta hisoblashda saqlanadi
  await handleUpdate(a, cbq(777, "ls:901112233:boglanildi"));
  await rebuildLeads(a.db);
  assert.equal((await a.db.one("SELECT status FROM leads WHERE phone='901112233'")).status, "boglanildi");

  await handleUpdate(await makeApp(env, { fetchImpl }), cbq(777, "ld"));
  assert.match(tg.last("editMessageText")?.text || tg.last("sendMessage").text, /Potensial mijozlar[\s\S]*Baraka Market<\/b> — 3 ta vakansiya, 2 marta qayta/);
  await handleUpdate(await makeApp(env, { fetchImpl }), cbq(777, "lo:901112233"));
  const m = tg.calls.filter((c) => /Taklif matni/.test(c.text || "")).at(-1);
  assert.match(m.text, /«Baraka Market» jamoasi[\s\S]*Namangan bo'yicha «Sotuvchi»[\s\S]*https:\/\/t\.me\/ish_bot\?start=e/);
  assert.ok(m.reply_markup.inline_keyboard.flat().some((b) => b.url?.startsWith("https://t.me/baraka_hr?text=")));
});
