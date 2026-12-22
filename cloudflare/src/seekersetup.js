// Ish izlovchilar botini sozlash: webhook, buyruqlar, tavsif.
import { sha256hex, webhookSecret } from "./app.js";

// izlovchilar boti: inline qidiruv ham (BotFather'da /setinline yoqilgan bo'lsa ishlaydi)
const SEEKER_UPDATES = ["message", "callback_query", "my_chat_member", "inline_query"];
import { now } from "./db.js";
import { Bot } from "./tg.js";

export const seekerSecret = (token) => webhookSecret("seeker:" + token);

const DESCRIPTION = "Bizda ish — O'zbekiston bo'yicha eng yangi vakansiyalar.\n\n📋 Viloyatingizdagi vakansiyalar bitta kartochkada\n👍 Yoqqanini belgilang — o'xshash yangi e'lonlar chiqishi bilan xabar beraman\n🔎 Istalgan kasb bo'yicha qidiruv\n\nBoshlash uchun /start bosing.";
const SHORT = "O'zbekiston bo'yicha vakansiyalar: sizga mos ishni o'zi topib yuboradi.";
const COMMANDS = [{ command: "start", description: "Vakansiyalar" }];

/** Webhook va bot sozlamalarini tekshiradi (6 soatda bir) yoki majburan qayta o'rnatadi. */
export async function ensureSeekerWebhook(app, force = false) {
  const { env, db } = app;
  const token = db.get("seeker_token");
  if (!token || !env.PUBLIC_URL) return null;
  const url = env.PUBLIC_URL.replace(/\/$/, "") + "/seeker";
  const secret = await seekerSecret(token);
  const key = (await sha256hex(url + secret + "v3" + SEEKER_UPDATES.join(","))).slice(0, 16);
  const st = db.get("seeker_webhook") || {};
  if (!force && st.key === key && now() - (st.checked || 0) < 6 * 3600) return st;
  const bot = new Bot(token, app.fetch);
  try {
    const me = await bot.call("getMe");
    await bot.call("setWebhook", { url, secret_token: secret, allowed_updates: SEEKER_UPDATES, max_connections: 20 });
    if (force || st.key !== key) {
      await bot.call("setMyCommands", { commands: COMMANDS });
      try { await bot.call("setMyDescription", { description: DESCRIPTION }); } catch { /* */ }
      try { await bot.call("setMyShortDescription", { short_description: SHORT }); } catch { /* */ }
    }
    const out = { key, checked: now(), ok: true, bot_username: me.username, inline: !!me.supports_inline_queries, error: null };
    await db.set("seeker_webhook", out);
    await db.set("seeker_username", me.username);
    return out;
  } catch (e) {
    const out = { key: null, checked: now(), ok: false, error: e.message };
    await db.set("seeker_webhook", out);
    return out;
  }
}
