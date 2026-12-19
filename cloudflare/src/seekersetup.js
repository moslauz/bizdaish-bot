// Ish izlovchilar botini sozlash: webhook, buyruqlar, tavsif.
import { ALLOWED_UPDATES, sha256hex, webhookSecret } from "./app.js";
import { now } from "./db.js";
import { Bot } from "./tg.js";

export const seekerSecret = (token) => webhookSecret("seeker:" + token);

const DESCRIPTION = "Bizda ish — O'zbekiston bo'yicha vakansiyalar.\n\n🔎 Kasb va joy bo'yicha qidiring\n🔔 Sizga mos yangi vakansiya chiqishi bilan xabar oling\n📄 Ixtiyoriy rezyume\n\nBoshlash uchun /start bosing.";
const SHORT = "O'zbekiston bo'yicha vakansiyalar: qidiruv va mos ish haqida xabar.";
const COMMANDS = [
  { command: "start", description: "Boshlash" }, { command: "qidirish", description: "Vakansiya qidirish" },
  { command: "sozlamalar", description: "Viloyat, kasb, xabar usuli" }, { command: "rezyume", description: "Rezyume (ixtiyoriy)" },
  { command: "help", description: "Yordam" }, { command: "stop", description: "Xabarlarni to'xtatish" },
];

/** Webhook va bot sozlamalarini tekshiradi (6 soatda bir) yoki majburan qayta o'rnatadi. */
export async function ensureSeekerWebhook(app, force = false) {
  const { env, db } = app;
  const token = db.get("seeker_token");
  if (!token || !env.PUBLIC_URL) return null;
  const url = env.PUBLIC_URL.replace(/\/$/, "") + "/seeker";
  const secret = await seekerSecret(token);
  const key = (await sha256hex(url + secret + "v1")).slice(0, 16);
  const st = db.get("seeker_webhook") || {};
  if (!force && st.key === key && now() - (st.checked || 0) < 6 * 3600) return st;
  const bot = new Bot(token, app.fetch);
  try {
    const me = await bot.call("getMe");
    await bot.call("setWebhook", { url, secret_token: secret, allowed_updates: ALLOWED_UPDATES, max_connections: 20 });
    if (force || st.key !== key) {
      await bot.call("setMyCommands", { commands: COMMANDS });
      try { await bot.call("setMyDescription", { description: DESCRIPTION }); } catch { /* */ }
      try { await bot.call("setMyShortDescription", { short_description: SHORT }); } catch { /* */ }
    }
    const out = { key, checked: now(), ok: true, bot_username: me.username, error: null };
    await db.set("seeker_webhook", out);
    await db.set("seeker_username", me.username);
    return out;
  } catch (e) {
    const out = { key: null, checked: now(), ok: false, error: e.message };
    await db.set("seeker_webhook", out);
    return out;
  }
}
