// Kelgan postni qayta ishlash: filtrlar → takrorlanish → AI → navbatga qo'yish.
import * as F from "./filters.js";
import { AIError } from "./ai.js";
import { LABEL_TEXT, labelOf } from "./learn.js";
import { now } from "./db.js";
import { hasSuspect, markPhones, phonesOf } from "./phonerep.js";
import { searchText } from "./stext.js";
import { stripSourceMentions } from "./formatter.js";
import { cleanOriginal, textToTg, usernamesIn } from "./original.js";
import { REGIONS, REGION_BY_SLUG, detectRegions } from "./regions.js";

export const REASONS = {
  short: "Matn juda qisqa",
  stop: "Stop-so'z",
  blacklist: "Qora ro'yxat",
  scam: "Firibgarlik belgisi",
  halal: "Halollik",
  no_contact: "Aloqa ma'lumoti yo'q",
  not_vacancy: "Vakansiya emas",
  ai_refusal: "AI tekshira olmadi (shubhali)",
  duplicate: "Takror",
  error: "Texnik xato",
  manual: "Admin navbatdan olib tashlagan",
};

/** AI vaqtincha ishlamayapti — post keyinroq qayta ishlanadi (AIsiz joylanmaydi). */
export class Defer extends Error {}

export class Processor {
  constructor(db, ai, notify, learner = null) {
    this.db = db;
    this.ai = ai;
    this.notify = notify;
    this.learner = learner;
  }

  /** Yangi postlarni bazaga yozadi (qayta ishlash keyinroq, navbat bilan). */
  async ingest(source, posts) {
    const stmts = [];
    let n = 0;
    for (const p of posts) {
      if (!p.text || !p.text.trim()) continue;
      stmts.push(["INSERT OR IGNORE INTO posts(source_id, source_msg_id, region, status, raw_text, raw_html, src_hash, created_at) VALUES(?,?,?,?,?,?,?,?)",
        source.id, p.id, source.region, "new", p.text, p.html || null, F.textHash(p.text), now()]);
      stmts.push(["INSERT INTO events(ts, kind, region, source_id) VALUES(?,?,?,?)", now(), "received", source.region, source.id]);
      n++;
    }
    if (n) {
      stmts.push(["UPDATE sources SET last_post_at=? WHERE id=?", now(), source.id]);
      await this.db.batch(stmts);
    }
    return n;
  }

  /** Navbatdagi "new" postlarni qayta ishlaydi (AI'ga paket bilan yuboriladi). */
  async processPending(limit) {
    if (now() < (this.db.get("ai_defer_until") || 0)) return 0;
    // Uzilib qolganlarni qaytarish
    await this.db.run("UPDATE posts SET status='new', attempts=attempts+1 WHERE status='processing' AND created_at<? AND attempts<3", now() - 600);
    await this.db.run("UPDATE posts SET status='rejected', reject_reason='error' WHERE status='processing' AND created_at<? AND attempts>=3", now() - 600);
    const rows = await this.db.all("SELECT * FROM posts WHERE status='new' ORDER BY created_at LIMIT ?", limit);
    const claimed = [];
    for (const post of rows) {
      const r = await this.db.run("UPDATE posts SET status='processing' WHERE id=? AND status='new'", post.id);
      if (r.changes) claimed.push(post);
    }
    await this.processPosts(claimed);
    return rows.length;
  }

  /** Bitta post (testlar va eski chaqiruvlar uchun). */
  async process(post) {
    return this.processPosts([post], true);
  }

