// Durable Object: har 20 soniyada o'zini qayta uyg'otadigan taymer (cron o'rniga).
import { DurableObject } from "cloudflare:workers";
import { makeApp, step } from "./app.js";
import { now } from "./db.js";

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
    const n = ((await this.ctx.storage.get("n")) || 0) + 1;
    await this.ctx.storage.put("n", n);
    let res;
    try {
      const app = await makeApp(this.env);
      res = await step(app, n);
      const prev = (await this.ctx.storage.get("last"))?.errors || [];
      if (n % 15 === 0 || JSON.stringify(prev) !== JSON.stringify(res.errors)) await app.db.set("sched_status", res);
    } catch (e) {
      console.error("tick", e);
      res = { n, at: now(), errors: [String(e.message || e)] };
    }
    await this.ctx.storage.put("last", res);
    return res;
  }
}
