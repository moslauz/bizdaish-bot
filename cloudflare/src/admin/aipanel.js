// Admin panel: 🤖 AI xizmatlari — qo'shish, sinash, tartib, to'xtatish, o'chirish.
import { AIError, KINDS, maskKey } from "../ai.js";
import { now } from "../db.js";
import { back, confirm, esc, kb, on, onInput } from "./core.js";

// Bepul va pullik AI xizmatlari: qo'shish uchun tayyor sozlamalar va o'zbekcha qo'llanma.
// Ma'lumotlar 2026-yil noyabr–dekabrdagi holat bo'yicha; limitlar o'zgarib turadi.
// free: bepul · keyless: kalitsiz ishlaydi · batch: bir so'rovdagi eng ko'p post (javob uzunligi kichik bo'lsa)
export const PRESETS = {
  gemini: {
    kind: "gemini", name: "Gemini", base: "", model: KINDS.gemini.model, free: true,
    limit: "kunlik limit modelga qarab (AI Studio'da ko'rinadi), karta kerak emas",
    steps: ["aistudio.google.com/apikey saytini oching va Google akkaunt bilan kiring.",
      "«Create API key» tugmasini bosing, loyiha tanlang (yoki yangisini yarating).",
      "Chiqqan kalitni nusxalang (AIza… bilan boshlanadi)."],
    note: "Bepul rejimda Google so'rovlardan o'z xizmatlarini yaxshilashda foydalanishi mumkin (postlar ochiq kanal matni — muammo emas).",
  },
  groq: {
    kind: "openai", name: "Groq", base: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b", free: true,
    limit: "daqiqasiga 30, kuniga 1000 so'rov, kuniga 200 ming token",
    steps: ["console.groq.com saytiga kiring (Google yoki e-pochta bilan).",
      "Chap menyuda «API Keys» → «Create API Key», nom bering (masalan bizdaish).",
      "Kalitni darhol nusxalang (gsk_… bilan boshlanadi) — keyin qayta ko'rsatilmaydi."],
    note: "Karta kerak emas. Juda tez ishlaydi.",
  },
  workers_ai: {
    kind: "workers_ai", name: "Cloudflare AI", base: "", model: KINDS.workers_ai.model, free: true, keyless: true,
    limit: "kuniga 10 000 «neuron» (~100 post)",
    steps: ["Hech narsa qilish shart emas — bot Cloudflare'da ishlaydi, kalit kerak emas."],
    note: "Limit har kuni 05:00 da (Toshkent vaqti) yangilanadi.",
  },
  openrouter: {
    kind: "openai", name: "OpenRouter", base: "https://openrouter.ai/api/v1", model: "google/gemma-4-26b-a4b-it:free", free: true,
    limit: "kuniga 50 so'rov (bir marta 10$ to'ldirilsa — kuniga 1000), daqiqasiga 20",
    steps: ["openrouter.ai saytida ro'yxatdan o'ting.",
      "openrouter.ai/keys → «Create Key».",
      "Kalitni nusxalang (sk-or-… bilan boshlanadi).",
      "Faqat nomi «:free» bilan tugaydigan modellar bepul."],
    note: "Bepul modellar ro'yxati tez-tez o'zgaradi: model ishlamasa «📃 Modellar ro'yxati» dan «:free» bilan tugaydiganini tanlang.",
  },
  zai: {
    kind: "openai", name: "Z.ai (GLM)", base: "https://api.z.ai/api/paas/v4", model: "glm-4.7-flash", free: true,
    limit: "butunlay bepul (GLM-4.7-Flash), bir vaqtda 1 ta so'rov",
    steps: ["z.ai saytida ro'yxatdan o'ting (e-pochta yoki Google).",
      "z.ai/manage-apikey/apikey-list sahifasida «Add new API key».",
      "Kalitni nusxalang."],
    note: "Tijoriy foydalanish ruxsat etilgan. Bir vaqtda faqat 1 ta so'rov — zaxira sifatida yaxshi.",
  },
  requesty: {
    kind: "openai", name: "Requesty", base: "https://router.requesty.ai/v1", model: "google/gemma-4-31b-it", free: true,
    limit: "kuniga 200, daqiqasiga 20 so'rov (bepul modellar)",
    steps: ["app.requesty.ai saytida ro'yxatdan o'ting (karta kerak emas).",
      "app.requesty.ai/api-keys → «Create API key».",
      "Kalitni nusxalang."],
    note: "Bepul rejimda so'rovlar model o'qitishda ishlatilishi mumkin. Bepul modellar o'zgarsa — «📃 Modellar ro'yxati».",
  },
  kilo: {
    kind: "openai", name: "Kilo (kalitsiz)", base: "https://ai-gateway.kilo.ai/api/v1", model: "kilo-auto/free", free: true, keyless: true,
    limit: "soatiga 200 so'rov, ro'yxatdan o'tish ham kerak emas",
    steps: ["Hech narsa qilish shart emas — kalitsiz ishlaydi. Faqat «➕ Qo'shish» ni bosing."],
    note: "Limit IP manzil bo'yicha: Cloudflare manzillari boshqalar bilan umumiy bo'lgani uchun ba'zan band bo'lishi mumkin. Zaxira sifatida qo'shing.",
  },
  vaaya: {
    kind: "openai", name: "Vaaya", base: "https://vaaya.ai/api/llm/v1", model: "openai/gpt-oss-120b:free", free: true,
    limit: "daqiqasiga 30 so'rov, kuniga 200 ming token",
    steps: ["vaaya.ai saytiga GitHub akkaunti bilan kiring (akkaunt kamida 90 kunlik bo'lishi kerak).",
      "Sozlamalarda «API keys» bo'limidan yangi kalit yarating.",
      "Kalitni nusxalang."],
    note: "So'rovlar model o'qitishda ishlatilmaydi. Kamroq ma'lum xizmat — zaxira sifatida.",
  },
  meganova: {
    kind: "openai", name: "MegaNova", base: "https://api.meganova.ai/v1", model: "mistralai/Mistral-Small-3.2-24B-Instruct-2506", free: true,
    limit: "har bepul modelga kuniga 50 so'rov, daqiqasiga 60",
    steps: ["meganova.ai saytida ro'yxatdan o'ting (karta kerak emas).",
      "Boshqaruv panelida «API Keys» → yangi kalit yarating.",
      "Kalitni nusxalang."],
    note: "Limit tugagach pullik rejim faqat o'zingiz yoqsangiz ishlaydi — uni yoqmang.",
  },
  gonka: {
    kind: "openai", name: "Gonka", base: "https://proxy.gonkabroker.com/v1", model: "deepseek-ai/DeepSeek-V4-Flash-0731", free: true,
    limit: "oyiga ~1 mln token (har oyning 1-sanasida yangilanadi)",
    steps: ["gonkabroker.com saytida e-pochta yoki Google bilan ro'yxatdan o'ting.",
      "Telefon raqamingizni SMS orqali tasdiqlang (virtual raqam qabul qilinmaydi).",
      "«API keys» bo'limida kalit yarating va nusxalang."],
    note: "Oylik limit — boshqa xizmatlar tugaganda ishlaydigan zaxira.",
  },
  clod: {
    kind: "openai", name: "CLōD", base: "https://api.clod.io/v1", model: "clod/gemma-4-31b-it", free: true, batch: 2,
    limit: "kuniga 50 so'rov, 200 ming token; javob uzunligi kichik (bir so'rovda 2 ta post)",
    steps: ["clod.io saytida ro'yxatdan o'ting (karta kerak emas).",
      "«API Keys» bo'limida yangi kalit yarating.",
      "Kalitni nusxalang."],
    note: "Ma'lumotlarni saqlamaydi va o'qitishda ishlatmaydi.",
  },
  claude: {
    kind: "claude", name: "Claude", base: "", model: KINDS.claude.model,
    limit: "pullik (ishlatilganiga qarab), eng aniq tekshiradi",
    steps: ["platform.claude.com saytida ro'yxatdan o'ting.", "Billing bo'limida hisobni to'ldiring (Visa/Mastercard).",
      "API Keys → «Create Key», kalitni nusxalang (sk-ant-… bilan boshlanadi)."],
  },
  xai: {
    kind: "openai", name: "xAI (Grok)", base: "https://api.x.ai/v1", model: "",
    limit: "pullik: hisobda kredit bo'lishi kerak",
    steps: ["console.x.ai → API Keys → kalit yarating.", "Hisobga kredit qo'shilmagan bo'lsa ishlamaydi."],
  },
  openai: {
    kind: "openai", name: "OpenAI-mos", base: "", model: "", limit: "",
    steps: ["Xizmat saytidagi «API Keys» bo'limidan kalit oling."],
  },
};
export const FREE_PRESETS = Object.keys(PRESETS).filter((k) => PRESETS[k].free);
// kalit boshlanishiga qarab xizmatni aniqlash (Groq va Grok kabi nomlar chalkashmasin)
const KEY_PREFIX = [["gsk_", "groq"], ["xai-", "xai"], ["AIza", "gemini"], ["sk-or-", "openrouter"], ["sk-ant-", "claude"]];
export const presetOfKey = (key) => (KEY_PREFIX.find(([p]) => key.startsWith(p)) || [])[1] || null;

