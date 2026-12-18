// Admin panel: 🤖 AI xizmatlari — qo'shish, sinash, tartib, to'xtatish, o'chirish.
import { AIError, KINDS, maskKey } from "../ai.js";
import { now } from "../db.js";
import { back, confirm, esc, kb, on, onInput } from "./core.js";

// [tur, nom, base_url, tavsiya model, kalit olish yo'riqnomasi]
export const PRESETS = {
  groq: ["openai", "Groq", "https://api.groq.com/openai/v1", "llama-3.3-70b-versatile", "console.groq.com/keys → Create API Key (bepul, karta shart emas)"],
  gemini: ["gemini", "Gemini", "", KINDS.gemini.model, "aistudio.google.com/apikey → Create API key (bepul limit bor)"],
  claude: ["claude", "Claude", "", KINDS.claude.model, "platform.claude.com → API Keys → Create Key (pullik, Visa/Mastercard kerak)"],
  openrouter: ["openai", "OpenRouter", "https://openrouter.ai/api/v1", "", "openrouter.ai/keys → Create Key (bepul modellar nomi «:free» bilan tugaydi)"],
  workers_ai: ["workers_ai", "Cloudflare AI", "", KINDS.workers_ai.model, ""],
  xai: ["openai", "xAI (Grok)", "https://api.x.ai/v1", "", "console.x.ai → API Keys (pullik: hisobda kredit bo'lishi kerak)"],
  openai: ["openai", "OpenAI-mos", "", "", "xizmat saytidagi API Keys bo'limidan"],
};
// kalit boshlanishiga qarab xizmatni aniqlash (Groq va Grok kabi nomlar chalkashmasin)
const KEY_PREFIX = [["gsk_", "groq"], ["xai-", "xai"], ["AIza", "gemini"], ["sk-or-", "openrouter"], ["sk-ant-", "claude"]];
export const presetOfKey = (key) => (KEY_PREFIX.find(([p]) => key.startsWith(p)) || [])[1] || null;
const KEY_WARNING = "🔐 Kalitni faqat shu botga yuboring — boshqa hech kimga, hech qaysi chatga bermang. Bot xabaringizni o'qigach darhol o'chirib tashlaydi.";

function ago(ts) {
  if (!ts) return "—";
  const d = now() - ts;
  if (d < 3600) return `${Math.floor(d / 60)} daq oldin`;
  if (d < 86400) return `${Math.floor(d / 3600)} soat oldin`;
  return `${Math.floor(d / 86400)} kun oldin`;
}
const restText = (until) => {
  const s = until - now();
  return s > 3600 ? `${Math.ceil(s / 3600)} soat dam` : `${Math.ceil(s / 60)} daq dam`;
};

async function aiList(ctx) {
  const { db } = ctx;
  const rows = await db.all("SELECT * FROM ai_providers ORDER BY priority, id");
  const lines = ["🤖 <b>AI xizmatlari</b>", "",
    `AI tekshiruvi: ${db.get("ai_enabled") ? "✅ yoqilgan" : "❌ o'chirilgan"}`,
    "Xizmatlar tartib bo'yicha sinanadi: birinchisi ishlamasa (limit, xato) — keyingisi.",
    "Hammasi ishlamasa — postlar tekshiruvsiz chiqmaydi, AI qayta ishlaguncha kutib turadi.", ""];
  const buttons = [];
  rows.forEach((r, i) => {
    const resting = r.active && r.skip_until > now();
    lines.push(`${i + 1}. ${!r.active ? "⏸" : resting ? "⏳" : "✅"} <b>${esc(r.name)}</b> — <code>${esc(r.model)}</code>`);
    lines.push(`    ✔ ${r.ok_count} · ✖ ${r.fail_count}` + (resting ? ` · ⏳ ${restText(r.skip_until)}` : ""));
    buttons.push([[`${i + 1}. ${r.name.slice(0, 30)}`, `aiv:${r.id}`]]);
  });
  if (!rows.length) lines.push("Hozircha AI qo'shilmagan. «➕ AI qo'shish» tugmasini bosing.");
  lines.push("", "✅ faol · ⏳ vaqtincha dam olmoqda (limit/xato) · ⏸ to'xtatilgan",
    "", "💡 Bepul Cloudflare AI kuniga ~80–100 ta postga yetadi. Ko'proq post bo'lsa, bepul <b>Groq</b> yoki <b>Gemini</b> kalitini qo'shing.");
  await ctx.show(lines.join("\n"), kb([...buttons, [["➕ AI qo'shish", "aia"]], back()]));
}
on("ai", aiList);