  /** Filtrlar → takror → (model) → AI paket → navbat. */
  async processPosts(posts, throwDefer = false) {
    const ready = [];
    for (const post of posts) {
      try {
        const prep = await this.prepare(post);
        if (prep) ready.push(prep);
      } catch (e) {
        console.error("post", post.id, e);
        await this.reject(post, "error", String(e.message || e));
      }
    }
    if (!ready.length) return;
    if (!this.db.get("ai_enabled")) {
      for (const prep of ready) await this.safeFinish(prep, this.fallbackData(prep.text, prep.srcUsers));
      return;
    }
    // o'zini o'qitgan model: aniq chiqindini AI'siz rad etadi (ishonchli bo'lsa)
    const toAi = [];
    for (const prep of ready) {
      if (this.learner) {
        try {
          prep.pred = await this.learner.predictText(prep.post.raw_text || "");
          if (prep.pred?.label && await this.learner.decide(prep.pred)) {
            await this.reject(prep.post, prep.pred.label, `🧠 model: ${LABEL_TEXT[prep.pred.label]} (${(prep.pred.p * 100).toFixed(1)}%)`);
            continue;
          }
        } catch (e) {
          console.warn("model xatosi", e.message);
        }
      }
      toAi.push(prep);
    }
    await this.ai.load();
    if (toAi.length && !this.ai.available) {
      await this.notify("⚠️ Faol AI xizmati yo'q — postlar kutib turibdi.\n🤖 AI xizmatlari bo'limida AI qo'shing yoki Sozlamalarda AIni o'chiring.", "ai_none", 6 * 3600);
      return this.deferAll(toAi, "AI yo'q", throwDefer);
    }
    const size = Math.max(1, Math.min(10, Number(this.db.get("ai_batch")) || 1));
    for (let i = 0; i < toAi.length; i += size) {
      const chunk = toAi.slice(i, i + size);
      let results;
      try {
        results = await this.askAi(chunk);
      } catch (e) {
        if (!(e instanceof AIError)) throw e;
        console.warn("AI xatosi:", e.message);
        await this.notify(
          `⚠️ AI hozir ishlamayapti: ${e.message.slice(0, 300)}\n\n`
          + "Postlar tekshiruvsiz joylanmaydi — AI qayta ishlaguncha kutib turadi (24 soatdan keyin eskiradi).\n"
          + "Tezroq hal qilish: 🤖 AI xizmatlari → ➕ bepul AI qo'shing (📚 qo'llanmada 10+ bepul xizmat bor).", "ai_down", 6 * 3600);
        return this.deferAll(toAi.slice(i), e.message, throwDefer);
      }
      for (let j = 0; j < chunk.length; j++) {
        const prep = chunk[j];
        const res = results[j];
        try {
          if (this.learner && res) await this.learner.record(prep.post.id, labelOf(res), prep.post.raw_text || "", "ai", prep.pred, prep.pred?.feats);
        } catch (e) {
          console.warn("misol saqlanmadi", e.message);
        }
        const [data, rej] = this.interpret(res, prep.text, prep.srcUsers);
        if (rej) await this.reject(prep.post, ...rej);
        else await this.safeFinish(prep, data);
      }
    }
  }

  /** Paketni AI'ga yuboradi; paketdan chiqmagan postlar alohida so'raladi. */
  async askAi(chunk) {
    const items = chunk.map((p) => ({ text: p.text, regionName: REGION_BY_SLUG[p.post.region]?.name || p.post.region }));
    let results = null;
    if (items.length > 1) {
      try {
        results = await this.ai.analyzeMany(items);
      } catch (e) {
        if (!(e instanceof AIError)) throw e;
        console.warn("paket ishlamadi, alohida yuboriladi:", e.message);
      }
    }
    if (!results) results = new Array(items.length).fill(undefined);
    for (let k = 0; k < items.length; k++) {
      if (results[k] !== undefined) continue;
      results[k] = await this.ai.analyze(items[k].text, items[k].regionName); // AIError — yuqoriga
    }
    return results;
  }

  async deferAll(preps, why, throwDefer) {
    for (const prep of preps) await this.db.run("UPDATE posts SET status='new' WHERE id=?", prep.post.id);
    await this.db.set("ai_defer_until", now() + 300);
    if (throwDefer) throw new Defer(why);
  }

