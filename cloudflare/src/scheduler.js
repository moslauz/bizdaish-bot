// Durable Object: har 20 soniyada o'zini qayta uyg'otadigan taymer (cron o'rniga).
import { DurableObject } from "cloudflare:workers";
import { makeApp, step } from "./app.js";
import { now } from "./db.js";
import { LIMIT_TEXT_ADMIN, isLimitErr, nextReset, tgDirect, utcDay } from "./usage.js";

export const PERIOD_MS = 20_000;

export class Scheduler extends DurableObject {
  async ensureAlarm() {
    const a = await this.ctx.storage.getAlarm();
    if (!a || a < Date.now() - 60_000) await this.ctx.storage.setAlarm(Date.now() + 1000);
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path !== "/stop") await this.ensureAlarm();
    if (path === "/run") {
      const res = await this.tick();
      return Response.json(res);
    }
    if (path === "/stop") {
      await this.ctx.storage.deleteAlarm();
      return new Response("stopped");
    }
    return new Response("ok");
  }

  async alarm() {
    // Avval keyingi uyg'onishni belgilaymiz — xato bo'lsa ham tsikl to'xtamaydi.
    await this.ctx.storage.setAlarm(Date.now() + PERIOD_MS);
    await this.tick();
  }

  async tick() {
    // Oldingi qadam hali tugamagan bo'lsa (masalan, AI sekin javob bersa), ustma-ust ishlamaymiz.
    if (this.busy && Date.now() - this.busy < 120_000) return { skipped: true };
    this.busy = Date.now();
    try {
      return await this.tickInner();
    } finally {
      this.busy = 0;
    }
  }

  async tickInner() {
    const st = this.ctx.storage;
    const n = ((await st.get("n")) || 0) + 1;
    await st.put("n", n);
    let res, app = null, fatal = null;
    try {
      app = await makeApp(this.env, { cacheMs: 60_000 });
      const usage = await st.get("usage");
      app.usage = usage;
      res = await step(app, n);
      const prev = (await st.get("last"))?.errors || [];
      if (n % 15 === 0 || JSON.stringify(prev) !== JSON.stringify(res.errors)) await app.db.set("sched_status", res);
    } catch (e) {
      console.error("tick", e);
      fatal = e;
      res = { n, at: now(), errors: [String(e.message || e)] };
    }
    // o'qish/yozishlarni hisobga yozish — 3 qadamda bir (yozish limitini tejash), oradagilar xotirada yig'iladi
    if (app) {
      this.carry ||= { r: 0, w: 0 };
      this.carry.r += app.db.reads; this.carry.w += app.db.writes;
      if (n % 3 === 0) {
        app.db.reads = this.carry.r; app.db.writes = this.carry.w;
        this.carry = { r: 0, w: 0 };
        try {
          const total = await app.db.flushUsage();
          if (total) await st.put("usage", { day: utcDay(), reads: total, writes: app.db.dayWrites || 0 });
        } catch (e) {
          if (isLimitErr(e)) fatal ||= e;
        }
      }
    }
    await st.put("last", res);
    await this.limitGuard(app, res, fatal);
    return res;
  }

  /** Baza limiti tugaganda: adminga bazasiz xabar va 00:00 UTC gacha kutish (30 daqiqada bir tekshiradi). */
  async limitGuard(app, res, fatal) {
    const st = this.ctx.storage;
    const hit = isLimitErr(fatal) || (res.errors || []).some(isLimitErr);
    const blocked = await st.get("blocked");
    if (hit) {
      if (!blocked) {
        await st.put("blocked", { at: Date.now(), until: nextReset() });
        await this.tellAdmins(LIMIT_TEXT_ADMIN);
      }
      await st.setAlarm(Math.min(nextReset(), Date.now() + 30 * 60_000));
      return;
    }
    if (blocked && app && !fatal) {
      await st.delete("blocked");
      await this.tellAdmins("✅ Baza yana ishlayapti, bot odatdagi rejimga qaytdi.");
    }
    if (app && (!(await st.get("admins_at")) || res.n % 90 === 0)) {
      await st.put("admins", app.admins());
      await st.put("admins_at", Date.now());
    }
  }

  async tellAdmins(text) {
    const ids = (await this.ctx.storage.get("admins")) || [Number(this.env.ADMIN_ID)].filter(Boolean);
    for (const id of ids) await tgDirect(this.env.BOT_TOKEN, "sendMessage", { chat_id: id, text });
  }
}
