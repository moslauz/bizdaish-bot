// Admin panel: birinchi sozlash ro'yxati.
import { back, kb, on, onCommand } from "./core.js";

/** [bajarilganmi, nomi, tugma] ro'yxati. */
export async function checklist(ctx) {
  const { db } = ctx;
  await ctx.app.ai.load();
  const one = async (sql) => (await db.one(sql)).c;
  const ch = await one("SELECT COUNT(*) AS c FROM channels WHERE active=1");
  const rt = await one("SELECT COUNT(*) AS c FROM routes");
  const src = await one("SELECT COUNT(*) AS c FROM sources");
  const btn = (db.get("buttons") || []).flat().filter((b) => b.url && b.url !== "{share}").length;
  return [
    [ctx.app.ai.available || !db.get("ai_enabled"), "Kamida bitta AI (Cloudflare AI avtomatik qo'shilgan)", "ai"],
    [ch > 0, "Botni kanallaringizga admin qilish", "ch"],
    [!!db.get("general_channel_id"), "Umumiy kanalni belgilash", "ch"],
    [rt > 0, "Viloyatlarni kanallarga yo'naltirish", "rt"],
    [src > 0, "Hamkor kanallarni (manbalarni) qo'shish", "rg"],
    [!!db.get("image_file_id"), "Standart suratni yuklash", "sei"],
    [!!db.get("signature"), "Imzoni yozish", "ses"],
    [btn >= 2, "Tugmalar havolalarini kiritish (jild, e'lon berish)", "seb"],
  ];
}

export async function setupSummary(ctx) {
  const items = await checklist(ctx);
  const left = items.filter((i) => !i[0]).length;
  return left ? `\n\n🧭 Sozlash: ${items.length - left}/${items.length} bajarildi. «🧭 Sozlash ro'yxati» tugmasini bosing.` : "";
}

async function setupView(ctx) {
  const items = await checklist(ctx);
  const lines = ["🧭 <b>Sozlash ro'yxati</b>", "", "Tartib bilan bajaring — har birining tugmasi pastda.", ""];
  const buttons = [];
  items.forEach(([done, name, cb], i) => {
    lines.push(`${done ? "✅" : "⬜️"} ${i + 1}. ${name}`);
    if (!done) buttons.push([[`${i + 1}. ${name}`.slice(0, 60), cb]]);
  });
  if (items.every((i) => i[0])) lines.push("", "🎉 Hammasi tayyor! Tizim avtonom ishlayapti.");
  await ctx.show(lines.join("\n"), kb([...buttons, back()]));
}
on("setup", setupView);
onCommand("sozlash", setupView);