  async safeFinish(prep, data) {
    try {
      await this.finish(prep, data);
    } catch (e) {
      console.error("post", prep.post.id, e);
      await this.reject(prep.post, "error", String(e.message || e));
    }
  }

  async reject(post, code, detail = "") {
    const status = code === "duplicate" ? "duplicate" : "rejected";
    // AI yoki qoida firibgarlik topdi — raqam obro'siga yoziladi
    if (code === "scam" && this.app) {
      // telefon kaliti hali yozilmagan bo'lishi mumkin (so'z filtri AI'dan oldin) — matndan olinadi
      const phones = phonesOf({ phones_key: post.phones_key || F.phonesKey(F.extractPhones(post.raw_text || "")) });
      if (phones.length) await markPhones(this.app, phones, "scam", post.id).catch((e) => console.warn("raqam", e.message));
    }
    await this.db.run("UPDATE posts SET status=?, reject_reason=?, reject_detail=? WHERE id=?",
      status, code, (detail || "").slice(0, 300), post.id);
    await this.db.event(code === "duplicate" ? "duplicate" : "rejected", post.region, post.source_id, null, code);
  }

  async isDuplicate(postId, thash, pkey, tkey) {
    const since = now() - Number(this.db.get("dup_days")) * 86400;
    const row = await this.db.one(
      "SELECT id FROM posts WHERE id<>? AND created_at>=? AND status IN ('processing','queued','published','closed','unrouted') "
      + "AND (text_hash=? OR (?<>'' AND phones_key=? AND ?<>'' AND title_key=?)) LIMIT 1",
      postId, since, thash, pkey, pkey, tkey, tkey);
    return row != null;
  }

  /** Telefon bo'yicha so'nggi postlar. Kanal reklamasi raqami (turli kasblarda uchraydi) hisobga olinmaydi. */
  async postsByPhone(postId, phone) {
    const since = now() - Number(this.db.get("dup_days")) * 86400;
    const d = F.digitsOf(phone);
    // telefon jadvali to'ldirilgach — aniq qidiruv (LIKE '%..%' butun jadvalni o'qiydi)
    const rows = d.length === 9 && this.db.get("phones_ready")
      ? await this.db.all(
        "SELECT p.raw_text, p.profession FROM post_phones pp JOIN posts p ON p.id=pp.post_id WHERE pp.phone=? AND pp.created_at>=? AND pp.post_id<>? "
        + "AND p.status IN ('processing','queued','published','closed','unrouted') ORDER BY pp.post_id DESC LIMIT 30", d, since, postId)
      : await this.db.all(
        "SELECT raw_text, profession FROM posts WHERE id<>? AND created_at>=? AND status IN ('processing','queued','published','closed','unrouted') "
        + "AND phones_key LIKE ? ORDER BY id DESC LIMIT 30", postId, since, `%${phone}%`);
    const profs = new Set(rows.map((r) => profKey(r.profession)).filter(Boolean));
    return profs.size >= 3 ? [] : rows;
  }

  async similarDuplicate(postId, text, phones) {
    const mine = tokens(text);
    if (mine.size < 8) return false;
    for (const ph of phones.slice(0, 3)) {
      for (const r of await this.postsByPhone(postId, ph)) if (similar(mine, tokens(r.raw_text))) return true;
    }
    return false;
  }

  async professionDuplicate(postId, data) {
    const prof = profKey(data.profession);
    if (!prof) return false;
    for (const ph of (data.phones || []).map(F.digitsOf).filter((d) => d.length === 9).slice(0, 3)) {
      if ((await this.postsByPhone(postId, ph)).some((r) => profKey(r.profession) === prof)) return true;
    }
    return false;
  }