async function aiView(ctx, pid, note = "", fresh = false) {
  const r = await ctx.db.one("SELECT * FROM ai_providers WHERE id=?", pid);
  if (!r) return ctx.show("Xizmat topilmadi.", kb([back("ai")]));
  const kind = KINDS[r.kind] || KINDS.openai;
  const lines = [
    `🤖 <b>${esc(r.name)}</b>`, "",
    `Turi: ${kind.title}`,
    `Model: <code>${esc(r.model)}</code>`,
  ];
  if (r.kind !== "workers_ai") lines.push(`Kalit: <code>${maskKey(r.api_key)}</code>`);
  if (r.base_url) lines.push(`Manzil: <code>${esc(r.base_url)}</code>`);
  lines.push(
    `Holat: ${r.active ? "✅ faol" : "⏸ to'xtatilgan"}` + (r.skip_until > now() ? ` · ⏳ ${restText(r.skip_until)}` : ""),
    `Rasmni ko'ra oladimi (reklama uchun): ${kind.vision ? "ha" : "yo'q"}`,
    `Muvaffaqiyatli: ${r.ok_count} (oxirgisi ${ago(r.last_ok_at)})`,
    `Xatolar: ${r.fail_count}`,
  );
  if (r.last_error) lines.push(`Oxirgi xato (${ago(r.last_error_at)}): ${esc(r.last_error)}`);
  if (note) lines.push("", note);
  const rows = [
    [["🧪 Sinash", `aix:${pid}`], ["⬆️ Birinchi qilish", `aiu:${pid}`]],
    [[r.active ? "⏸ To'xtatish" : "▶️ Yoqish", `aip:${pid}`], ["🧠 Model", `aim:${pid}`]],
    r.kind === "workers_ai" ? [["📃 Modellar ro'yxati", `ail:${pid}`]] : [["🔑 Kalitni almashtirish", `aik:${pid}`], ["📃 Modellar ro'yxati", `ail:${pid}`]],
    [["🗑 O'chirish", `aid:${pid}`]],
    back("ai"),
  ];
  if (fresh) await ctx.reply(lines.join("\n"), kb(rows));
  else await ctx.show(lines.join("\n"), kb(rows));
}
on("aiv:", (ctx, [id]) => aiView(ctx, Number(id)));

