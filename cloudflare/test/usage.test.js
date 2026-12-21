// Baza limiti nazorati: o'qishlarni sanash, tejamkor rejim, telefon jadvali.
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp, step } from "../src/app.js";
import { isLimitErr, nextReset, usageLevel, utcDay } from "../src/usage.js";
import { makeEnv } from "./helpers.js";

test("o'qishlar sanaladi va kunlik hisobga yoziladi", async () => {
  const { env, fetchImpl } = makeEnv();
  const app = await makeApp(env, { fetchImpl });
  await app.db.all("SELECT * FROM settings");
  assert.ok(app.db.reads > 0);
  const first = await app.db.flushUsage();
  assert.ok(first > 0);
  assert.equal(app.db.reads, 0);
  await app.db.all("SELECT key FROM settings");
  const second = await app.db.flushUsage();
  assert.ok(second > first);
  assert.equal((await app.db.one("SELECT reads FROM usage WHERE day=?", utcDay())).reads, second);
});

test("limit xatosi va bosqichlar", () => {
  assert.ok(isLimitErr(new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan")));
  assert.ok(!isLimitErr(new Error("no such table: x")));
  const t = Date.UTC(2026, 11, 21, 15, 0);
  assert.equal(nextReset(t), Date.UTC(2026, 11, 22, 0, 2));
  assert.equal(usageLevel(100, 1000), 0);
  assert.equal(usageLevel(600, 1000), 1);
  assert.equal(usageLevel(850, 1000), 2);
});

test("80% dan keyin tejamkor rejim, admin bir marta ogohlantiriladi", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const app = async (reads) => {
    const a = await makeApp(env, { fetchImpl });
    a.usage = { day: utcDay(), reads };
    return a;
  };
  const a = await app(0);
  await a.db.set("admin_id", 777);
  await a.db.set("db_budget", 1000);

  let r = await step(await app(650), 2);
  assert.equal(r.lvl, 1);
  assert.ok("checked" in r);
  r = await step(await app(660), 5);
  const warns = () => tg.byMethod("sendMessage").filter((c) => /Baza o'qishlari|Tejamkor/.test(c.text));
  assert.equal(warns().length, 1);

  r = await step(await app(900), 8);
  assert.equal(r.lvl, 2);
  assert.ok(!("checked" in r), "tekshiruv to'xtatiladi");
  assert.ok(!("jobs" in r), "rejali ishlar siyraklashadi");
  assert.equal(warns().length, 2);
  assert.match(warns()[1].text, /Tejamkor rejim/);
  r = await step(await app(900), 47);
  assert.ok("jobs" in r, "15 daqiqada bir rejali ishlar baribir bajariladi");
  r = await step(await app(900), 1);
  assert.ok(!("seekers" in r) || r.seekers === undefined);

  // kecha bo'lgan hisob bugungi rejimga ta'sir qilmaydi
  const b = await makeApp(env, { fetchImpl });
  b.usage = { day: "2000-01-01", reads: 99999 };
  r = await step(b, 2);
  assert.equal(r.lvl, undefined);
});

test("telefon jadvali: eski postlar ko'chiriladi va aniq qidiruv ishlaydi", async () => {
  const { env, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  const t = Math.floor(Date.now() / 1000);
  await a.db.run("INSERT INTO sources(username, region, added_at) VALUES('src1', 'namangan', ?)", t);
  for (let i = 1; i <= 3; i++) {
    await a.db.run("INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, src_hash, created_at, phones_key, profession) VALUES(1, ?, 'namangan', 'published', ?, ?, ?, ?, 'Sotuvchi')",
      i, "matn " + i, "h" + i, t - 100 + i, i === 3 ? "901234567" : "901234567,931112233");
  }
  // jadval tayyor bo'lmaguncha eski usul ishlaydi
  assert.equal((await a.processor.postsByPhone(999, "901234567")).length, 3);
  await a.jobs.backfillPhones();
  assert.equal(a.db.get("phones_ready"), true);
  assert.equal((await a.db.one("SELECT COUNT(*) AS c FROM post_phones")).c, 5);
  assert.equal((await a.processor.postsByPhone(999, "+998 90 123-45-67")).length, 3);
  assert.equal((await a.processor.postsByPhone(1, "931112233")).length, 1);
});

test("faol soatlar: ko'rishlardan og'irlik, oraliq qisqaradi; /holat svetofori", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  const CH = -1005;
  const day = 86400, t0 = Math.floor(Date.now() / 1000) - 2 * day;
  const base = t0 - (t0 + 5 * 3600) % day; // mahalliy 00:00
  await a.db.run("INSERT INTO channels(chat_id, username, title, added_at) VALUES(?,?,?,?)", CH, "kanal", "Kanal", t0);
  const stmts = [];
  for (let d = 0; d < 10; d++) {
    for (const [h, v] of [[9, 100], [12, 100], [20, 300], [15, 100]]) {
      stmts.push(["INSERT INTO publications(post_id, channel_id, message_id, region, published_at, views) VALUES(1,?,?,?,?,?)", CH, d * 100 + h, "namangan", base - d * day + h * 3600, v]);
    }
  }
  await a.db.batch(stmts);
  assert.equal(await a.jobs.hourWeights(), 1);
  const w = a.db.get("hour_weights")[CH];
  assert.ok(w[20] > 1.5 && w[9] < 0.7, JSON.stringify(w));
  assert.equal(w[3], 1, "ma'lumot yo'q soat — o'zgarmaydi");
  assert.equal(a.publisher.hourWeight(CH, 20), 1.6, "yuqori chegara");
  await a.db.set("smart_hours", false);
  assert.equal(a.publisher.hourWeight(CH, 20), 1);

  // /holat
  await a.db.set("admin_id", 777);
  const { handleUpdate } = await import("../src/admin/router.js");
  const { msg } = await import("./helpers.js");
  await handleUpdate(await makeApp(env, { fetchImpl }), msg(777, "/holat"));
  const m = tg.calls.filter((c) => c.method === "sendMessage").at(-1);
  assert.match(m.text, /Tizim holati[\s\S]*🔴 <b>E'tibor kerak<\/b>[\s\S]*Taymer ishlamayapti[\s\S]*Baza \(bugun\)/);
});