  /** Kalit so'z filtrlari. Rad etilsa [kod, tafsilot]. */
  async checkText(text) {
    if ((text || "").trim().length < Number(this.db.get("min_text_len"))) return ["short", ""];
    let w = F.findWord(await this.db.words("stop"), text);
    if (w) return ["stop", w];
    const bl = await this.db.blacklist();
    for (const p of F.extractPhones(text)) if (bl.has(p)) return ["blacklist", p];
    for (const u of F.extractUsernames(text)) if (bl.has("@" + u)) return ["blacklist", "@" + u];
    w = F.findWord(await this.db.words("scam"), text);
    if (w) return ["scam", w];
    w = F.findWord(await this.db.words("halal"), text);
    if (w) return ["halal", w];
    return null;
  }

  /** AI tahlili (bitta post). [data, rad_sababi]. AI ishlamasa — Defer. */
  async analyze(text, region, srcUsers) {
    const regionName = REGION_BY_SLUG[region]?.name || region;
    if (!this.db.get("ai_enabled")) return [this.fallbackData(text, srcUsers), null];
    await this.ai.load();
    if (!this.ai.available) throw new Defer("AI yo'q");
    let res;
    try {
      res = await this.ai.analyze(text, regionName);
    } catch (e) {
      if (!(e instanceof AIError)) throw e;
      throw new Defer(e.message);
    }
    return this.interpret(res, text, srcUsers);
  }

  /** AI javobini qarorga aylantiradi. [data, rad_sababi] */
  interpret(res, text, srcUsers) {
    if (res == null) return [null, ["ai_refusal", ""]];
    if (!res.is_vacancy) return [null, ["not_vacancy", res.reject_reason]];
    if (!res.halal_ok) return [null, ["halal", res.reject_reason]];
    if (res.scam_suspected) return [null, ["scam", res.reject_reason]];
    verifyContacts(res, text, srcUsers);
    if (res.language !== "ru") F.latinizeData(res);
    return [res, null];
  }

  /** AIsiz rejim: asl matn, hamkor imzosi olib tashlanadi. */
  fallbackData(text, srcUsers) {
    return {
      raw_fallback: F.looksRussian(text) ? stripSourceMentions(text, srcUsers) : F.cyrToLat(stripSourceMentions(text, srcUsers)),
      language: F.looksRussian(text) ? "ru" : "uz",
      phones: F.extractPhones(text).map(F.fmtPhone),
      usernames: F.extractUsernames(text).filter((u) => !srcUsers.has(u)).map((u) => "@" + u),
      links: [],
      profession: "",
      title: F.firstLine(text),
    };
  }

  /** AI'gacha bo'lgan tekshiruvlar. Rad etilsa null, aks holda AI'ga tayyor ma'lumot. */
  async prepare(post) {
    const text = post.raw_text || "";
    const bad = await this.checkText(text);
    if (bad) {
      // so'z filtri ushlagan harom/firibgarlik — model uchun ham misol
      if (this.learner && (bad[0] === "halal" || bad[0] === "scam")) await this.learner.record(post.id, bad[0], text, "rule").catch(() => {});
      await this.reject(post, ...bad);
      return null;
    }
    const srcUsers = await this.db.sourceUsernames();
    const phones = F.extractPhones(text);
    const users = F.extractUsernames(text).filter((u) => !srcUsers.has(u));
    if (this.db.get("require_contact") && !phones.length && !users.length && !F.extractLinks(text).length) {
      await this.reject(post, "no_contact");
      return null;
    }
    const thash = F.textHash(text);
    const pkey = F.phonesKey(phones);
    const fkey = F.titleKey(F.firstLine(text));
    await this.db.run("UPDATE posts SET text_hash=?, phones_key=?, title_key=? WHERE id=?", thash, pkey, fkey, post.id);
    if (pkey) {
      await this.db.batch(pkey.split(",").map((ph) => ["INSERT OR IGNORE INTO post_phones(phone, post_id, created_at) VALUES(?,?,?)", ph, post.id, post.created_at || now()]));
    }
    if (await this.isDuplicate(post.id, thash, pkey, fkey)) { await this.reject(post, "duplicate"); return null; }
    // shubhali raqam (admin qarorini kutyapti) — e'lon ushlab turiladi
    if (pkey && await hasSuspect(this.db, pkey.split(","))) {
      await this.db.run("UPDATE posts SET status='hold' WHERE id=?", post.id);
      return null;
    }
    // matni sal o'zgartirilgan qayta e'lon (AI'ga yubormasdan, limitni tejaydi)
    if (await this.similarDuplicate(post.id, text, phones)) { await this.reject(post, "duplicate", "o'xshash matn, bir xil telefon"); return null; }
    return { post, text, srcUsers, thash, pkey };
  }