/** Qo'llanma matni. */
export function guideText(id) {
  const p = PRESETS[id];
  const lines = [`📘 <b>${esc(p.name)}</b>${p.free ? " — bepul" : ""}`, ""];
  if (p.limit) lines.push(`Limit: ${esc(p.limit)}`, "");
  lines.push("<b>Kalitni olish:</b>");
  p.steps.forEach((st, i) => lines.push(`${i + 1}. ${esc(st)}`));
  if (!p.keyless) lines.push(`${p.steps.length + 1}. Shu yerda «➕ Qo'shish» ni bosing va kalitni botga yuboring. Model so'ralganda <code>+</code> yuboring.`);
  if (p.note) lines.push("", "💡 " + esc(p.note));
  return lines.join("\n");
}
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
  const ml = await ctx.app.learner?.stats().catch(() => null);
  const trust = db.get("ml_trust") || {};
  lines.push("", "✅ faol · ⏳ vaqtincha dam olmoqda (limit/xato) · ⏸ to'xtatilgan",
    "", `📦 Bir so'rovda ${db.get("ai_batch")} ta post yuboriladi (so'rovlar ${db.get("ai_batch")} barobar kam).`,
    `🧠 O'zi o'rganish: ${mlState(db, trust)}` + (ml ? ` · ${ml.examples} ta misol` : ""),
    "", "💡 Bepul AI'lar ko'p: «➕ AI qo'shish» → «📚 Qo'llanma».");
  await ctx.show(lines.join("\n"), kb([...buttons, [["➕ AI qo'shish", "aia"], ["📚 Bepul AI'lar", "aig"]],
    [[`📦 Paket: ${db.get("ai_batch")} ta`, "aib"], ["🧠 O'zi o'rganish", "aiml"]], back()]));
}
on("ai", aiList);