on("aix:", async (ctx, [id]) => {
  await ctx.answer("🧪 Sinalmoqda…");
  let note;
  try { note = await ctx.app.ai.test(Number(id)); } catch (e) { note = `❌ Ishlamadi: ${esc(e.message)}`; }
  await aiView(ctx, Number(id), note);
});
on("aiu:", async (ctx, [id]) => {
  const m = await ctx.db.one("SELECT COALESCE(MIN(priority), 0) AS m FROM ai_providers");
  await ctx.db.run("UPDATE ai_providers SET priority=? WHERE id=?", m.m - 10, Number(id));
  await aiList(ctx);
});
on("aip:", async (ctx, [id]) => {
  await ctx.db.run("UPDATE ai_providers SET active=1-active, skip_until=0 WHERE id=?", Number(id));
  await aiView(ctx, Number(id));
});
on("aid:", async (ctx, [id]) => {
  const r = await ctx.db.one("SELECT name FROM ai_providers WHERE id=?", Number(id));
  await ctx.show(`🗑 <b>${esc(r?.name || "?")}</b> o'chirilsinmi? Kalit ham o'chadi.`, confirm(`aidy:${id}`, `aiv:${id}`));
});
on("aidy:", async (ctx, [id]) => {
  await ctx.db.run("DELETE FROM ai_providers WHERE id=?", Number(id));
  await aiList(ctx);
});
on("ail:", async (ctx, [id]) => {
  await ctx.answer("📃 Olinmoqda…");
  let note;
  try {
    const models = await ctx.app.ai.listModels(Number(id));
    const shown = models.slice(0, 40);
    note = models.length
      ? "📃 <b>Modellar</b> (nusxa olish uchun bosing):\n" + shown.map((m) => `<code>${esc(m)}</code>`).join("\n")
        + (models.length > shown.length ? `\n… yana ${models.length - shown.length} ta` : "")
      : "Ro'yxat bo'sh.";
  } catch (e) {
    note = `❌ Ro'yxatni olib bo'lmadi: ${esc(e.message)}`;
  }
  await aiView(ctx, Number(id), note);
});
on("aim:", async (ctx, [id]) => {
  const r = await ctx.db.one("SELECT model FROM ai_providers WHERE id=?", Number(id));
  await ctx.ask("ai_model", `🧠 Yangi model nomini yuboring.\nHozirgi: <code>${esc(r?.model || "")}</code>\nMavjud nomlar: «📃 Modellar ro'yxati» tugmasida.`, { pid: Number(id) });
});
const validModel = (m) => m && m.length <= 200 && !/\s/.test(m);
onInput("ai_model", async (ctx, data, msg) => {
  const model = (msg.text || "").trim().replace(/^models\//, "");
  if (!validModel(model)) return ctx.reply("Model nomi bo'sh joysiz bo'lishi kerak, masalan: <code>gemini-2.5-flash</code>");
  await ctx.db.run("UPDATE ai_providers SET model=?, skip_until=0 WHERE id=?", model, data.pid);
  await ctx.clearState();
  await afterSave(ctx, data.pid);
});
on("aik:", (ctx, [id]) => ctx.ask("ai_rekey", "🔑 Yangi API kalitni yuboring.\n\n" + KEY_WARNING, { pid: Number(id) }));

/** Kalitni oladi va xabarni darhol o'chiradi. */
async function takeKey(ctx, msg) {
  const key = (msg.text || "").trim();
  await ctx.deleteIncoming();
  if (!key || /\s/.test(key) || key.length < 10 || key.length > 400) {
    await ctx.reply("Bu API kalitga o'xshamaydi. Qaytadan yuboring yoki /cancel.");
    return null;
  }
  await ctx.reply("🔐 Kalit qabul qilindi, xabaringiz o'chirildi.");
  return key;
}
onInput("ai_rekey", async (ctx, data, msg) => {
  const key = await takeKey(ctx, msg);
  if (!key) return;
  await ctx.db.run("UPDATE ai_providers SET api_key=?, skip_until=0 WHERE id=?", key, data.pid);
  await ctx.clearState();
  await afterSave(ctx, data.pid);
});

// ======================================================================= qo'shish
on("aia", (ctx) => ctx.show("➕ <b>Qaysi AI xizmatini qo'shamiz?</b>\n\n"
  + "• <b>Groq</b>, <b>Gemini</b> — bepul limiti katta (tavsiya).\n"
  + "• <b>Claude</b> — eng aniq, pullik.\n"
  + "• <b>Cloudflare AI</b> — kalitsiz, bepul (kunlik limiti kichik).\n"
  + "• <b>OpenRouter</b> / <b>Boshqa</b> — OpenAI formatidagi istalgan API.\n\n"
  + "Bir nechtasini qo'shsangiz, biri ishlamay qolsa — keyingisi ishlaydi.",
kb([
  [["Groq", "aia:groq"], ["Gemini", "aia:gemini"]],
  [["Claude", "aia:claude"], ["Cloudflare AI", "aia:workers_ai"]],
  [["OpenRouter", "aia:openrouter"], ["xAI (Grok)", "aia:xai"]],
  [["Boshqa (OpenAI-mos)", "aia:openai"]],
  back("ai"),
])));

on("aia:", async (ctx, [preset]) => {
  const p = PRESETS[preset];
  if (!p) return ctx.answer();
  const [kind, name, baseUrl, model, howto] = p;
  const data = { kind, name, base_url: baseUrl, model };
  if (kind === "workers_ai") {
    await ctx.setState({ action: "ai_add_model", ...data, api_key: "" });
    await ctx.reply(`🧠 Cloudflare AI uchun model nomini yuboring.\nTavsiya: <code>${esc(model)}</code> — uni tanlash uchun <code>+</code> yuboring.\n\n<i>Bekor qilish: /cancel</i>`);
    return ctx.answer();
  }
  if (preset === "openai") {
    return ctx.ask("ai_add_url", "🌐 API manzilini (base URL) yuboring, masalan:\n<code>https://api.deepseek.com/v1</code>\n(oxirida <code>/chat/completions</code> bo'lmasin)", data);
  }
  await ctx.ask("ai_add_key", `🔑 <b>${name}</b> API kalitini yuboring.\n\nQayerdan olinadi: ${howto}\n\n${KEY_WARNING}`, data);
});

onInput("ai_add_url", async (ctx, data, msg) => {
  const url = (msg.text || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  if (!/^https?:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(url)) return ctx.reply("Manzil <code>https://</code> bilan boshlanishi kerak. Qaytadan yuboring.");
  await ctx.updateState({ action: "ai_add_key", base_url: url, name: url.split("/")[2] });
  await ctx.reply(`🔑 API kalitini yuboring.\n\n${KEY_WARNING}\n\n<i>Bekor qilish: /cancel</i>`);
});
onInput("ai_add_key", async (ctx, data, msg) => {
  const key = await takeKey(ctx, msg);
  if (!key) return;
  const real = presetOfKey(key);
  if (real && PRESETS[real][1] !== data.name) {
    const [kind, name, base_url, model] = PRESETS[real];
    data = { ...data, kind, name, base_url, model };
    await ctx.updateState({ kind, name, base_url, model });
    await ctx.reply(`ℹ️ Bu <b>${esc(name)}</b> kaliti ekan — ${esc(name)} sifatida qo'shiladi.`);
  }
  await ctx.updateState({ action: "ai_add_model", api_key: key });
  const hint = data.model ? `Tavsiya: <code>${esc(data.model)}</code> — uni tanlash uchun <code>+</code> yuboring.` : "Model nomini xizmat saytidan oling.";
  await ctx.reply(`🧠 Model nomini yuboring.\n${hint}\n\n<i>Bekor qilish: /cancel</i>`);
});
onInput("ai_add_model", async (ctx, data, msg) => {
  let model = (msg.text || "").trim().replace(/^models\//, "");
  if (model === "+" && data.model) model = data.model;
  if (model === "+" || !validModel(model)) return ctx.reply("Model nomini bo'sh joysiz yuboring.");
  const same = (await ctx.db.all("SELECT name FROM ai_providers")).filter((p) => p.name === data.name || p.name.startsWith(data.name + " ")).length;
  const name = data.name + (same ? ` ${same + 1}` : "");
  const pid = await ctx.app.ai.add(data.kind, name, data.api_key, model, data.base_url || "");
  await ctx.clearState();
  await afterSave(ctx, pid, true);
});

async function afterSave(ctx, pid, added = false) {
  await ctx.app.ai.reload();
  await ctx.reply("✅ Saqlandi. 🧪 Sinab ko'rilmoqda…");
  let note;
  try {
    note = await ctx.app.ai.test(pid);
  } catch (e) {
    if (!(e instanceof AIError)) throw e;
    note = `❌ Sinovdan o'tmadi: ${esc(e.message)}\nKalit, model nomi yoki manzilni tekshirib, «🔑»/«🧠» tugmalari bilan tuzating.`;
  }
  if (added) note += "\n\nYangi xizmat ro'yxat oxiriga qo'shildi (zaxira). Birinchi qilish uchun «⬆️» ni bosing.";
  await aiView(ctx, pid, note, true);
}