  /** AI'dan keyingi tekshiruvlar va navbatga qo'yish. */
  async finish({ post, text, thash, pkey }, data) {
    if (this.db.get("require_contact") && !((data.phones || []).length || (data.usernames || []).length || (data.links || []).length)) {
      return this.reject(post, "no_contact");
    }
    if (data.title && !data.raw_fallback) {
      const tkey = F.titleKey(data.title);
      await this.db.run("UPDATE posts SET title_key=? WHERE id=?", tkey, post.id);
      if (await this.isDuplicate(post.id, thash, pkey, tkey)) return this.reject(post, "duplicate");
    }
    if (!data.raw_fallback && await this.professionDuplicate(post.id, data)) return this.reject(post, "duplicate", "bir xil telefon va kasb");
    await this.enqueue(post, data, text);
  }

  async targetRegions(region, data, text) {
    const g = data.region_guess;
    // vakansiya boshqa viloyat haqida bo'lsa (AI aniqlagan) — o'sha viloyat kanaliga
    if (region !== "butun") return [this.db.get("ai_region") && g && g !== "butun" && g !== region && REGION_BY_SLUG[g] ? g : region];
    if (g && REGION_BY_SLUG[g] && g !== "butun") return [g];
    return detectRegions(text, await this.db.regionWords());
  }

  /** Username kanalmi (bot.getChat orqali, natija keshlanadi). */
  async kindOf(username) {
    const row = await this.db.one("SELECT kind, checked_at FROM tg_users WHERE username=?", username);
    if (row && now() - row.checked_at < (row.kind === "channel" ? 30 : 7) * 86400) return row.kind;
    if (!this.bot) return "user";
    let kind;
    try {
      const chat = await this.bot.call("getChat", { chat_id: "@" + username });
      kind = ["channel", "supergroup", "group"].includes(chat.type) ? "channel" : "user";
    } catch (e) {
      if (e.code !== 400) return "user"; // tarmoq xatosi — keshlamaymiz
      kind = "user"; // odam yoki bot: getChat faqat kanal/guruhni topadi
    }
    await this.db.run("INSERT OR REPLACE INTO tg_users(username, kind, checked_at) VALUES(?,?,?)", username, kind, now());
    return kind;
  }

  /** Asl post: boshqa kanallar havolalari olib tashlanadi, qolgani o'zgarmaydi. */
  async originalHtml(rawHtml, text, data) {
    const html = rawHtml || textToTg(text);
    const drop = new Set(await this.db.sourceUsernames());
    let checks = 0;
    for (const u of usernamesIn(html)) {
      if (drop.has(u) || checks >= 8) continue;
      checks++;
      if ((await this.kindOf(u)) === "channel") drop.add(u);
    }
    return cleanOriginal(html, { drop, latin: data.language !== "ru" });
  }

