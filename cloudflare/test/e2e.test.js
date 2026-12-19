// To'liq oqim sinovi: egani belgilash → kanal ulash → manba qo'shish → post olish → AI → joylash →
// tahrir va o'chirish → rad etish → AI limiti → reklama → rejali ishlar → barcha menyular.
import assert from "node:assert/strict";
import test from "node:test";
import { makeApp, step } from "../src/app.js";
import { handleUpdate } from "../src/admin/router.js";
import { toHijri } from "../src/jobs.js";
import { parseWhen } from "../src/admin/ads.js";
import { localNow } from "../src/publisher.js";
import { cbq, makeEnv, msg } from "./helpers.js";

const ADMIN = 777;
const GENERAL = -1001, NAMANGAN = -1002;

test("to'liq oqim", async () => {
  const { env, tme, tg, ai, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  const send = async (u) => handleUpdate(await app(), u);
  const run = async (n) => step(await app(), n);

  // ---- egani belgilash (claim kodi bilan)
  let a = await app();
  const code = a.db.get("claim_code");
  assert.match(code, /^[0-9a-f]{8}$/);
  await send(msg(ADMIN, "/start noto'g'ri"));
  assert.equal((await app()).db.get("admin_id"), null);
  await send(msg(ADMIN, "/start " + code));
  a = await app();
  assert.equal(a.db.get("admin_id"), ADMIN);
  assert.equal(a.db.get("claim_code"), null);
  await send(msg(999, "/start"));
  assert.match(tg.last("sendMessage").text, /faqat administrator/);

  // ---- webhook o'rnatiladi, AI avtomatik qo'shiladi
  await a.db.set("night_start", "00:00"); await a.db.set("night_end", "00:00"); await a.db.set("juma_enabled", false);
  await a.db.set("image_file_id", "PHOTO1");
  await a.db.set("signature", "<b>Bizda ish</b>");
  let r = await run(1);
  assert.deepEqual(r.errors, []);
  assert.equal(tg.last("setWebhook").url, "https://bizdaish.example.workers.dev/tg");
  assert.ok(tg.last("setWebhook").secret_token.length >= 32);
  a = await app();
  await a.ai.load();
  assert.equal(a.ai.active.length, 1);
  assert.equal(a.ai.active[0].kind, "workers_ai");

  // ---- bot kanallarga admin qilinadi
  const member = (id, title, username) => ({ update_id: 1, my_chat_member: { chat: { id, type: "channel", title, username },
    new_chat_member: { status: "administrator", can_post_messages: true, can_edit_messages: true } } });
  await send(member(GENERAL, "Bizda ish UZ", "bizdaish_uz"));
  await send(member(NAMANGAN, "Bizda ish Namangan", "bizdaish_namangan"));
  a = await app();
  assert.equal(a.db.get("general_channel_id"), GENERAL, "birinchi kanal umumiy bo'ladi");
  assert.equal((await a.db.all("SELECT * FROM channels")).length, 2);

  // ---- yo'naltirish: Namangan → kanal
  await send(cbq(ADMIN, "rt:namangan"));
  await send(cbq(ADMIN, `rtt:namangan:${NAMANGAN}`));
  assert.deepEqual(await (await app()).db.routesFor("namangan"), [NAMANGAN]);

  // ---- manba qo'shish (ochiq, yopiq havola, mavjud bo'lmagan)
  tme.add("partner_nam", "Namangan ishlari");
  tme.post("partner_nam", 10, "Eski post, olinmasligi kerak. Tel +998 90 111 22 33");
  await send(cbq(ADMIN, "sa:namangan"));
  await send(msg(ADMIN, "@partner_nam, https://t.me/+AbCdEf123, @yoq_kanal"));
  let out = tg.last("sendMessage").text;
  assert.match(out, /1 ta qo'shildi/);
  assert.match(out, /yopiq kanal havolasi/);
  assert.match(out, /yoq_kanal/);
  a = await app();
  const src = await a.db.one("SELECT * FROM sources WHERE username='partner_nam'");
  assert.equal(src.title, "Namangan ishlari");
  assert.equal(src.last_id, 10);
  assert.equal(await a.db.one("SELECT * FROM fsm WHERE user_id=?", ADMIN), null);

  // ---- hamkor yangi vakansiya joylaydi
  tme.post("partner_nam", 11, "Sotuvchi kerak. Namangan shahri, Baraka do'koni. Oylik 5 mln so'm. Tel: +998 90 123 45 67 @partner_nam");
  tme.post("partner_nam", 12, "Kazino uchun diler kerak. Oylik yuqori. Tel: +998 91 555 44 33");
  tme.post("partner_nam", 13, "Bugun havo yaxshi");
  await a.db.run("UPDATE sources SET next_poll_at=0");
  r = await run(3); // poll
  assert.equal(r.polled, 3);
  r = await run(4); // process + publish
  a = await app();
  const posts = await a.db.all("SELECT * FROM posts ORDER BY source_msg_id");
  assert.equal(posts.find((p) => p.source_msg_id === 11).status, "queued");
  const rej = posts.find((p) => p.source_msg_id === 12);
  assert.equal(rej.status, "rejected");
  assert.equal(rej.reject_reason, "halal");
  assert.equal(posts.find((p) => p.source_msg_id === 13).reject_reason, "short");
  r = await run(5);
  const photos = tg.byMethod("sendPhoto");
  assert.equal(photos.length, 2, "umumiy va viloyat kanaliga");
  assert.deepEqual(photos.map((p) => p.chat_id).sort(), [NAMANGAN, GENERAL].sort());
  assert.match(photos[0].caption, /Sotuvchi/);
  assert.match(photos[0].caption, /Bizda ish/);
  assert.ok(photos[0].caption.startsWith("Sotuvchi kerak. Namangan shahri, Baraka do'koni. Oylik 5 mln so'm. Tel: +998 90 123 45 67\n"), "asl matn o'zgarmaydi");
  assert.doesNotMatch(photos[0].caption, /@partner_nam/, "hamkor nomi olib tashlanadi");
  const share = tg.byMethod("editMessageReplyMarkup").at(-1).reply_markup.inline_keyboard[0][0];
  assert.match(share.url, /^https:\/\/t\.me\/share\/url\?url=https%3A%2F%2Ft\.me%2Fbizdaish_/);
  a = await app();
  assert.equal((await a.db.one("SELECT status FROM posts WHERE source_msg_id=11")).status, "published");

  // ---- hamkor postni tahrirlaydi → bizdagi post yangilanadi
  tme.edit("partner_nam", 11, "Sotuvchi kerak. Namangan shahri. Oylik 7 mln so'm. Tel: +998 90 123 45 67");
  tg.clear();
  await (await app()).db.run("UPDATE sources SET next_check_at=0");
  await run(2); // checkChanges + jobs
  assert.equal(tg.byMethod("editMessageCaption").length, 2);

  // ---- hamkor postni o'chiradi → "Vakansiya yopildi", kontaktlar yashiriladi
  tme.post("partner_nam", 14, "Haydovchi kerak, B toifa. Oylik 6 mln. Tel +998 93 222 11 00");
  tme.remove("partner_nam", 11);
  a = await app();
  await a.db.run("UPDATE sources SET next_check_at=0");
  tg.clear();
  await run(8);
  const closed = tg.byMethod("editMessageCaption");
  assert.equal(closed.length, 2);
  assert.match(closed[0].caption, /yopildi/i);
  assert.doesNotMatch(closed[0].caption, /123 45 67/);
  a = await app();
  assert.equal((await a.db.one("SELECT status FROM posts WHERE source_msg_id=11")).status, "closed");

  // ---- AI limiti tugaydi → postlar kutib turadi (tekshiruvsiz chiqmaydi)
  ai.quota = true;
  await a.db.run("UPDATE sources SET next_poll_at=0");
  await run(9);   // poll: 14 kiritiladi
  await run(10);  // process: AI ishlamaydi
  a = await app();
  assert.equal((await a.db.one("SELECT status FROM posts WHERE source_msg_id=14")).status, "new");
  assert.ok(a.db.get("ai_defer_until") > 0);
  assert.ok(tg.byMethod("sendMessage").some((m) => /AI hozir ishlamayapti/.test(m.text)));
  ai.quota = false;
  await a.db.set("ai_defer_until", 0);
  await a.db.run("UPDATE ai_providers SET skip_until=0");
  await run(13);
  a = await app();
  assert.equal((await a.db.one("SELECT status FROM posts WHERE source_msg_id=14")).status, "queued");

  // ---- manba yopilib qoldi → admin ogohlantiriladi
  tme.closed.add("partner_nam");
  await a.db.run("UPDATE sources SET next_poll_at=0");
  tg.clear();
  await run(15);
  a = await app();
  assert.match((await a.db.one("SELECT error FROM sources")).error, /preview/);
  assert.ok(tg.byMethod("sendMessage").some((m) => /o'qilmayapti/.test(m.text)));
  tme.closed.delete("partner_nam");

  // ---- reklama: halollik (so'z), AI, tugmalar, kanallar, vaqt, pin, o'chirish
  await send(cbq(ADMIN, "adn"));
  await send(msg(ADMIN, "Pivo zavodiga marhamat!"));
  assert.match(tg.last("sendMessage").text, /halollik filtridan o'tmadi/);
  await send(cbq(ADMIN, "adn"));
  await send(msg(ADMIN, "Yangi o'quv markazi ochildi! Ingliz tili kurslari.", { message_id: 4242 }));
  assert.match(tg.last("sendMessage").text, /2\/6/);
  await send(msg(ADMIN, "Yozilish | t.me/markaz_admin"));
  await send(cbq(ADMIN, "adch:all"));
  await send(cbq(ADMIN, "adch:ok"));
  await send(msg(ADMIN, "hozir"));
  await send(msg(ADMIN, "2"));
  await send(msg(ADMIN, "0"));
  await send(msg(ADMIN, "O'quv markazi"));
  a = await app();
  const ad = await a.db.one("SELECT * FROM ads");
  assert.equal(ad.status, "scheduled");
  assert.equal(ad.from_message_id, 4242);
  assert.deepEqual(JSON.parse(ad.buttons_json), [[{ text: "Yozilish", url: "https://t.me/markaz_admin" }]]);
  assert.equal(JSON.parse(ad.channels_json).length, 2);
  tg.clear();
  await a.db.set("job_times", {});
  await run(17); // jobs
  assert.equal(tg.byMethod("copyMessage").length, 2);
  assert.equal(tg.byMethod("pinChatMessage").length, 2);
  a = await app();
  assert.equal((await a.db.one("SELECT status FROM ads")).status, "running");

  // ---- rejali ishlar: dollar kursi, kunlik hisobot
  assert.equal(a.db.get("usd_rate"), 12850.5);
  await a.db.set("report_time", "00:00");
  await a.db.set("job_times", {});
  await a.db.set("job_report", null); // kechqurun ishga tushirilganda hisobot oldinroq yuborilgan bo'lishi mumkin
  tg.clear();
  await run(20);
  assert.ok(tg.byMethod("sendMessage").some((m) => /Kunlik hisobot/.test(m.text)));

  // ---- barcha menyular xatosiz ochiladi
  const screens = ["m", "status", "rg", "rg:namangan", `sv:${src.id}`, "rt", "ch", `cv:${GENERAL}`, `cv:${NAMANGAN}`,
    "fl", "wl:stop", "wl:halal", "bl", "hl", "rj", `rjv:${rej.id}`, "q", "st", "st7", "st30", "stp", "sts", "stu",
    "se", "seb", "hol", "emg", "ad", "adh", `adv:${ad.id}`, "adp", "ai", "aia", "aiv:1", "aig", "aig:zai", "aig:kilo", "aiml", "aimt", "aib", "setup"];
  for (const s of screens) {
    tg.clear();
    await send(cbq(ADMIN, s));
    const shown = [...tg.byMethod("editMessageText"), ...tg.byMethod("sendMessage")];
    assert.ok(shown.length, `menyu ochilmadi: ${s}`);
    assert.ok(!shown.some((m) => /⚠️ Xato/.test(m.text)), `menyuda xato: ${s}: ${shown.map((m) => m.text).join(" | ")}`);
  }

  // ---- AI qo'shish: kalit xabari o'chiriladi
  tg.clear();
  await send(cbq(ADMIN, "aia:groq"));
  await send(msg(ADMIN, "gsk_test_key_1234567890", { message_id: 9001 }));
  assert.ok(tg.byMethod("deleteMessage").some((c) => c.message_id === 9001), "kalit xabari o'chirilishi kerak");
  await send(msg(ADMIN, "+"));
  a = await app();
  const groq = await a.db.one("SELECT * FROM ai_providers WHERE name='Groq'");
  assert.equal(groq.model, "openai/gpt-oss-120b");
  assert.equal(groq.base_url, "https://api.groq.com/openai/v1");

  // ---- sozlamalar: son kiritish va xato qiymat
  await send(cbq(ADMIN, "set:dup_days"));
  await send(msg(ADMIN, "abc"));
  assert.match(tg.last("sendMessage").text, /1 dan 60 gacha/);
  await send(msg(ADMIN, "10"));
  assert.equal((await app()).db.get("dup_days"), 10);

  // ---- imzo HTML formatda saqlanadi
  await send(cbq(ADMIN, "ses"));
  await send(msg(ADMIN, "Bizda ish kanali", { entities: [{ type: "bold", offset: 0, length: 9 }, { type: "text_link", offset: 10, length: 6, url: "https://t.me/bizdaish_uz" }] }));
  assert.equal((await app()).db.get("signature"), '<b>Bizda ish</b> <a href="https://t.me/bizdaish_uz">kanali</a>');

  // ---- tungi tanaffusda post chiqmaydi
  a = await app();
  await a.db.set("night_start", "00:00"); await a.db.set("night_end", "23:59");
  assert.equal(a.publisher.pauseReason(), "Tungi tanaffus");
});

test("kirill → lotin", async () => {
  const F = await import("../src/filters.js");
  assert.equal(F.cyrToLat("Ойлик 6 млн сўм, Қўқон шаҳри, поезд"), "Oylik 6 mln so'm, Qo'qon shahri, poyezd");
  const d = F.latinizeData({ title: "Ҳайдовчи", phones: ["+998 90 123"], requirements: ["Тажриба"] });
  assert.deepEqual(d, { title: "Haydovchi", phones: ["+998 90 123"], requirements: ["Tajriba"] });
});

test("hijriy sana va vaqtni o'qish", () => {
  assert.deepEqual(toHijri("2026-03-20"), { y: 1447, m: 10, d: 1 });
  assert.deepEqual(toHijri("2026-05-27"), { y: 1447, m: 12, d: 10 });
  const base = Date.UTC(2026, 11, 18, 10, 0) / 1000; // 15:00 Toshkent
  assert.equal(localNow(base).hm, "15:00");
  assert.equal(localNow(parseWhen("18:30", base)).hm, "18:30");
  assert.equal(parseWhen("10:00", base) - base, 19 * 3600, "o'tgan vaqt — ertaga");
  const t = localNow(parseWhen("25.12 10:00", base));
  assert.equal(`${t.d}.${t.mo} ${t.hm}`, "25.12 10:00");
  assert.equal(parseWhen("xato", base), null);
});

test("oldin admin qilingan kanalni qo'lda qo'shish", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  const send = async (u) => handleUpdate(await app(), u);
  const code = (await app()).db.get("claim_code");
  await send(msg(ADMIN, "/start " + code));
  tg.chats = {
    "@bizdaish_uz": { id: -1005, type: "channel", title: "Bizda ish UZ", username: "bizdaish_uz", botStatus: "administrator" },
    "@begona_kanal": { id: -1006, type: "channel", title: "Begona", username: "begona_kanal", botStatus: "left" },
    "-1007": { id: -1007, type: "channel", title: "Yopiq kanal", botStatus: "administrator" },
  };
  await send(cbq(ADMIN, "ch"));
  const screen = tg.calls.filter((c) => c.reply_markup).at(-1);
  assert.ok(screen.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === "chadd"), "tugma bor");
  await send(cbq(ADMIN, "chadd"));
  await send(msg(ADMIN, "@bizdaish_uz\nhttps://t.me/begona_kanal\n@yoq_kanal"));
  let reply = tg.last("sendMessage").text;
  assert.match(reply, /Yangi kanal ulandi: <b>Bizda ish UZ/);
  assert.match(reply, /umumiy kanal/);
  assert.match(reply, /Begona: bot bu kanalda admin emas/);
  assert.match(reply, /yoq_kanal: kanal topilmadi/);
  let a = await app();
  assert.equal(a.db.get("general_channel_id"), -1005);
  assert.equal(await a.db.one("SELECT 1 AS x FROM fsm WHERE user_id=?", ADMIN), null, "holat tozalandi");
  // yopiq kanal — forward orqali
  await send(cbq(ADMIN, "chadd"));
  await send(msg(ADMIN, "post", { forward_origin: { type: "channel", chat: { id: -1007, type: "channel", title: "Yopiq kanal" } } }));
  assert.match(tg.last("sendMessage").text, /Yangi kanal ulandi: <b>Yopiq kanal/);
  a = await app();
  assert.deepEqual((await a.db.all("SELECT chat_id FROM channels ORDER BY chat_id")).map((r) => r.chat_id), [-1007, -1005]);
});

test("aloqa havolalari tozalanadi", async () => {
  const { verifyContacts } = await import("../src/processor.js");
  const text = "Tel +998 91 182 88 88 @imir8888\nISH BOR - https://t.me/addlist/NroUp1QHGOU0ODMy\nhttps://t.me/imir8888\nhttps://t.me/+AbCdEf\nhttps://t.me/partner_ch\nhttps://imir.uz/vakansiya";
  const d = { phones: ["+998 91 182 88 88"], usernames: ["@imir8888"],
    links: ["https://t.me/addlist/NroUp1QHGOU0ODMy", "https://t.me/imir8888", "https://t.me/+AbCdEf", "https://t.me/partner_ch", "https://imir.uz/vakansiya"] };
  verifyContacts(d, text, new Set(["partner_ch"]));
  assert.deepEqual(d.links, ["https://imir.uz/vakansiya"]);
  assert.deepEqual(d.usernames, ["@imir8888"]);
});

test("ariza formasi havolasi aloqa sifatida qabul qilinadi", async () => {
  const { verifyContacts } = await import("../src/processor.js");
  const { render } = await import("../src/formatter.js");
  const F = await import("../src/filters.js");
  const form = "https://docs.google.com/forms/d/e/1FAIpQLSd/viewform?usp=header";
  const text = `SKLADga xodimlar kerak\nARIZA TO'LDIRING\n[havola: ${form}${form}]\n[havola: ${form}]\n💠ISH BOR - https://t.me/addlist/Nro`;
  assert.deepEqual(F.extractLinks(text), [form]);
  const d = { phones: [], usernames: [], links: [], language: "uz", title: "Omborchi" };
  verifyContacts(d, text, new Set());
  assert.deepEqual(d.links, [form]);
  const html = render(d, "namangan", "");
  assert.match(html, /🔗 <a href="https:\/\/docs\.google\.com\/forms\/d\/e\/1FAIpQLSd\/viewform\?usp=header">Ariza to'ldirish<\/a>/);
});

test("post tugmalari: bir bosishda sozlash", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  const send = async (u) => handleUpdate(await app(), u);
  await send(msg(ADMIN, "/start " + (await app()).db.get("claim_code")));
  tg.chats = { [String(ADMIN)]: { id: ADMIN, type: "private", username: "ega_admin" } };
  let a = await app();
  await a.db.set("signature", '👉<a href="https://t.me/addlist/8UfMb3-hOew1NDAy"><b>Obuna bo\'ling</b></a>');
  await a.db.set("buttons", []);
  const btns = async () => (await app()).db.get("buttons");
  await send(cbq(ADMIN, "seb"));
  await send(cbq(ADMIN, "sbs"));
  assert.deepEqual(await btns(), [[{ text: "↗️ Ulashish", url: "{share}" }]]);
  await send(cbq(ADMIN, "sbr"));
  const pick = tg.calls.filter((c) => c.reply_markup).at(-1).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(pick.includes("sbq:f"), "imzodagi jild taklif qilinadi");
  await send(cbq(ADMIN, "sbq:f"));
  await send(cbq(ADMIN, "sba"));
  await send(cbq(ADMIN, "sbq:p:ega_admin"));
  assert.deepEqual(await btns(), [
    [{ text: "↗️ Ulashish", url: "{share}" }],
    [{ text: "📢 Boshqa viloyatlar", url: "https://t.me/addlist/8UfMb3-hOew1NDAy" }, { text: "📝 E'lon berish", url: "https://t.me/ega_admin" }],
  ]);
  // qo'lda havola yuborish
  await send(cbq(ADMIN, "sba"));
  await send(msg(ADMIN, "@reklama_admin"));
  assert.equal((await btns())[1][1].url, "https://t.me/reklama_admin");
  await send(cbq(ADMIN, "sba"));
  await send(msg(ADMIN, "salom"));
  assert.match(tg.last("sendMessage").text, /tushunilmadi/);
  await send(cbq(ADMIN, "seb")); // orqaga qaytganda holat tozalanadi
  a = await app();
  assert.equal(await a.db.one("SELECT 1 AS x FROM fsm WHERE user_id=?", ADMIN), null);
  const mk = a.publisher.markup("https://t.me/bizdaishuz/5");
  assert.equal(mk.inline_keyboard.length, 2);
  assert.match(mk.inline_keyboard[0][0].url, /^https:\/\/t\.me\/share\/url\?url=/);
});

test("viloyat AI bo'yicha tanlanadi", async () => {
  const { env, fetchImpl } = makeEnv();
  const a = await makeApp(env, { fetchImpl });
  const p = a.processor;
  assert.deepEqual(await p.targetRegions("namangan", { region_guess: "toshkent_sh" }, ""), ["toshkent_sh"]);
  assert.deepEqual(await p.targetRegions("namangan", { region_guess: null }, ""), ["namangan"]);
  assert.deepEqual(await p.targetRegions("namangan", { region_guess: "yoq_viloyat" }, ""), ["namangan"]);
  await a.db.set("ai_region", false);
  assert.deepEqual(await p.targetRegions("namangan", { region_guess: "toshkent_sh" }, ""), ["namangan"]);
});

test("shablon rejimi: sharoitlar chiqadi", async () => {
  const { render } = await import("../src/formatter.js");
  const html = render({ title: "Omborchi", requirements: ["19-37 yosh"], benefits: ["Bepul tushlik"], phones: ["+998 90 123 45 67"] }, "namangan", "");
  assert.match(html, /✅\n• Bepul tushlik/);
});

test("asl post: faqat boshqa kanallar olib tashlanadi", async () => {
  const { htmlToTg, cleanOriginal } = await import("../src/original.js");
  const { parsePage } = await import("../src/tme.js");
  const page = `<div class="tgme_widget_message_wrap"><div data-post="x/5"><div class="tgme_widget_message_text js-message_text" dir="auto">`
    + `<i class="emoji" style="background-image:url('x')"><b>🔥</b></i> <b>Omborchi</b> kerak!<br/><br/>Oylik: 5 mln<br/>`
    + `📞 +998 91 182 88 88 <a href="https://t.me/hr_ali">@hr_ali</a><br/>`
    + `<a href="https://docs.google.com/forms/abc">ARIZA</a><br/><br/><br/>`
    + `💠ISH BOR - <a href="https://t.me/addlist/Nro">https://t.me/addlist/Nro</a><br/>Kanalimizga obuna bo&#39;ling 👉 @boshqa_kanal<br/>`
    + `<a href="?q=%23ish">#ish</a></div></div></div>`;
  const [p] = parsePage(page);
  assert.equal(p.html, htmlToTg(`<i class="emoji" style="background-image:url('x')"><b>🔥</b></i> <b>Omborchi</b> kerak!<br/><br/>Oylik: 5 mln<br/>📞 +998 91 182 88 88 <a href="https://t.me/hr_ali">@hr_ali</a><br/><a href="https://docs.google.com/forms/abc">ARIZA</a><br/><br/><br/>💠ISH BOR - <a href="https://t.me/addlist/Nro">https://t.me/addlist/Nro</a><br/>Kanalimizga obuna bo&#39;ling 👉 @boshqa_kanal<br/><a href="?q=%23ish">#ish</a>`));
  const out = cleanOriginal(p.html, { drop: new Set(["boshqa_kanal"]) });
  assert.equal(out, '🔥 <b>Omborchi</b> kerak!\n\nOylik: 5 mln\n📞 +998 91 182 88 88 <a href="https://t.me/hr_ali">@hr_ali</a>\n'
    + '<a href="https://docs.google.com/forms/abc">ARIZA</a>\n\n#ish');
  // ko'p qatorli qalin matnning bir qatori tashlansa ham teglar buzilmaydi
  const multi = cleanOriginal("<b>Ish bor\n@boshqa_kanal\nTel 90 123 45 67</b>", { drop: new Set(["boshqa_kanal"]) });
  assert.equal(multi, "<b>Ish bor\nTel 90 123 45 67</b>");
  assert.equal(cleanOriginal("Ish bor\nTel 90 123 45 67\n\n〰️〰️〰️\n💠ISH BOR - https://t.me/addlist/x"), "Ish bor\nTel 90 123 45 67");
  const nb = cleanOriginal(htmlToTg("Ish soati: 8:30&nbsp;&nbsp;<br/>Dam olish:Suhbat&nbsp;&nbsp;&nbsp;<br/>&nbsp;&nbsp;&nbsp;&nbsp; jarayonida &laquo;A&raquo;"));
  assert.equal(nb, "Ish soati: 8:30\nDam olish:Suhbat\njarayonida «A»");
  // kirill → lotin (o'zbekcha)
  assert.equal(cleanOriginal("<b>Сотувчи</b> керак", { latin: true }), "<b>Sotuvchi</b> kerak");
});

test("massaj va shunga o'xshash ishlar rad etiladi; boshidagi yolg'iz # olib tashlanadi", async () => {
  const { cleanOriginal } = await import("../src/original.js");
  const { findWord } = await import("../src/filters.js");
  const { DEFAULT_WORDS } = await import("../src/defaults.js");
  const text = "🏢 Ish joyi: Sogʻlomlashtirish markazi\n • Kerakli ishchi - Massajiska\n • Jinsi - ayol va qizlar";
  assert.equal(findWord(DEFAULT_WORDS.halal, text), "massaj");
  assert.equal(findWord(DEFAULT_WORDS.halal, "Требуется массажистка"), "массаж");
  const html = '#ish_bor <a href="https://t.me/vib_uz">@vib_uz</a>\n#\n🏢 Ish joyi: Do\'kon\n • Sotuvchi';
  const out = cleanOriginal(html, { drop: new Set(["vib_uz"]) });
  assert.ok(out.startsWith("🏢 Ish joyi"), out);
});

test("kanal qidiruvdan manbalar avtomatik qo'shiladi va olib tashlanadi", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  let reply = { channels: [], rad: [] };
  const seen = [];
  env.KQ = { fetch: async (url, init) => {
    assert.equal(init.headers["X-Key"], "kalit");
    seen.push(JSON.parse(init.body).sources);
    return Response.json(reply);
  } };
  const app = async () => makeApp(env, { fetchImpl });
  let a = await app();
  await a.db.set("admin_id", ADMIN);
  await a.db.set("kq_key", "kalit");
  const { kqSync } = await import("../src/kqsync.js");
  const sync = async () => { const x = await app(); return kqSync(x.jobs); };
  await a.db.run("INSERT INTO sources(username, region, added_at) VALUES('qolda_nam', 'namangan', strftime('%s','now'))");
  const ch = (u, region, ppd = 10) => ({ username: u, title: u.toUpperCase(), region, ppd });
  reply = {
    channels: [ch("nam_a", "namangan", 30), ch("nam_b", "namangan", 20), ch("nam_c", "namangan", 15), ch("nam_d", "namangan", 12),
      ch("nam_e", "namangan", 11), ch("sam_a", "samarqand"), ch("butun_a", "butun"), ch("yomon", "noma")],
    rad: [],
  };
  let r = await sync();
  assert.deepEqual(r, { added: 6, warned: 0 }); // Namangan: 1 qo'lda + 4 avtomatik = 5
  a = await app();
  const names = (await a.db.all("SELECT username FROM sources WHERE auto=1 ORDER BY username")).map((x) => x.username);
  assert.deepEqual(names, ["butun_a", "nam_a", "nam_b", "nam_c", "nam_d", "sam_a"]);
  const note = tg.last("sendMessage");
  assert.equal(note.chat_id, ADMIN);
  assert.match(note.text, /yangi manbalar: 6 ta/);
  const btn = note.reply_markup.inline_keyboard.flat().find((b) => b.text === "❌ @sam_a");

  // admin «❌» bosdi — o'chadi va qayta qo'shilmaydi
  await handleUpdate(await app(), { update_id: 9001, callback_query: { id: "q1", from: { id: ADMIN }, data: btn.callback_data,
    message: { message_id: 50, chat: { id: ADMIN, type: "private" }, text: note.text, reply_markup: note.reply_markup } } });
  assert.equal(await (await app()).db.one("SELECT 1 AS x FROM sources WHERE username='sam_a'"), null);
  assert.ok(!tg.last("editMessageReplyMarkup").reply_markup.inline_keyboard.flat().some((b) => b.text === "❌ @sam_a"));
  r = await sync();
  assert.equal(r.added, 0);
  assert.ok(seen[1].includes("qolda_nam") && seen[1].includes("nam_a"));

  // umumiy qoida: hech narsa o'chirilmaydi — rad etgan va faolligi tushgan haqida faqat ogohlantirish
  reply = { channels: reply.channels.filter((c) => c.username !== "nam_b" && c.username !== "nam_a"), rad: ["nam_b"], agreed: [] };
  r = await sync();
  assert.deepEqual(r, { added: 1, warned: 1 }); // nam_a/nam_b endi hisobga kirmaydi → nam_e qo'shildi; nam_b haqida ogohlantirish
  a = await app();
  assert.ok(await a.db.one("SELECT 1 AS x FROM sources WHERE username='nam_b'"));
  assert.ok(await a.db.one("SELECT 1 AS x FROM sources WHERE username='nam_a'"));
  const warnMsg = tg.last("sendMessage");
  assert.match(warnMsg.text, /@nam_b .*rad etgan/);
  assert.ok(warnMsg.reply_markup.inline_keyboard.flat().some((b) => b.text === "❌ @nam_b"));
  r = await sync();
  assert.equal(r.warned, 0); // bir xil ogohlantirish qayta yuborilmaydi
  // 7 kundan beri post yo'q — ogohlantirish, o'chirilmaydi
  await a.db.run("UPDATE sources SET added_at=?, last_post_at=NULL WHERE username='nam_c'", Math.floor(Date.now() / 1000) - 8 * 86400);
  r = await sync();
  assert.equal(r.warned, 1);
  assert.match(tg.last("sendMessage").text, /@nam_c .*7 kundan beri/);
  // kelishilgan kanal — chegaradan tashqari va avval «❌» qilingan bo'lsa ham qo'shiladi
  reply = { ...reply, agreed: [{ username: "sam_a", title: "SAM A", region: "samarqand", ppd: 1 }, { username: "kel_noma", region: "noma", ppd: 0 }] };
  r = await sync();
  assert.equal(r.added, 2);
  a = await app();
  assert.equal((await a.db.one("SELECT region FROM sources WHERE username='kel_noma'")).region, "butun");
  assert.ok(await a.db.one("SELECT 1 AS x FROM sources WHERE username='sam_a'"));
  assert.match(tg.last("sendMessage").text, /🤝 SAM A/);

  // bo'sh ro'yxat kelsa hech narsa o'chirilmaydi
  reply = { channels: [], rad: [] };
  const before = (await (await app()).db.one("SELECT COUNT(*) AS c FROM sources")).c;
  for (let i = 0; i < 5; i++) await sync();
  assert.equal((await (await app()).db.one("SELECT COUNT(*) AS c FROM sources")).c, before);
});

test("takror e'lonlar: o'xshash matn va bir xil telefon+kasb; kanal reklamasi raqami hisobga olinmaydi", async () => {
  const { tokens, similar, profKey, qualityScore } = await import("../src/processor.js");
  const a = tokens("Do'konga sotuvchi qiz kerak. Maosh 4 mln so'm. Ish vaqti 9:00-18:00. Manzil: Chilonzor 5-kvartal. Tajriba shart emas. Tel: +998 90 123 45 67");
  const b = tokens("🔥 SROCHNO! Do'konga sotuvchi qiz kerak. Maosh 4 mln so'm. Ish vaqti 9:00-18:00. Manzil: Chilonzor 5-kvartal. Tajriba shart emas. Tel: 90 123 45 67 @boshqa_kanal");
  const c = tokens("Restoranga oshpaz kerak. Maosh 6 mln so'm. Smenali grafik. Manzil: Yunusobod. Tajriba 2 yil. Tel: +998 90 123 45 67");
  assert.ok(similar(a, b));
  assert.ok(!similar(a, c));
  assert.equal(profKey("Sotuvchi qiz"), profKey("sotuvchi"));
  assert.ok(profKey("Продавец").startsWith("prodave"));
  assert.equal(qualityScore({ salary_min: 4e6, location: "Chilonzor", schedule: "9-18", requirements: ["x"], benefits: [], employer: "Do'kon", phones: ["1"], profession: "sotuvchi" }), 9);
  assert.equal(qualityScore({ profession: "sotuvchi" }), 1);

  const { env, fetchImpl } = makeEnv();
  const app = await makeApp(env, { fetchImpl });
  const db = app.db;
  const ins = (text, prof, phones) => db.run("INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, profession, phones_key, created_at) VALUES(1, abs(random()) % 100000, 'namangan', 'published', ?, ?, ?, ?)",
    text, prof, phones, Math.floor(Date.now() / 1000));
  await ins("Do'konga sotuvchi qiz kerak. Maosh 4 mln so'm. Ish vaqti 9:00-18:00. Manzil: Chilonzor 5-kvartal. Tajriba shart emas.", "Sotuvchi", "901234567");
  const p = app.processor;
  assert.equal(await p.similarDuplicate(0, "SROCHNO Do'konga sotuvchi qiz kerak. Maosh 4 mln so'm. Ish vaqti 9:00-18:00. Manzil: Chilonzor 5-kvartal. Tajriba shart emas.", ["901234567"]), true);
  assert.equal(await p.professionDuplicate(0, { profession: "sotuvchi ayol", phones: ["+998 90 123 45 67"] }), true);
  assert.equal(await p.professionDuplicate(0, { profession: "oshpaz", phones: ["+998 90 123 45 67"] }), false);
  // kanalning reklama raqami: turli kasblarda uchraydi — bu raqam bo'yicha takror deb hisoblanmaydi
  await ins("Oshpaz kerak, maosh yaxshi", "Oshpaz", "901234567");
  await ins("Qorovul kerak, smenali", "Qorovul", "901234567");
  assert.equal(await p.professionDuplicate(0, { profession: "sotuvchi", phones: ["+998 90 123 45 67"] }), false);
});

test("kunlik limit kun bo'yi teng taqsimlanadi va to'liq e'lon oldin chiqadi", async () => {
  const { env, fetchImpl } = makeEnv();
  const app = await makeApp(env, { fetchImpl });
  await app.db.set("night_start", "00:00"); await app.db.set("night_end", "07:00");
  const pace = app.publisher.pace(40);
  const t = localNow();
  const left = 24 * 60 - (t.h * 60 + t.mi);
  assert.equal(pace, Math.floor(left * 60 / 40 * 0.9));
  assert.equal(app.publisher.pace(0), Infinity);
});

test("AI qo'shish: kalit boshqa xizmatniki bo'lsa (Groq o'rniga xAI) — to'g'ri xizmatga o'tadi", async () => {
  const { presetOfKey } = await import("../src/admin/aipanel.js");
  assert.equal(presetOfKey("xai-" + "a".repeat(80)), "xai");
  assert.equal(presetOfKey("gsk_" + "a".repeat(52)), "groq");
  assert.equal(presetOfKey("AIza" + "a".repeat(35)), "gemini");
  assert.equal(presetOfKey("abc"), null);
  const { env, tg, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  let a = await app();
  await a.db.set("admin_id", ADMIN);
  await handleUpdate(await app(), cbq(ADMIN, "aia:groq"));
  await handleUpdate(await app(), msg(ADMIN, "xai-" + "b".repeat(80)));
  assert.ok(tg.byMethod("sendMessage").some((m) => /xAI \(Grok\)<\/b> kaliti ekan/.test(m.text)));
  const st = await (await app()).db.one("SELECT data FROM fsm WHERE user_id=?", ADMIN);
  const d = JSON.parse(st.data);
  assert.equal(d.base_url, "https://api.x.ai/v1");
  assert.equal(d.action, "ai_add_model");
});

test("AI paket: bir so'rovda bir nechta post; paketdan tushib qolgani alohida so'raladi", async () => {
  const { extractJson, splitBatch } = await import("../src/ai.js");
  assert.deepEqual(extractJson('<think>{"x": 1} haqida o\'ylayman</think>\n{"a": 2}'), { a: 2 });
  assert.throws(() => splitBatch({ nothing: 1 }, 2));

  const { env, ai, fetchImpl } = makeEnv();
  const app = await makeApp(env, { fetchImpl });
  const db = app.db;
  await app.ai.load();
  const texts = [
    "Namangan shahridagi do'konga sotuvchi kerak. Maosh 4 mln so'm. Tel: +998 90 111 22 33",
    "Restoranga oshpaz kerak. Maosh 6 mln. Tel: +998 91 222 33 44",
    "Barga ofitsiant kerak, aroq sotiladi. Tel: +998 93 333 44 55",
    "Bu reklama emas, kursimizga yoziling. Tel: +998 94 444 55 66",
    "Omborga yukchi kerak. Kunlik 200 ming. Tel: +998 95 555 66 77",
    "Qurilishga usta kerak. Maosh kelishiladi. Tel: +998 97 666 77 88",
  ];
  const now = Math.floor(Date.now() / 1000);
  for (const [i, t] of texts.entries()) {
    await db.run("INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, created_at) VALUES(1, ?, 'namangan', 'new', ?, ?)", i + 1, t, now);
  }
  ai.calls = 0; ai.batches = 0;
  ai.dropFromBatch = 2; // AI paketda 2-postni tushirib qoldiradi
  await db.set("ai_batch", 5);
  await app.processor.processPending(10);
  // 3-post so'z filtrida rad etiladi; qolgan 5 tasi bitta paketda, tushib qolgan 2-post alohida
  assert.equal(ai.batches, 1);
  assert.equal(ai.calls, 2);
  const st = Object.fromEntries((await db.all("SELECT source_msg_id, status, reject_reason FROM posts")).map((r) => [r.source_msg_id, r.reject_reason || r.status]));
  assert.equal(st[3], "halal");
  assert.equal(st[4], "not_vacancy");
  for (const k of [1, 2, 5, 6]) assert.ok(["queued", "unrouted"].includes(st[k]), `${k}: ${st[k]}`);
  // AI qarorlari model uchun misol bo'lib saqlanadi
  assert.equal((await db.one("SELECT COUNT(*) AS n FROM ml_examples WHERE source='ai'")).n, 5);
  assert.equal((await db.one("SELECT label FROM ml_examples WHERE source='rule'")).label, "halal");
});

test("o'zini o'qitadigan model: sinovdan o'tgach faqat aniq chiqindini AI'siz rad etadi, qabul qilmaydi", async () => {
  const { features, train, predict, CONF } = await import("../src/learn.js");
  const jobs = (i) => `Do'konga sotuvchi kerak ${i}. Maosh ${3 + (i % 5)} mln so'm. Ish vaqti 9:00-18:00. Tel: +998 90 ${100 + i} 22 33`;
  const junk = (i) => `Ingliz tili kursiga yoziling ${i}! Chegirma 50%, birinchi dars bepul. Kanalga obuna bo'ling t.me/+abc${i}`;
  const ex = [];
  for (let i = 0; i < 200; i++) ex.push({ label: "ok", feats: features(jobs(i)) }, { label: "not_vacancy", feats: features(junk(i)) });
  const model = train(ex);
  const pj = predict(model, features(junk(999)));
  assert.equal(pj.label, "not_vacancy");
  assert.ok(pj.p >= CONF);
  assert.equal(predict(model, features(jobs(999))).label, "ok");

  const { env, ai, fetchImpl } = makeEnv();
  const app = await makeApp(env, { fetchImpl });
  const db = app.db;
  await app.ai.load();
  const t0 = Math.floor(Date.now() / 1000) - 1000;
  // AI qarorlari tarixi + kuzatuvdagi ishonchli bashoratlar (AI bilan mos)
  for (let i = 0; i < 400; i++) {
    const bad = i % 2 === 1;
    await db.run("INSERT INTO ml_examples(post_id, label, feats, source, pred, pred_p, created_at) VALUES(?,?,?,?,?,?,?)",
      10000 + i, bad ? "not_vacancy" : "ok", features(bad ? junk(i) : jobs(i)).join(" "), "ai", bad ? "not_vacancy" : "ok", 0.999, t0 + i);
  }
  // kuzatuv rejimida — hamma post AI'ga boradi
  await db.set("ml_mode", "shadow");
  let r = await app.learner.maintain();
  assert.equal(r.trained, true);
  assert.equal(r.trusted, true);
  assert.equal(await app.learner.trusted(), false, "shadow rejimida o'zi qaror qilmaydi");

  await db.set("ml_mode", "auto");
  await app.learner.maintain();
  assert.equal(await app.learner.trusted(), true);
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 10; i++) {
    await db.run("INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, created_at) VALUES(1, ?, 'namangan', 'new', ?, ?)", 500 + i, junk(500 + i) + ` reklama emas. Tel: +998 99 ${100 + i} 11 22`, now);
  }
  await db.run("INSERT INTO posts(source_id, source_msg_id, region, status, raw_text, created_at) VALUES(1, 600, 'namangan', 'new', ?, ?)", jobs(600), now);
  ai.calls = 0;
  await app.processor.processPending(20);
  const model10 = await db.all("SELECT reject_detail FROM posts WHERE source_msg_id BETWEEN 500 AND 509 AND reject_detail LIKE '%model%'");
  assert.equal(model10.length, 9, "10 tadan 9 tasini model o'zi rad etdi, 1 tasi nazorat uchun AI'ga bordi");
  const vac = await db.one("SELECT status FROM posts WHERE source_msg_id=600");
  assert.ok(["queued", "unrouted"].includes(vac.status), "vakansiya baribir AI orqali qabul qilinadi");
  assert.ok(ai.calls >= 1);

  // aniqlik pasaysa — model yana kuzatuvchi bo'ladi
  await db.run("UPDATE ml_examples SET label='ok' WHERE pred='not_vacancy'");
  r = await app.learner.maintain();
  assert.equal(r.trusted, false);
  assert.equal(await app.learner.trusted(), false);
});

test("kalitsiz bepul AI qo'shish (Kilo) va qo'llanmalar", async () => {
  const { PRESETS, FREE_PRESETS, guideText } = await import("../src/admin/aipanel.js");
  assert.ok(FREE_PRESETS.length >= 10, "kamida 10 ta bepul AI");
  for (const id of FREE_PRESETS) {
    const p = PRESETS[id];
    assert.ok(p.limit && p.steps.length, id);
    if (p.kind === "openai") assert.match(p.base, /^https:\/\//, id);
    assert.ok(p.model, id);
    assert.match(guideText(id), /Kalitni olish/);
  }
  const { env, fetchImpl } = makeEnv();
  const app = async () => makeApp(env, { fetchImpl });
  await (await app()).db.set("admin_id", ADMIN);
  await handleUpdate(await app(), cbq(ADMIN, "aia:kilo"));
  await handleUpdate(await app(), msg(ADMIN, "+"));
  const row = await (await app()).db.one("SELECT * FROM ai_providers WHERE name LIKE 'Kilo%'");
  assert.equal(row.api_key, "");
  assert.equal(row.model, "kilo-auto/free");
  const a = await app();
  assert.deepEqual(a.ai.headers(row), { "Content-Type": "application/json" }, "kalitsiz xizmatga Authorization yuborilmaydi");
  await handleUpdate(await app(), cbq(ADMIN, "aia:clod"));
  await handleUpdate(await app(), msg(ADMIN, "clod_test_key_1234567890"));
  await handleUpdate(await app(), msg(ADMIN, "+"));
  assert.equal((await (await app()).db.one("SELECT max_batch FROM ai_providers WHERE name='CLōD'")).max_batch, 2);
});

test("javobi qisqa xizmatda paket bo'laklarga bo'linadi", async () => {
  const { env, ai, fetchImpl } = makeEnv();
  const app = await makeApp(env, { fetchImpl });
  await app.ai.load();
  await app.db.run("UPDATE ai_providers SET max_batch=2");
  await app.ai.reload();
  ai.calls = 0; ai.batches = 0;
  const items = [1, 2, 3, 4, 5].map((i) => ({ text: `Sotuvchi ${i} kerak. Tel: +998 90 00${i} 11 22`, regionName: "Namangan" }));
  const res = await app.ai.analyzeMany(items);
  assert.equal(res.length, 5);
  assert.ok(res.every((r) => r && r.is_vacancy));
  assert.equal(ai.batches, 2);
  assert.equal(ai.calls, 3);
});

test("paketni o'qiy olmagan xizmatda paket o'zi kichrayadi va bo'laklab qayta so'raladi", async () => {
  const { env, ai, fetchImpl } = makeEnv();
  const app = await makeApp(env, { fetchImpl });
  await app.ai.load();
  const run0 = ai.run.bind(ai);
  ai.run = async (model, input) => {
    const n = [...input.messages[1].content.matchAll(/<post id=/g)].length;
    if (n > 2) { ai.calls++; return { choices: [{ message: { content: '{"results":":[{"}' }, finish_reason: "stop" }] }; }
    return run0(model, input);
  };
  const items = [1, 2, 3, 4, 5].map((i) => ({ text: `Sotuvchi ${i} kerak. Tel: +998 90 00${i} 11 22`, regionName: "Namangan" }));
  const res = await app.ai.analyzeMany(items);
  assert.equal(res.length, 5);
  assert.ok(res.every((r) => r && r.is_vacancy));
  assert.equal((await app.db.one("SELECT max_batch FROM ai_providers ORDER BY priority LIMIT 1")).max_batch, 2);
});

test("kuzatuvchi: kunduzi post kelmasa, ish ketma-ket xato bersa xabar; ertalabki hisobot", async () => {
  const { env, tg, fetchImpl } = makeEnv();
  const app = await makeApp(env, { fetchImpl });
  const db = app.db;
  await db.set("admin_id", ADMIN);
  for (let i = 1; i <= 6; i++) await db.run("INSERT INTO sources(username, title, region, active, last_ok_at, added_at) VALUES(?,?,?,1,?,?)", "manba_" + i, "Manba " + i, "namangan", Math.floor(Date.now() / 1000) - 60, 0);
  const realNow = Date.now;
  const at = (h) => { const d = new Date(realNow()); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h - 5, 0); };
  Date.now = () => at(14);
  try {
    const { Jobs } = await import("../src/jobs.js");
    const notes = [];
    const jobs = new Jobs(db, app.bot, async (t) => notes.push(t), app.publisher, { fetchImpl });
    await jobs.health();
    assert.ok(notes.some((t) => /3 soatdan beri birorta yangi post kelmadi/.test(t)));
    // ichki ish 3 marta xato
    jobs.usdRate = async () => { throw new Error("sinov xatosi"); };
    for (let i = 0; i < 3; i++) { await db.set("job_times", {}); await jobs.run(); }
    assert.ok(notes.some((t) => /«usd» 3 marta ketma-ket xato/.test(t)));
    // ertalabki hisobot (kechagi kun)
    Date.now = () => at(8) + 60000;
    await db.set("job_report", null);
    tg.clear();
    await db.run("INSERT INTO channels(chat_id, username, title, active, added_at) VALUES(-1009, 'bizda_ish_test', 'Bizda ish test', 1, 0)");
    tg.members = 42;
    await jobs.dailyReport();
    const text = notes[notes.length - 1];
    assert.match(text, /Kunlik hisobot — kecha/);
    assert.match(text, /48 soatdan beri post chiqarmagan manbalar \(6\)/);
    assert.match(text, /AI xizmat/);
    assert.match(text, /Kanallarimiz obunachilari[\s\S]*Bizda ish test: <b>42<\/b>/);
  } finally { Date.now = realNow; }
});
