// Worker kirish nuqtasi: Telegram webhook, boshqaruv navbati, taymer.
import { ensureWebhook, makeApp, webhookSecret } from "./app.js";
import { DB } from "./db.js";
import { LIMIT_TEXT_ADMIN, LIMIT_TEXT_USER, isLimitErr, limitReply } from "./usage.js";
import { handleUpdate } from "./admin/router.js";
import { SAMPLE_VACANCY } from "./ai.js";
import { fetchChannel } from "./tme.js";
import { removePosts } from "./remove.js";
import { handleSeekerUpdate } from "./seekerbot.js";
import { seekerSecret } from "./seekersetup.js";
export { Scheduler } from "./scheduler.js";

/** Sozlashdan oldin tekshiruv: t.me o'qish va AI tahlili (natija D1 ga yoziladi). */
async function selftest(app, body) {
  const out = {};
  if (Array.isArray(body.batch)) { // paket tekshiruvi: bir so'rovda bir nechta post (only — faqat bitta xizmat)
    await app.ai.load();
    if (body.only) app.ai.providers = app.ai.providers.filter((p) => p.id === Number(body.only));
    const t = Date.now();
    try {
      const r = await app.ai.analyzeMany(body.batch.slice(0, 10).map((text) => ({ text, regionName: "Namangan viloyati" })));
      out.batch = r.map((x) => (x === undefined ? "missing" : x === null ? "refused" : { v: x.is_vacancy, h: x.halal_ok, s: x.scam_suspected, t: x.title, ph: x.phones }));
    } catch (e) { out.batch_error = String(e.message); }
    out.batch_ms = Date.now() - t;
    return out;
  }
  const t0 = Date.now();
  try {
    const r = await fetchChannel(body.channel || "telegram", { fetchImpl: app.fetch });
    out.tme = { title: r.title, count: r.posts.length, last: r.posts.at(-1)?.id, ms: Date.now() - t0 };
    if (body.preview) { // oxirgi postlar asl holda qanday chiqishini ko'rish (joylanmaydi)
      out.preview = [];
      for (const p of r.posts.slice(-Number(body.preview))) {
        out.preview.push({ id: p.id, html: await app.processor.originalHtml(p.html, p.text, { language: /[а-я]{4}/i.test(p.text) && !/[ўқғҳ]/i.test(p.text) ? "ru" : "uz" }) });
      }
      if (!body.text) return out;
    }
  } catch (e) { out.tme = String(e.message); }
  const text = body.text || SAMPLE_VACANCY;
  const t1 = Date.now();
  try {
    out.check = await app.processor.checkText(text);
    out.ai = await app.ai.analyze(text, "Namangan viloyati");
  } catch (e) { out.ai_error = String(e.message); }
  out.ai_ms = Date.now() - t1;
  return out;
}

/** Joylangan postlarni asl matndan qayta yasab, kanallarda tahrirlaydi (tuzatishlardan keyin). */
async function rerender(app, ids) {
  const out = [];
  for (const id of ids.slice(0, 20)) {
    const post = await app.db.one("SELECT * FROM posts WHERE id=?", Number(id));
    if (!post?.data_json) { out.push([id, "yo'q"]); continue; }
    const rawHtml = (post.raw_html || "").replace(/&amp;nbsp;/g, " ");
    const data = JSON.parse(post.data_json);
    if (app.db.get("keep_original")) data.original_html = await app.processor.originalHtml(rawHtml, post.raw_text, data);
    await app.db.run("UPDATE posts SET raw_html=?, data_json=? WHERE id=?", rawHtml, JSON.stringify(data), post.id);
    const pubs = await app.db.all("SELECT * FROM publications WHERE post_id=? AND closed=0", post.id);
    for (const pub of pubs) await app.publisher.editPublication(pub, await app.publisher.renderFor(pub, post, data, false));
    out.push([id, pubs.length]);
  }
  return out;
}

