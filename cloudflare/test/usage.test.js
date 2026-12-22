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
  const warns = () => tg.byMethod("sendMessage").filter((c) => /baza (o'qish|yozish)|Tejamkor/i.test(c.text));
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

test("kunlik limiti to'lgan kanal shu kun qayta sanalmaydi; AI javobi kesilsa paket kichrayadi", async () => {
  const { env, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  await a.db.set("night_start", "00:00"); await a.db.set("night_end", "00:00"); await a.db.set("juma_enabled", false); await a.db.set("holidays_enabled", false);
  const t = Math.floor(Date.now() / 1000);
  await a.db.run("INSERT INTO channels(chat_id, username, title, daily_limit, added_at) VALUES(-77, 'k', 'K', 1, ?)", t);
  await a.db.run("INSERT INTO publications(post_id, channel_id, message_id, region, published_at) VALUES(1, -77, 1, 'namangan', ?)", t - 60);
  await a.publisher.tick(5);
  const { localNow } = await import("../src/publisher.js");
  assert.equal(a.db.get("pub_full")[-77], localNow().date);
  const before = a.db.reads;
  await a.publisher.tick(5);
  assert.ok(a.db.reads - before <= 2, "faqat kanallar ro'yxati o'qiladi");

  // AI: 4 ta postli paket uzunlik chegarasida kesiladi → 2 talik bo'laklarga bo'linadi va eslab qolinadi
  const { AI } = await import("../src/ai.js");
  const ai = new AI(a.db, env, null, fetchImpl);
  await a.db.run("DELETE FROM ai_providers");
  await a.db.run("INSERT INTO ai_providers(kind, name, api_key, model, base_url, priority, added_at) VALUES('openai','T','k','m','https://x.test/v1',1,?)", t);
  const sizes = [];
  ai.callProvider = async (p, content) => {
    const n = (content.match(/<post id=/g) || []).length;
    sizes.push(n);
    if (n > 2) { const { ProviderError } = await import("../src/ai.js"); throw new ProviderError("javob to'liq emas (uzunlik chegarasi)", 300); }
    return JSON.stringify({ results: Array.from({ length: n }, (_, i) => ({ id: i + 1, is_vacancy: true })) });
  };
  const items = Array.from({ length: 4 }, (_, i) => ({ text: "post " + i, regionName: "Namangan" }));
  const res = await ai.analyzeMany(items);
  assert.equal(res.length, 4);
  assert.deepEqual(sizes.slice(0, 2), [4, 2], "kesilgan paket ikkiga bo'linib qayta so'raldi");
  assert.ok((await a.db.one("SELECT max_batch FROM ai_providers")).max_batch <= 2, "kichik paket eslab qolindi");
  assert.equal((await a.db.one("SELECT fail_count FROM ai_providers")).fail_count, 0, "xizmat xato deb belgilanmadi");
});

test("AI zaxirasi: ishlamayotgan xizmat oxirga suriladi va dam oladi; ogohlantirish; haftalik hisobot", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  await a.db.set("admin_id", 777);
  await a.db.set("ai_enabled", true);
  const t = Math.floor(Date.now() / 1000);
  await a.db.run("DELETE FROM ai_providers");
  await a.db.run("INSERT INTO ai_providers(id, kind, name, api_key, model, base_url, priority, added_at, fail_streak, last_ok_at) VALUES(1,'openai','Yomon','k','m','https://x.test/v1',1,?,9,?)", t, t - 86400);
  await a.db.run("INSERT INTO ai_providers(id, kind, name, api_key, model, base_url, priority, added_at, last_ok_at) VALUES(2,'openai','Yaxshi','k','m','https://y.test/v1',2,?,?)", t, t - 60);
  const { AI, ProviderError } = await import("../src/ai.js");
  const ai = new AI(a.db, env, null, fetchImpl);
  const tried = [];
  ai.callProvider = async (p) => { tried.push(p.name); if (p.name === "Yomon") throw new ProviderError("xato"); return { ok: 1 }; };
  await ai.run((p) => ai.callProvider(p));
  assert.deepEqual(tried, ["Yaxshi"], "ketma-ket xato bergan xizmat oxirga surildi — ishlayotgani birinchi");
  // yomonini majburan sinaymiz: 10-xato — 2 soat dam
  const p1 = ai.get(1);
  await ai.markFail(p1, new ProviderError("xato"));
  const r = await a.db.one("SELECT fail_streak, skip_until FROM ai_providers WHERE id=1");
  assert.equal(r.fail_streak, 10);
  assert.ok(r.skip_until > t + 3600);
  // faqat bitta ishlayapti — ogohlantirish
  assert.equal(await a.jobs.aiHealth(), 1);
  assert.ok(tg.calls.some((c) => /AI zaxirasi kam/.test(c.text || "")));
  // haftalik hisobot matni
  const txt = await a.jobs.businessText();
  assert.match(txt, /Haftalik hisobot[\s\S]*Kanallarga chiqdi[\s\S]*Daromad[\s\S]*AI: 1\/2 ishlayapti/);
});

test("yozish limiti: yozishlar sanaladi, 80% da tejamkor rejim; manba o'qilganda ortiqcha ustun yozilmaydi", async () => {
  const { env, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  await a.db.run("INSERT INTO settings(key, value) VALUES('x', '1')");
  assert.ok(a.db.writes >= 1, "yozish sanaldi");
  await a.db.set("admin_id", 777);
  await a.db.set("db_write_budget", 1000);
  const b = await makeApp(env, { fetchImpl });
  b.usage = { day: utcDay(), reads: 10, writes: 850 };
  const r = await step(b, 2);
  assert.equal(r.lvl, 2);
  assert.ok(!("checked" in r));
  // okUpdate: xato bo'lmasa error/fail_count yozilmaydi
  const t = Math.floor(Date.now() / 1000);
  await a.db.run("INSERT INTO sources(username, title, region, added_at) VALUES('s1', 'S1', 'namangan', ?)", t);
  const s = await a.db.one("SELECT * FROM sources WHERE username='s1'");
  const sql = [];
  const orig = a.db.run.bind(a.db);
  a.db.run = (q, ...p) => { sql.push(q); return orig(q, ...p); };
  await a.poller.okUpdate(s, 10, "S1", t + 600);
  assert.ok(!/error=NULL/.test(sql[0]) && !/title=/.test(sql[0]), sql[0]);
  await a.poller.okUpdate({ ...s, error: "x" }, 11, "S1 yangi", t + 600);
  assert.match(sql[1], /title=\?, error=NULL, fail_count=0/);
});

test("limit paytida admin va izlovchiga xom xato emas, tushunarli xabar", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  await a.db.set("admin_id", 777);
  await a.db.set("seeker_token", "987654321:AAseekerTokenForTestsOnly_1234567890");
  const { handleUpdate } = await import("../src/admin/router.js");
  const { handleSeekerUpdate } = await import("../src/seekerbot.js");
  const { msg } = await import("./helpers.js");
  const err = () => { throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row write limit."); };
  const b = await makeApp(env, { fetchImpl });
  b.db.run = err; b.db.batch = err;
  await handleUpdate(b, msg(777, "/start"));
  await handleUpdate(b, { update_id: 1, callback_query: { id: "x", from: { id: 777 }, data: "tg:paused", message: { message_id: 3, chat: { id: 777, type: "private" }, text: "m" } } });
  const adm = tg.calls.filter((c) => c.chat_id === 777 && c.method === "sendMessage").at(-1);
  assert.match(adm.text, /baza limiti tugadi[\s\S]*saqlanmaydi/);
  assert.ok(!/D1_ERROR/.test(adm.text));
  await handleSeekerUpdate(b, msg(5555, "/start"));
  const u = tg.calls.filter((c) => c.chat_id === 5555 && c.method === "sendMessage").at(-1);
  assert.match(u.text, /texnik tanaffusda/);
});
