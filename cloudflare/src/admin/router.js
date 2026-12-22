// Telegram yangilanishlarini tarqatish: admin tekshiruvi, buyruqlar, tugmalar, matn kiritish.
import { Ctx, UserError, commandHandler, findCallback, inputHandler, mainMenu } from "./core.js";
import "./panel.js";
import "./content.js";
import "./ads.js";
import "./aipanel.js";
import "./setup.js";
import "./seekpanel.js";
import "./emppanel.js";
import "./leadpanel.js";
import { onMyChatMember } from "./panel.js";
import { emergencyRequest } from "./content.js";
import { onChannelMember } from "../seekerbot.js";
import { LIMIT_TEXT_ADMIN, isLimitErr } from "../usage.js";

const mainAdmin = (app) => Number(app.env.ADMIN_ID || app.db.get("admin_id")) || null;


export async function handleUpdate(app, update) {
  if (update.my_chat_member) return onMyChatMember(app, update.my_chat_member);
  // kanalga kimdir qo'shildi/chiqdi — ish izlovchilar botining majburiy obunasi uchun
  if (update.chat_member) return onChannelMember(app, update.chat_member);
  const ctx = new Ctx(app, update);
  if (!ctx.from || !ctx.msg) return;
  if (update.message && update.message.chat.type !== "private") return;
  const text = update.message?.text || "";
  const cmd = /^\/([a-z_]+)(?:@\w+)?(?:\s+(.*))?$/i.exec(text.trim());

  // Egasi hali belgilanmagan: /start <kod> bilan birinchi marta egallanadi.
  if (!mainAdmin(app)) {
    if (cmd && cmd[1] === "start" && cmd[2] && cmd[2].trim() === app.db.get("claim_code")) {
      await app.db.set("admin_id", ctx.userId);
      await app.db.set("claim_code", null);
      await ctx.reply("✅ Siz bot egasi (admin) sifatida belgilandingiz!\nEndi /start bosing.");
    } else if (update.message) {
      await ctx.reply("Bu bot hali sozlanmagan. Egasi /start va maxsus kodni yuborishi kerak.");
    }
    return;
  }

  if (!app.admins().includes(ctx.userId)) {
    const backup = Number(app.env.BACKUP_ADMIN_ID || app.db.get("backup_admin_id"));
    if (update.message) {
      if (backup && ctx.userId === backup) {
        if (cmd && cmd[1] === "favqulodda") return emergencyRequest(ctx);
        return ctx.reply("🔐 Siz zaxira adminsiz. Favqulodda holatda /favqulodda buyrug'ini yuboring.");
      }
      return ctx.reply(`Bu bot faqat administrator uchun.\nSizning ID raqamingiz: <code>${ctx.userId}</code>`);
    }
    return ctx.answer();
  }

  try {
    if (ctx.cb) {
      const [fn, args] = findCallback(ctx.cb.data || "");
      if (fn) await fn(ctx, args);
      await ctx.answer();
      return;
    }
    if (cmd) {
      const fn = commandHandler(cmd[1].toLowerCase());
      if (fn) {
        if (cmd[1] !== "cancel") await ctx.clearState();
        return await fn(ctx, cmd[2] || "");
      }
    }
    const st = await ctx.state();
    if (st) {
      const fn = inputHandler(st.action);
      if (!fn) return ctx.clearState();
      return await fn(ctx, st, update.message);
    }
    await ctx.reply("Menyu uchun /start bosing.", mainMenu());
  } catch (e) {
    if (e instanceof UserError) return ctx.reply("⚠️ " + e.message);
    // baza limiti tugagan: xom xato o'rniga tushunarli xabar
    if (isLimitErr(e)) { await ctx.answer(); return ctx.reply(LIMIT_TEXT_ADMIN + "\n\nHozir o'zgartirish saqlanmaydi; ko'rish mumkin."); }
    console.error("admin", e);
    await ctx.reply(`⚠️ Xato: ${String(e.message || e).slice(0, 300)}`);
    await ctx.answer();
  }
}