  async enqueue(post, data, text) {
    if (this.db.get("keep_original")) data.original_html = await this.originalHtml(post.raw_html, text, data);
    else delete data.original_html;
    data.salary_tag = F.salaryTag(data.salary_min, data.salary_max, data.salary_currency, data.salary_period, Number(this.db.get("usd_rate")));
    // ish beruvchi botdan yuborgan e'lon: brend paket bo'lsa — «Tasdiqlangan ish beruvchi» belgisi va navbatda oldinroq
    let bonus = 0;
    if (post.source_id === 0) {
      const e = await this.db.one("SELECT e.company, e.verified, e.brand_until FROM emp_jobs j JOIN employers e ON e.user_id=j.user_id WHERE j.id=?", post.source_msg_id);
      if (e?.verified && e.brand_until > now()) { data.verified = e.company || true; bonus = 3; }
    }
    const regions = await this.targetRegions(post.region, data, text);
    const effective = regions.length === 1 ? regions[0] : post.region;
    let channels = [];
    let toGeneral = post.region === "butun";
    for (const r of regions) {
      const rs = await this.db.regionSetting(r);
      if (!rs.active) continue;
      channels.push(...(await this.db.routesFor(r)));
      toGeneral = toGeneral || !!rs.to_general;
    }
    const general = this.db.get("general_channel_id");
    if (toGeneral && general) {
      const ch = await this.db.one("SELECT active FROM channels WHERE chat_id=?", general);
      if (ch && ch.active) channels.push(general);
    }
    channels = [...new Set(channels)];
    const status = channels.length ? "queued" : "unrouted";
    const stmts = [["UPDATE posts SET status=?, region=?, data_json=?, profession=?, stext=? WHERE id=?",
      status, effective, JSON.stringify(data), data.profession || "", searchText({ raw_text: text || post.raw_text }, data), post.id]];
    const score = qualityScore(data) + bonus;
    for (const ch of channels) stmts.push(["INSERT OR IGNORE INTO queue(post_id, channel_id, priority, created_at) VALUES(?,?,?,?)", post.id, ch, score, now()]);
    stmts.push(["INSERT INTO events(ts, kind, region, source_id) VALUES(?,?,?,?)", now(), channels.length ? "queued" : "unrouted", effective, post.source_id]);
    await this.db.batch(stmts);
  }

  /** Viloyat kanalga ulanganda, kutib turgan postlarni navbatga qo'yadi. */
  async enqueueUnrouted(region) {
    const since = now() - Number(this.db.get("queue_ttl_hours")) * 3600;
    const rows = await this.db.all("SELECT * FROM posts WHERE status='unrouted' AND region=? AND created_at>=?", region, since);
    for (const r of rows) await this.enqueue(r, JSON.parse(r.data_json), r.raw_text);
    return rows.length;
  }

  /** Rad etilgan postni admin buyrug'i bilan tiklash (filtrlarsiz). */
  async restore(postId) {
    const row = await this.db.one("SELECT * FROM posts WHERE id=?", postId);
    if (!row) return "Post topilmadi";
    const text = row.raw_text || "";
    const srcUsers = await this.db.sourceUsernames();
    let data = row.data_json ? JSON.parse(row.data_json) : null;
    if (!data && this.db.get("ai_enabled")) {
      try {
        await this.ai.load();
        const res = await this.ai.analyze(text, REGION_BY_SLUG[row.region]?.name || REGIONS[0].name);
        if (res) { verifyContacts(res, text, srcUsers); if (res.language !== "ru") F.latinizeData(res); data = res; }
      } catch (e) {
        if (!(e instanceof AIError)) throw e;
      }
    }
    if (!data) {
      data = {
        raw_fallback: stripSourceMentions(text, srcUsers),
        language: F.looksRussian(text) ? "ru" : "uz",
        phones: F.extractPhones(text).map(F.fmtPhone), usernames: [], links: [], profession: "",
      };
    }
    await this.enqueue(row, data, text);
    await this.db.run("UPDATE posts SET reject_reason=NULL WHERE id=?", postId);
    // admin tuzatishi — model shundan o'rganadi
    if (this.learner && ["not_vacancy", "halal", "scam", "ai_refusal"].includes(row.reject_reason)) {
      await this.learner.record(postId, "ok", text, "admin").catch(() => {});
    }
    return "✅ Post navbatga qo'yildi";
  }
}