function mlState(db, trust) {
  const mode = db.get("ml_mode");
  if (mode === "off") return "o'chirilgan";
  if (mode === "shadow") return "faqat kuzatadi";
  return trust.ok ? "✅ o'zi qaror qilmoqda" : "o'rganmoqda (hali AI bilan solishtirilmoqda)";
}

const BATCHES = [1, 3, 5, 8, 10];
on("aib", async (ctx) => {
  const cur = Number(ctx.db.get("ai_batch")) || 1;
  const next = BATCHES[(BATCHES.indexOf(cur) + 1) % BATCHES.length] || 5;
  await ctx.db.set("ai_batch", next);
  await ctx.answer(`📦 Endi bir so'rovda ${next} ta post`);
  await aiList(ctx);
});

async function mlView(ctx, note = "") {
  const { db } = ctx;
  const s = await ctx.app.learner.stats();
  const trust = db.get("ml_trust") || {};
  const day = await db.one("SELECT COUNT(*) AS n FROM posts WHERE status='rejected' AND created_at>=? AND reject_detail LIKE '🧠%'", now() - 86400);
  const pct = (x) => (x == null ? "—" : (x * 100).toFixed(1) + "%");
  const lines = ["🧠 <b>O'zi o'rganadigan model</b>", "",
    "Bot AI qarorlarini yodlab boradi va so'zlar ehtimoli bo'yicha o'z modelini tuzadi (har 3 soatda yangilanadi).",
    "Model sinovdan o'tgach, aniq chiqindini (reklama, rezyume, harom, firibgarlik) AI'ga yubormasdan o'zi rad etadi.",
    "<b>Vakansiyani qabul qilish har doim AI orqali</b> — halollik tekshiruvi uchun. Har 10-tasi nazorat uchun baribir AI'ga boradi.", "",
    `Holat: ${mlState(db, trust)}`,
    `O'rganish misollari: ${s.examples} (shundan admin tuzatishlari: ${s.admin})`,
    `AI bilan umumiy moslik (oxirgi ${s.checked}): ${pct(s.agree)}`,
    `Ishonchli rad etish bashoratlari: ${s.sure} ta, to'g'riligi ${pct(s.sureAcc)} (kerak: ≥97% va ≥150 ta)`,
    `AI rad etganlardan model ishonch bilan topgani: ${pct(s.coverage)}`,
    `Oxirgi 24 soatda model o'zi rad etgani: ${day.n}`,
    "", "Xato rad etilgan postni tiklasangiz (♻️), model bundan ham o'rganadi."];
  if (note) lines.push("", note);
  const mode = db.get("ml_mode");
  await ctx.show(lines.join("\n"), kb([
    [[(mode === "auto" ? "● " : "") + "Avtomatik", "aimm:auto"], [(mode === "shadow" ? "● " : "") + "Faqat kuzatish", "aimm:shadow"], [(mode === "off" ? "● " : "") + "O'chirish", "aimm:off"]],
    [["🔄 Hozir o'qitish", "aimt"]],
    back("ai"),
  ]));
}
on("aiml", (ctx) => mlView(ctx));
on("aimm:", async (ctx, [mode]) => {
  if (!["auto", "shadow", "off"].includes(mode)) return ctx.answer();
  await ctx.db.set("ml_mode", mode);
  await mlView(ctx);
});
on("aimt", async (ctx) => {
  await ctx.answer("🔄 O'qitilmoqda…");
  const r = await ctx.app.learner.maintain();
  await mlView(ctx, r.trained ? "✅ Model yangilandi." : "Yangi misol yo'q yoki hali 50 tadan kam — o'qitish uchun misollar to'planmoqda.");
});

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
const pairs = (ids, prefix) => {
  const rows = [];
  for (let i = 0; i < ids.length; i += 2) rows.push(ids.slice(i, i + 2).map((id) => [PRESETS[id].name, prefix + id]));
  return rows;
};