const sched = (env) => env.SCHED.get(env.SCHED.idFromName("main"));

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === "/tg" && req.method === "POST") {
      if (!env.BOT_TOKEN) return new Response("no token", { status: 503 });
      const secret = await webhookSecret(env.BOT_TOKEN);
      if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) return new Response("forbidden", { status: 403 });
      let update;
      try { update = await req.json(); } catch { return new Response("bad", { status: 400 }); }
      let app;
      try {
        // kanalga qo'shilish/chiqish xabarlari ko'p keladi — ular uchun sozlamalar 30 soniya xotiradan olinadi
        app = await makeApp(env, update.chat_member ? { cacheMs: 30_000 } : {});
        await handleUpdate(app, update);
      } catch (e) {
        console.error("update", e);
        if (!app && !isLimitErr(e)) throw e;
        if (isLimitErr(e)) ctx.waitUntil(limitReply(env.BOT_TOKEN, update, LIMIT_TEXT_ADMIN));
      }
      if (app) ctx.waitUntil(app.db.flushUsage(30).catch(() => {}));
      ctx.waitUntil(sched(env).fetch("https://do/kick").catch(() => {}));
      return new Response("ok");
    }
    if (url.pathname === "/seeker" && req.method === "POST") {
      let app = null;
      try { app = await makeApp(env); } catch (e) {
        // baza yopiq: shu jarayonda oxirgi o'qilgan sozlamalardan token olinadi
        if (!isLimitErr(e)) throw e;
      }
      const token = app ? app.db.get("seeker_token") : DB.last?.seeker_token;
      if (!token || req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== (await seekerSecret(token))) {
        return new Response(app ? "forbidden" : "ok", { status: app ? 403 : 200 });
      }
      let update;
      try { update = await req.json(); } catch { return new Response("bad", { status: 400 }); }
      if (!app) {
        ctx.waitUntil(limitReply(token, update, LIMIT_TEXT_USER));
        return new Response("ok");
      }
      try { await handleSeekerUpdate(app, update); } catch (e) {
        console.error("seeker", e);
        if (isLimitErr(e)) ctx.waitUntil(limitReply(token, update, LIMIT_TEXT_USER));
      }
      ctx.waitUntil(app.db.flushUsage(30).catch(() => {}));
      return new Response("ok");
    }
    if (url.pathname === "/") return new Response("Bizda ish bot ishlayapti ✅", { headers: { "content-type": "text/plain; charset=utf-8" } });
    return new Response("not found", { status: 404 });
  },

  // Boshqaruv navbati (bizdaish-ctl): o'rnatish va tekshirish buyruqlari.
  async queue(batch, env) {
    for (const m of batch.messages) {
      const cmd = m.body?.cmd;
      try {
        let result;
        if (cmd === "kick") result = await (await sched(env).fetch("https://do/kick")).text();
        else if (cmd === "run") result = await (await sched(env).fetch("https://do/run")).json();
        else if (cmd === "stop") result = await (await sched(env).fetch("https://do/stop")).text();
        else if (cmd === "webhook") result = await ensureWebhook(await makeApp(env), true);
        else if (cmd === "selftest") result = await selftest(await makeApp(env), m.body);
        else if (cmd === "rerender") result = await rerender(await makeApp(env), m.body.ids || []);
        else if (cmd === "remove") result = await removePosts(await makeApp(env), m.body.ids || [], m.body.reason);
        else if (cmd === "aitest") { const app = await makeApp(env); await app.ai.load(); result = await app.ai.test(Number(m.body.id)); }
        else if (cmd === "ailist") { const app = await makeApp(env); result = await app.ai.listModels(Number(m.body.id)); }
        else if (cmd === "migrate") { const app = await makeApp(env, { migrate: true }); await app.db.migrate(); result = "ok"; }
        else result = "noma'lum buyruq";
        const app = await makeApp(env);
        await app.db.set("ctl_result", { cmd, at: Date.now(), result });
      } catch (e) {
        try { const app = await makeApp(env); await app.db.set("ctl_result", { cmd, at: Date.now(), error: String(e.stack || e) }); } catch { /* */ }
      }
      m.ack();
    }
  },
};