/** AI qaytargan aloqa ma'lumotlari asl matnda borligini tekshiradi (o'ylab topilmasin). */
export function verifyContacts(data, text, srcUsers) {
  const orig = new Set(F.extractPhones(text));
  let phones = (data.phones || []).filter((p) => orig.has(F.digitsOf(p)));
  if (!phones.length && orig.size) phones = [...orig].map(F.fmtPhone);
  data.phones = phones;
  const origUsers = new Set(F.extractUsernames(text));
  data.usernames = (data.usernames || []).map((u) => u.replace(/^@/, "")).filter((u) => origUsers.has(u.toLowerCase()) && !srcUsers.has(u.toLowerCase())).map((u) => "@" + u);
  const low = text.toLowerCase();
  const users = new Set(data.usernames.map((u) => u.slice(1).toLowerCase()));
  data.links = (data.links || []).filter((l) => {
    const ll = (l || "").toLowerCase().replace(/\/+$/, "");
    if (!ll || !low.includes(ll) || !/^https?:\/\//.test(ll)) return false;
    // papka (addlist), taklif havolalari va hamkor kanali — reklama, aloqa emas
    if (/(?:t|telegram)\.me\/(?:addlist\/|\+|joinchat\/)/.test(ll)) return false;
    if ([...srcUsers].some((s) => ll.includes("t.me/" + s))) return false;
    const m = /(?:t|telegram)\.me\/([a-z][\w]{3,31})$/.exec(ll);
    return !(m && users.has(m[1])); // @username allaqachon bor — takrorlamaymiz
  }).slice(0, 2);
  // AI havolani tushirib qoldirgan, boshqa aloqa ham yo'q — matndagi ariza/sayt havolasini olamiz
  if (!data.phones.length && !data.usernames.length && !data.links.length) data.links = F.extractLinks(text).slice(0, 1);
}

// ---------------------------------------------------------------- yordamchilar
const STOP = new Set(["kerak", "uchun", "ishga", "bilan", "murojaat", "manzil", "telefon", "maosh", "oylik", "talab", "ish", "vaqti", "nuzhen", "требуется", "работа"]);

/** Matndagi so'zlar to'plami (telefon, havola va qisqa so'zlarsiz). */
export function tokens(text) {
  const low = F.cyrToLat(F.norm(text || "")).replace(/https?:\/\/\S+|@\w+|\+?\d[\d\s\-()]{6,}\d/g, " ");
  return new Set(low.split(/[^\p{L}\p{N}']+/u).filter((w) => w.length >= 3 && !STOP.has(w)));
}

/** Ikki matn bir e'lonmi: so'zlarning yarmi umumiy yoki qisqasi deyarli to'liq ichida. */
export function similar(a, b) {
  if (!a.size || !b.size) return false;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  const jaccard = common / (a.size + b.size - common);
  const overlap = common / Math.min(a.size, b.size);
  return jaccard >= 0.5 || (overlap >= 0.8 && Math.min(a.size, b.size) >= 12);
}

/** Kasb kaliti: "Sotuvchi qiz" va "sotuvchi" — bitta. */
export function profKey(p) {
  const w = F.cyrToLat(String(p || "").toLowerCase()).replace(/[^a-z'\s]/g, " ").trim().split(/\s+/)[0] || "";
  return w.length >= 4 ? w : "";
}

/** E'lon sifati (0–10): to'liq yozilgan e'lon navbatda oldinroq chiqadi. */
export function qualityScore(d) {
  if (!d || d.raw_fallback) return 0;
  let s = 0;
  if (d.salary_min || d.salary_max || (d.salary_text || "").trim()) s += 3;
  if ((d.location || "").trim()) s += 1;
  if ((d.schedule || "").trim()) s += 1;
  if ((d.requirements || []).length || (typeof d.requirements === "string" && d.requirements.trim())) s += 1;
  if ((d.benefits || []).length || (typeof d.benefits === "string" && d.benefits.trim())) s += 1;
  if ((d.employer || "").trim()) s += 1;
  if ((d.phones || []).length) s += 1;
  if ((d.profession || d.title || "").trim()) s += 1;
  return Math.min(10, s);
}