on("aia", (ctx) => ctx.show("➕ <b>Qaysi AI xizmatini qo'shamiz?</b>\n\n"
  + `🆓 <b>Bepul (${FREE_PRESETS.length} ta)</b> — yuqoridagi tugmalar. Nechta ko'p qo'shsangiz, shuncha yaxshi: `
  + "biri limitga yetsa, bot keyingisiga o'tadi.\n"
  + "💳 Pullik: Claude, xAI.\n\n"
  + "Kalitni qanday olishni bilmasangiz — «📚 Qo'llanma».",
kb([
  ...pairs(FREE_PRESETS, "aia:"),
  [["💳 Claude", "aia:claude"], ["💳 xAI (Grok)", "aia:xai"]],
  [["Boshqa (OpenAI-mos)", "aia:openai"]],
  [["📚 Qo'llanma: bepul AI'lar", "aig"]],
  back("ai"),
])));

on("aig", async (ctx) => {
  const have = new Set((await ctx.db.all("SELECT name FROM ai_providers")).map((r) => r.name.replace(/ \d+$/, "")));
  const lines = ["📚 <b>Bepul AI xizmatlari</b>", "",
    "Har biri o'z limitiga ega. Bir nechtasini qo'shing — bot ularni navbat bilan ishlatadi, biri tugasa keyingisiga o'tadi.",
    "Kalitni faqat shu botga yuboring, hech kimga bermang.", ""];
  FREE_PRESETS.forEach((id, i) => {
    const p = PRESETS[id];
    lines.push(`${i + 1}. ${have.has(p.name) ? "✅" : "▫️"} <b>${esc(p.name)}</b>${p.keyless ? " (kalitsiz)" : ""} — ${esc(p.limit)}`);
  });
  lines.push("", "✅ — qo'shilgan. Qo'llanmani ko'rish uchun xizmat nomini bosing.");
  await ctx.show(lines.join("\n"), kb([...pairs(FREE_PRESETS, "aig:"), back("aia")]));
});
on("aig:", async (ctx, [id]) => {
  if (!PRESETS[id]) return ctx.answer();
  await ctx.show(guideText(id), kb([[["➕ Qo'shish", "aia:" + id]], back("aig")]));
});

on("aia:", async (ctx, [preset]) => {
  const p = PRESETS[preset];
  if (!p) return ctx.answer();
  const data = { kind: p.kind, name: p.name, base_url: p.base, model: p.model, max_batch: p.batch || 0 };
  if (p.keyless) {
    await ctx.setState({ action: "ai_add_model", ...data, api_key: "" });
    await ctx.reply(`🧠 <b>${esc(p.name)}</b> uchun model nomini yuboring.\nTavsiya: <code>${esc(p.model)}</code> — uni tanlash uchun <code>+</code> yuboring.\n\n<i>Bekor qilish: /cancel</i>`);
    return ctx.answer();
  }
  if (preset === "openai") {
    return ctx.ask("ai_add_url", "🌐 API manzilini (base URL) yuboring, masalan:\n<code>https://api.deepseek.com/v1</code>\n(oxirida <code>/chat/completions</code> bo'lmasin)", data);
  }
  const how = p.steps.map((st, i) => `${i + 1}. ${esc(st)}`).join("\n");
  await ctx.ask("ai_add_key", `🔑 <b>${esc(p.name)}</b> API kalitini yuboring.\n\n<b>Qayerdan olinadi:</b>\n${how}`
    + (p.limit ? `\n\nLimit: ${esc(p.limit)}` : "") + `\n\n${KEY_WARNING}`, data);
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
  if (real && PRESETS[real].name !== data.name) {
    const { kind, name, base: base_url, model } = PRESETS[real];
    const max_batch = PRESETS[real].batch || 0;
    data = { ...data, kind, name, base_url, model, max_batch };
    await ctx.updateState({ kind, name, base_url, model, max_batch });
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
  const pid = await ctx.app.ai.add(data.kind, name, data.api_key, model, data.base_url || "", data.max_batch || 0);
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
