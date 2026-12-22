// Rejali ishlar: reklama, bayramlar, qidiruv posti, kunlik hisobot, navbatni tozalash, ko'rishlar, kurs.
import * as F from "./filters.js";
import { now } from "./db.js";
import { esc } from "./formatter.js";
import { REASONS } from "./processor.js";
import { localDayStart, localNow } from "./publisher.js";
import { rname } from "./regions.js";
import { TgError, kb } from "./tg.js";
import { fetchChannel } from "./tme.js";
import { kqSync } from "./kqsync.js";
import { channelDigest } from "./seekers.js";
import { searchText } from "./stext.js";
import { budgetOf, fmtK, utcDay, writeBudgetOf } from "./usage.js";
import { rebuildSalaryStats } from "./seekextra.js";
import { rebuildLeads } from "./leads.js";
import { autoLimits, dailyLists } from "./lists.js";

export const HOLIDAYS = {
  ramazon_boshi: ["Ramazon oyining boshlanishi", 9, 1],
  ramazon_hayiti: ["Ramazon hayiti", 10, 1],
  qurbon_hayiti: ["Qurbon hayiti", 12, 10],
};
export const SALARY_TAGS = "#3mlngacha #3_5mln #5_10mln #10mlndan";

const toMin = (hm) => { const [h, m] = String(hm).split(":").map(Number); return h * 60 + m; };
const pastTime = (hm) => { const t = localNow(); return t.h * 60 + t.mi >= toMin(hm); };
const fmtDate = (iso) => iso.split("-").reverse().join(".");

const hijriFmt = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" });
/** Grigoriy sana (YYYY-MM-DD) -> {y, m, d} hijriy (Umm al-Qura) */
export function toHijri(iso) {
  const parts = hijriFmt.formatToParts(new Date(iso + "T00:00:00Z"));
  const g = (t) => Number(parts.find((p) => p.type === t)?.value);
  return { y: g("year"), m: g("month"), d: g("day") };
}
export function addDays(iso, n) {
  return new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}

export function holidayKb(key, year) {
  return kb([[["✅ To'g'ri", `hok:${key}:${year}`], ["📅 Sanani o'zgartirish", `hed:${key}:${year}`]]]);
}

export class Jobs {
  constructor(db, bot, notify, publisher, { fetchImpl = fetch, budget = 35, admins = () => [], kq = null, learner = null } = {}) {
    this.db = db;
    this.learner = learner;
    this.kq = kq;
    this.admins = admins;
    this.bot = bot;
    this.notify = notify;
    this.publisher = publisher;
    this.fetch = (...a) => fetchImpl(...a);
    this.budget = budget;   // bitta ishga tushishdagi tashqi so'rovlar chegarasi
    this.used = 0;
  }

  spend(n = 1) { this.used += n; }
  get left() { return this.budget - this.used - this.bot.calls; }

  /** Har `every` soniyada bir marta bajariladigan ish uchun tekshiruv. */
  async due(name, every) {
    const times = this.db.get("job_times") || {};
    if (now() - (times[name] || 0) < every) return false;
    times[name] = now();
    // yozish limitini tejash: vaqtlar bir ishga tushishda bir marta yoziladi (run() oxirida)
    if (this.batchTimes) { this.db.settings.job_times = times; this.timesDirty = true; } else await this.db.set("job_times", times);
    return true;
  }

  /** Kuniga bir marta, belgilangan vaqtdan keyin. */
  async dueDaily(name, at) {
    if (!pastTime(at)) return false;
    const key = `job_${name}`;
    const today = localNow().date;
    if (this.db.get(key) === today) return false;
    return true;
  }
  async doneDaily(name) { await this.db.set(`job_${name}`, localNow().date); }

  async run() {
    const steps = [
      ["ads", 60, () => this.ads()],
      ["expire", 300, () => this.expire()],
      ["health", 300, () => this.health()],
      ["holidays", 900, () => this.holidays()],
      ["search", 600, () => this.searchPosts()],
      ["report", 600, () => this.dailyReport()],
      ["usd", 12 * 3600, () => this.usdRate()],
      ["views", 6 * 3600, () => this.updateViews()],
      ["purge", 12 * 3600, () => this.purge()],
      ["kq", 3600, () => kqSync(this)],
      ["learn", 3 * 3600, () => this.learner?.maintain()],
      ["digest", 300, () => this.channelDigests()],
      ["top10", 900, () => this.weeklyTop()],
      ["leads", 86400, () => rebuildLeads(this.db)],
      ["lists", 600, () => dailyLists(this)],
      ["promo", 900, () => this.crossPromo()],
      ["aihealth", 1800, () => this.aiHealth()],
      ["weekly", 900, () => this.weeklyBusiness()],
      ["autolim", 3600, () => autoLimits(this)],
      ["stext", 120, () => this.backfillSearch()],
      ["phones", 60, () => this.backfillPhones()],
      ["hours", 86400, () => this.hourWeights()],
      ["salary", 86400, () => rebuildSalaryStats(this.db, Number(this.db.get("usd_rate")) || 12800)],
    ];
    this.batchTimes = !!this.db.settings;
    try {
      await this.runSteps(steps);
    } finally {
      if (this.timesDirty) { this.timesDirty = false; await this.db.set("job_times", this.db.get("job_times")); }
      this.batchTimes = false;
    }
  }

  async runSteps(steps) {
    for (const [name, every, fn] of steps) {
      if (this.left < 5) break;
      if (!(await this.due(name, every))) continue;
      const errs = this.db.get("job_errors") || {};
      try {
        await fn();
        if (errs[name]) { delete errs[name]; await this.db.set("job_errors", errs); }
      } catch (e) {
        console.error("ish bajarilmadi", name, e);
        // kuzatuvchi: bir ish ketma-ket 3 marta xato bersa — adminga xabar
        const c = errs[name] || { n: 0 };
        errs[name] = { n: c.n + 1, msg: String(e.message || e).slice(0, 200), at: now() };
        await this.db.set("job_errors", errs);
        if (errs[name].n === 3) await this.notify(`🚨 <b>Ichki ish to'xtab qoldi:</b> «${name}» 3 marta ketma-ket xato berdi.\n${esc(errs[name].msg)}`, `job_${name}`, 6 * 3600);
      }
    }
  }

  // ------------------------------------------------------------------ reklama
  async ads() {
    const due = await this.db.all("SELECT * FROM ads WHERE status IN ('scheduled','posting') AND start_at<=? ORDER BY id", now());
    for (const ad of due) {
      if (ad.status === "scheduled") await this.db.run("UPDATE ads SET status='posting' WHERE id=?", ad.id);
      const buttons = JSON.parse(ad.buttons_json || "[]");
      const done = new Set((await this.db.all("SELECT channel_id FROM ad_publications WHERE ad_id=?", ad.id)).map((r) => r.channel_id));
      const failed = new Set(this.db.get(`ad_failed_${ad.id}`) || []);
      let pending = false;
      for (const chId of JSON.parse(ad.channels_json)) {
        if (done.has(chId) || failed.has(chId)) continue;
        if (this.left < 3) { pending = true; break; }
        try {
          const res = await this.bot.call("copyMessage", {
            chat_id: chId, from_chat_id: ad.from_chat_id, message_id: ad.from_message_id,
            reply_markup: this.publisher.markup(null, buttons),
          });
          let pinned = 0;
          if (ad.pin_hours) {
            try {
              await this.bot.call("pinChatMessage", { chat_id: chId, message_id: res.message_id, disable_notification: true });
              pinned = 1;
            } catch (e) {
              await this.notify(`⚠️ Reklama #${ad.id} pin qilinmadi: ${e.message}`);
            }
          }
          await this.db.run("INSERT OR REPLACE INTO ad_publications(ad_id, channel_id, message_id, published_at, pinned) VALUES(?,?,?,?,?)",
            ad.id, chId, res.message_id, now(), pinned);
        } catch (e) {
          if (e instanceof TgError && e.retryAfter) { pending = true; break; }
          failed.add(chId);
          await this.db.set(`ad_failed_${ad.id}`, [...failed]);
          await this.notify(`⚠️ Reklama #${ad.id} kanalga (${chId}) chiqmadi: ${e.message}`);
        }
      }
      if (pending) return;
      await this.db.run("UPDATE ads SET status='running' WHERE id=?", ad.id);
      await this.notify(`📢 Reklama #${ad.id} «${ad.title}» joylandi.`);
    }
    // pinni olib tashlash va o'chirish
    for (const ad of await this.db.all("SELECT * FROM ads WHERE status='running'")) {
      const pubs = await this.db.all("SELECT a.*, c.username FROM ad_publications a LEFT JOIN channels c ON c.chat_id=a.channel_id WHERE a.ad_id=?", ad.id);
      let finished = true;
      for (const p of pubs) {
        if (this.left < 3) return;
        const age = now() - p.published_at;
        if (p.pinned && !p.unpinned && age >= ad.pin_hours * 3600) {
          try { await this.bot.call("unpinChatMessage", { chat_id: p.channel_id, message_id: p.message_id }); } catch { /* allaqachon olingan */ }
          await this.db.run("UPDATE ad_publications SET unpinned=1 WHERE ad_id=? AND channel_id=?", ad.id, p.channel_id);
        }
        if (ad.delete_hours && !p.deleted) {
          if (age >= ad.delete_hours * 3600) {
            const views = await this.viewsOf(p.username, p.message_id);
            try {
              await this.bot.call("deleteMessage", { chat_id: p.channel_id, message_id: p.message_id });
            } catch (e) {
              await this.notify(`⚠️ Reklama #${ad.id} o'chirilmadi: ${e.message}`);
            }
            await this.db.run("UPDATE ad_publications SET deleted=1, views=? WHERE ad_id=? AND channel_id=?", views, ad.id, p.channel_id);
          } else finished = false;
        }
        if (p.pinned && !p.unpinned && age < ad.pin_hours * 3600) finished = false;
      }
      if (!ad.delete_hours && now() - ad.start_at < 24 * 3600) finished = false;
      if (finished) {
        await this.db.run("UPDATE ads SET status='done' WHERE id=?", ad.id);
        await this.notify(await this.adReport(ad.id));
      }
    }
  }

  /** Ochiq kanalimizdagi post ko'rishlar soni (t.me/s orqali). */
  async viewsOf(username, messageId) {
    if (!username || this.left < 2) return null;
    try {
      this.spend();
      const { posts } = await fetchChannel(username, { before: messageId + 1, fetchImpl: this.fetch });
      return posts.find((x) => x.id === messageId)?.views ?? null;
    } catch {
      return null;
    }
  }

  async adReport(adId) {
    const ad = await this.db.one("SELECT * FROM ads WHERE id=?", adId);
    const pubs = await this.db.all(
      "SELECT a.*, c.title, c.username FROM ad_publications a LEFT JOIN channels c ON c.chat_id=a.channel_id WHERE a.ad_id=?", adId);
    const lines = [`📊 <b>Reklama hisoboti #${adId}</b> — ${esc(ad.title || "")}`, ""];
    let total = 0;
    for (const p of pubs) {
      let views = p.views;
      if (views == null && !p.deleted) views = await this.viewsOf(p.username, p.message_id);
      total += views || 0;
      const t = localNow(p.published_at);
      lines.push(`• ${p.title || p.channel_id}: ${String(t.d).padStart(2, "0")}.${String(t.mo).padStart(2, "0")} ${t.hm}, 👁 ${views ?? "—"}`);
    }
    lines.push("", `Jami ko'rishlar: <b>${total}</b>`);
    if (pubs.some((p) => !p.username)) lines.push("<i>Yopiq kanallarda ko'rishlar soni olinmaydi.</i>");
    return lines.join("\n");
  }

  // ------------------------------------------------------------------ bayramlar
  async holidays() {
    if (!this.db.get("holidays_enabled")) return;
    const today = localNow().date;
    if (this.db.get("hol_scan") !== today) {
      // 60 kun oldinga hijriy sanalarni tekshiramiz
      const stmts = [];
      for (let i = -2; i <= 60; i++) {
        const iso = addDays(today, i);
        const h = toHijri(iso);
        for (const [key, [, m, d]] of Object.entries(HOLIDAYS)) {
          if (h.m === m && h.d === d) stmts.push(["INSERT OR IGNORE INTO holidays(key, year, date) VALUES(?,?,?)", key, h.y, iso]);
        }
      }
      await this.db.batch(stmts);
      await this.db.set("hol_scan", today);
    }
    for (const h of await this.db.all("SELECT * FROM holidays WHERE posted=0")) {
      const name = HOLIDAYS[h.key]?.[0] || h.key;
      if (!h.reminded && !h.confirmed && today >= addDays(h.date, -7)) {
        await this.db.run("UPDATE holidays SET reminded=1 WHERE key=? AND year=?", h.key, h.year);
        await this.remindHoliday(h, name);
      }
      if (h.date === today && pastTime(this.db.get("holiday_post_time"))) {
        if (await this.postHoliday(h)) {
          await this.db.run("UPDATE holidays SET posted=1 WHERE key=? AND year=?", h.key, h.year);
        }
      } else if (h.date < today) {
        await this.db.run("UPDATE holidays SET posted=1 WHERE key=? AND year=?", h.key, h.year);
      }
    }
  }

  async remindHoliday(h, name) {
    for (const id of this.admins()) {
      try {
        await this.bot.send(id,
          `🌙 <b>${name}</b> hisob bo'yicha <b>${fmtDate(h.date)}</b> kuni.\n`
          + "O'zbekiston musulmonlari idorasi boshqa sana e'lon qilsa, tuzating. Javob bermasangiz, tabrik shu sanada chiqadi.",
          { reply_markup: holidayKb(h.key, h.year) });
      } catch (e) { console.warn(e.message); }
    }
  }

  /** Tabrikni barcha kanallarga joylaydi. Hammasi tugasa true. */
  async postHoliday(h) {
    const text = (this.db.get("holiday_texts") || {})[h.key];
    if (!text) return true;
    const progKey = `hol_done_${h.key}_${h.year}`;
    const done = new Set(this.db.get(progKey) || []);
    const image = this.db.get("holiday_image_file_id");
    const channels = await this.db.all("SELECT * FROM channels WHERE active=1 AND bot_ok=1");
    for (const ch of channels) {
      if (done.has(ch.chat_id)) continue;
      if (this.left < 3) { await this.db.set(progKey, [...done]); return false; }
      const sig = ch.signature || this.db.get("signature") || "";
      const body = text + (sig ? `\n\n${sig}` : "");
      const img = image || ch.image_file_id || this.db.get("image_file_id");
      try {
        if (img) await this.bot.call("sendPhoto", { chat_id: ch.chat_id, photo: img, caption: body.slice(0, 1024), parse_mode: "HTML" });
        else await this.bot.send(ch.chat_id, body);
      } catch (e) {
        if (e instanceof TgError && e.retryAfter) { await this.db.set(progKey, [...done]); return false; }
        console.warn("tabrik joylanmadi", e.message);
      }
      done.add(ch.chat_id);
    }
    await this.db.set(progKey, [...done]);
    await this.notify(`🌙 Bayram tabrigi ${done.size} ta kanalga joylandi.`);
    return true;
  }

  // ------------------------------------------------------------------ haftalik qidiruv posti
  async searchPosts() {
    if (localNow().wd !== Number(this.db.get("search_post_weekday"))) return;
    if (this.publisher.pauseReason()) return;
    if (!(await this.dueDaily("search", this.db.get("search_post_time")))) return;
    const since = now() - 30 * 86400;
    const general = this.db.get("general_channel_id");
    const today = localNow().date;
    const doneKey = "search_done";
    const prog = this.db.get(doneKey) || {};
    const done = new Set(prog.date === today ? prog.ids : []);
    const channels = await this.db.all("SELECT * FROM channels WHERE active=1 AND bot_ok=1");
    for (const ch of channels) {
      if (done.has(ch.chat_id)) continue;
      if (this.left < 3) { await this.db.set(doneKey, { date: today, ids: [...done] }); return; }
      done.add(ch.chat_id);
      const rows = ch.chat_id === general
        ? await this.db.all("SELECT profession, COUNT(*) AS c FROM publications WHERE published_at>=? AND profession<>'' GROUP BY profession ORDER BY c DESC LIMIT 20", since)
        : await this.db.all("SELECT profession, COUNT(*) AS c FROM publications WHERE published_at>=? AND profession<>'' AND channel_id=? GROUP BY profession ORDER BY c DESC LIMIT 20", since, ch.chat_id);
      const tags = rows.map((r) => F.hashtag(r.profession)).filter(Boolean);
      if (!tags.length) continue;
      let text = "🔍 <b>Kasbingiz bo'yicha qidiring</b>\n\n" + tags.join(" ")
        + `\n\n💰 <b>Maosh bo'yicha:</b>\n${SALARY_TAGS}\n\nHeshtegni bosing — shu turdagi barcha vakansiyalar chiqadi.`;
      const sig = ch.signature || this.db.get("signature") || "";
      if (sig) text += "\n\n" + sig;
      const old = await this.db.one("SELECT * FROM search_posts WHERE channel_id=?", ch.chat_id);
      try {
        if (old) {
          try {
            await this.bot.call("editMessageText", { chat_id: ch.chat_id, message_id: old.message_id, text, parse_mode: "HTML" });
            continue;
          } catch (e) {
            if (e instanceof TgError && e.notModified) continue;
          }
        }
        const msg = await this.bot.send(ch.chat_id, text, { disable_notification: true });
        try { await this.bot.call("pinChatMessage", { chat_id: ch.chat_id, message_id: msg.message_id, disable_notification: true }); } catch { /* pin huquqi yo'q */ }
        await this.db.run("INSERT OR REPLACE INTO search_posts(channel_id, message_id, posted_at) VALUES(?,?,?)", ch.chat_id, msg.message_id, now());
      } catch (e) {
        console.warn("qidiruv posti joylanmadi", e.message);
      }
    }
    await this.db.set(doneKey, { date: today, ids: [...done] });
    await this.doneDaily("search");
  }

  // ------------------------------------------------------------------ hisobot
  async statsText(since, title, until = now() + 1) {
    const e = {};
    for (const r of await this.db.all("SELECT kind, COUNT(*) AS c FROM events WHERE ts>=? AND ts<? GROUP BY kind", since, until)) e[r.kind] = r.c;
    const reasons = await this.db.all("SELECT reason, COUNT(*) AS c FROM events WHERE ts>=? AND ts<? AND kind='rejected' GROUP BY reason ORDER BY c DESC", since, until);
    const byRegion = await this.db.all("SELECT region, COUNT(*) AS c FROM events WHERE ts>=? AND ts<? AND kind='published' GROUP BY region ORDER BY c DESC", since, until);
    const queue = await this.db.one("SELECT COUNT(*) AS c FROM queue");
    const unrouted = await this.db.one("SELECT COUNT(*) AS c FROM posts WHERE status='unrouted'");
    const lines = [
      `📊 <b>${title}</b>`, "",
      `📥 Kelgan postlar: <b>${e.received || 0}</b>`,
      `✅ Joylashlar (kanallar bo'yicha): <b>${e.published || 0}</b>`,
      `🚫 Rad etilgan: <b>${e.rejected || 0}</b>`,
      `♻️ Takror: <b>${e.duplicate || 0}</b>`,
      `❌ Yopilgan vakansiyalar: <b>${e.closed || 0}</b>`,
      `⌛ Eskirib o'chirilgan: <b>${e.expired || 0}</b>`,
      `📋 Navbatda: <b>${queue.c}</b>`,
    ];
    if (unrouted.c) lines.push(`⚠️ Kanalga ulanmagan viloyatlarda kutayotgan: <b>${unrouted.c}</b>`);
    if (reasons.length) {
      lines.push("", "<b>Rad etish sabablari:</b>");
      for (const r of reasons) lines.push(`• ${REASONS[r.reason] || r.reason}: ${r.c}`);
    }
    if (byRegion.length) {
      lines.push("", "<b>Viloyatlar bo'yicha joylashlar:</b>");
      for (const r of byRegion) lines.push(`• ${rname(r.region)}: ${r.c}`);
    }
    return lines.join("\n");
  }

  /** Ertalabki hisobot (report_time, standart 08:00): kechagi kun bo'yicha. */
  /** Kechagi (UTC kun) baza o'qishlari: ikkala bot, byudjetga nisbatan. */
  async usageLine() {
    const day = utcDay(Date.now() - 86400_000);
    const pct = (a, b) => `${Math.round((a / b) * 100)}%`;
    const lines = [];
    const me = await this.db.one("SELECT reads, writes FROM usage WHERE day=?", day);
    if (me) lines.push(`• Bizda ish: o'qish ${fmtK(me.reads)} / ${fmtK(budgetOf(this.db))} (${pct(me.reads, budgetOf(this.db))}), yozish ${fmtK(me.writes || 0)} / ${fmtK(writeBudgetOf(this.db))} (${pct(me.writes || 0, writeBudgetOf(this.db))})`);
    const key = this.db.get("kq_key");
    if (this.kq && key) {
      try {
        const r = await this.kq.fetch("https://kanalqidiruv/api/usage?day=" + day, { headers: { "X-Key": key } });
        if (r.ok) {
          const d = await r.json();
          if (d.reads != null) lines.push(`• Kanal qidiruv: ${fmtK(d.reads)} / ${fmtK(d.budget)} (${pct(d.reads, d.budget)})`);
        }
      } catch { /* kanal qidiruv javob bermadi */ }
    }
    if (!lines.length) return "";
    return "🗄 <b>Baza (kecha):</b>\n" + lines.join("\n") + "\n<i>Akkaunt limiti: kuniga 5 mln o'qish va 100 ming yozish (boshqa loyihalar bilan umumiy).</i>";
  }

  async dailyReport() {
    if (!(await this.dueDaily("report", this.db.get("report_time")))) return;
    await this.doneDaily("report");
    const today = localDayStart();
    const since = today - 86400;
    const yday = localNow(since).date;
    let text = await this.statsText(since, `Kunlik hisobot — kecha, ${fmtDate(yday)}`, today);
    // eng faol manbalar
    const top = await this.db.all(`SELECT s.username, s.title, COUNT(*) AS c FROM events e JOIN sources s ON s.id=e.source_id
      WHERE e.ts>=? AND e.ts<? AND e.kind='received' GROUP BY s.id ORDER BY c DESC LIMIT 5`, since, today);
    if (top.length) text += "\n\n🏆 <b>Eng faol manbalar:</b>\n" + top.map((s) => `• ${esc(s.title || "@" + s.username)}: ${s.c} ta post`).join("\n");
    // 48 soatdan beri jim manbalar (faqat ogohlantirish — bot hech qaysi manbani o'chirmaydi)
    const silent = await this.db.all(
      "SELECT title, username, region FROM sources WHERE active=1 AND COALESCE(last_post_at, added_at) < ?", now() - 48 * 3600);
    if (silent.length) {
      text += `\n\n🔕 <b>48 soatdan beri post chiqarmagan manbalar (${silent.length}):</b>\n`
        + silent.slice(0, 20).map((s) => `• ${esc(s.title || "@" + s.username)} (${rname(s.region)})`).join("\n")
        + (silent.length > 20 ? `\n… va yana ${silent.length - 20} ta` : "");
    }
    const broken = await this.db.all("SELECT username, error FROM sources WHERE active=1 AND error IS NOT NULL LIMIT 20");
    if (broken.length) {
      text += "\n\n⚠️ <b>O'qilmayotgan manbalar:</b>\n" + broken.map((s) => `• @${s.username}: ${esc(s.error)}`).join("\n");
    }
    // AI xizmatlari holati
    const ais = await this.db.all("SELECT name, active, skip_until, last_ok_at, last_error, last_error_at FROM ai_providers ORDER BY priority, id");
    if (!ais.some((p) => p.active)) text += "\n\n🤖 Faol AI xizmati yo'q — postlar oddiy shablon bilan chiqmoqda.";
    else {
      text += "\n\n🤖 <b>AI xizmatlari:</b>\n" + ais.filter((p) => p.active).map((p) => {
        const okRecent = p.last_ok_at && now() - p.last_ok_at < 86400;
        const errRecent = p.last_error_at && now() - p.last_error_at < 86400 && (!p.last_ok_at || p.last_error_at > p.last_ok_at);
        return `• ${esc(p.name)}: ${errRecent ? "⚠️ " + esc(String(p.last_error || "").slice(0, 80)) : okRecent ? "✅ ishlayapti" : "— kecha ishlatilmadi"}`;
      }).join("\n");
    }
    const us = await this.usageLine();
    if (us) text += "\n\n" + us;
    // o'z kanallarimiz obunachilari
    const sk = await this.seekerStats(since, today);
    if (sk) text += "\n\n" + sk;
    const subs = await this.ownSubs();
    if (subs.lines.length) text += "\n\n📈 <b>Kanallarimiz obunachilari</b> (kecha / 7 kunda):\n" + subs.lines.join("\n");
    await this.notify(text);
  }

  /** Ish izlovchilar boti: kechagi raqamlar (bot ulangan bo'lsa). */
  async seekerStats(since, until) {
    if (!this.db.get("seeker_token")) return "";
    const s = await this.db.one(`SELECT COUNT(*) AS n, SUM(joined_at>=? AND joined_at<?) AS new, SUM(active=1 AND blocked=0) AS act, SUM(resume IS NOT NULL) AS rz FROM seekers`, since, until);
    const sent = await this.db.one("SELECT COUNT(*) AS c FROM seek_match WHERE sent=1 AND sent_at>=? AND sent_at<?", since, until);
    const cmp = await this.db.one("SELECT COUNT(DISTINCT post_id) AS c FROM complaints WHERE at>=? AND at<? AND resolved=0", since, until);
    const top = await this.db.all("SELECT q FROM seek_queries WHERE last_at>=? ORDER BY n DESC LIMIT 5", since);
    const ap = await this.db.one("SELECT SUM(at>=? AND at<?) AS n, SUM(outcome='h' AND outcome_at>=? AND outcome_at<?) AS hired FROM seek_apply", since, until, since, until);
    return [`👤 <b>Ish izlovchilar boti</b> (@${esc(this.db.get("seeker_username") || "?")})`,
      `Foydalanuvchilar: <b>${s?.n || 0}</b> (kecha +${s?.new || 0}) · faol: ${s?.act || 0} · rezyume: ${s?.rz || 0}`,
      `Yuborilgan vakansiyalar: ${sent?.c || 0}${cmp?.c ? ` · ⚠️ ko'rilmagan shikoyatlar: ${cmp.c}` : ""}`,
      ap?.n || ap?.hired ? `📨 Murojaatlar: ${ap.n || 0}${ap.hired ? ` · 🎉 ishga kirganlar: ${ap.hired}` : ""}` : "",
      top.length ? `Ko'p qidirilgan: ${top.map((r) => esc(r.q)).join(", ")}` : ""].filter(Boolean).join("\n");
  }

  /** AI zaxirasi: oxirgi 6 soatda javob bergan xizmatlar 2 tadan kam bo'lsa — adminga eslatma (12 soatda bir). */
  async aiHealth() {
    if (!this.db.get("ai_enabled")) return null;
    const rows = await this.db.all("SELECT name, last_ok_at FROM ai_providers WHERE active=1");
    const working = rows.filter((r) => r.last_ok_at && now() - r.last_ok_at < 6 * 3600);
    if (working.length >= 2 || !rows.length) return working.length;
    const names = working.map((r) => r.name).join(", ");
    await this.notify([`🤖 <b>AI zaxirasi kam:</b> oxirgi 6 soatda ${working.length ? `faqat ${working.length} ta xizmat ishladi (${esc(names)})` : "birorta AI xizmati javob bermadi"}.`,
      "Bitta xizmat to'xtasa, postlar kutib qoladi. Yana bitta bepul AI qo'shing: 🤖 AI xizmatlari → 📚 Bepul AI'lar (har birining kalitini olish qo'llanmasi bor)."].join("\n"),
    "ai_backup", 12 * 3600);
    return working.length;
  }

  /** Dushanba 09:00 dan keyin: haftalik biznes-hisobot — o'sish, kasblar, izlovchilar, ish beruvchilar, daromad. */
  async weeklyBusiness() {
    const t = localNow();
    const week = `${t.y}-${Math.floor((localDayStart() / 86400 + 3) / 7)}`;
    if (t.wd !== 0 || !pastTime(this.db.get("weekly_report_time") || "09:00") || this.db.get("biz_week") === week) return;
    await this.db.set("biz_week", week);
    await this.notify(await this.businessText());
  }

  async businessText() {
    const db = this.db;
    const w1 = now() - 7 * 86400, w2 = now() - 14 * 86400;
    const fmt = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    const sign = (n) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : "0");
    const pct = (a, b) => (b ? ` (${a >= b ? "+" : "−"}${Math.abs(Math.round(((a - b) / b) * 100))}%)` : "");
    const lines = ["📊 <b>Haftalik hisobot</b> — «Bizda ish»", ""];
    // obunachilar
    const hist = db.get("own_subs") || {};
    const days = Object.keys(hist).sort();
    const cur = hist[days.at(-1)] || {}, old = hist[days[Math.max(0, days.length - 8)]] || {};
    const tot = (o) => Object.values(o).reduce((a, b) => a + (Number(b) || 0), 0);
    if (days.length) lines.push(`👥 Obunachilar: <b>${fmt(tot(cur))}</b> (${sign(tot(cur) - tot(old))} hafta)`);
    // postlar
    const pub = await db.one("SELECT SUM(published_at>=?) AS a, SUM(published_at<?) AS b FROM publications WHERE published_at>=?", w1, w1, w2);
    const listed = (await db.one("SELECT COALESCE(SUM(CAST(reason AS INTEGER)),0) AS n FROM events WHERE kind='listed' AND ts>=?", w1)).n;
    lines.push(`📤 Kanallarga chiqdi: <b>${fmt(pub.a)}</b> post${pct(pub.a, pub.b)}${listed ? ` + ro'yxatlarda ${fmt(listed)} ta` : ""}`);
    // kasblar
    const prof = await db.all(`SELECT profession, COUNT(*) AS c FROM posts WHERE created_at>=? AND status IN ('queued','published','expired','closed') AND profession<>''
      GROUP BY lower(profession) ORDER BY c DESC LIMIT 5`, w1);
    if (prof.length) lines.push(`💼 Eng ko'p e'lon: ${prof.map((r) => `${esc(r.profession)} (${r.c})`).join(", ")}`);
    const q = await db.all("SELECT q FROM seek_queries WHERE last_at>=? ORDER BY n DESC LIMIT 5", w1);
    if (q.length) lines.push(`🔎 Eng ko'p qidirilgan: ${q.map((r) => esc(r.q)).join(", ")}`);
    // izlovchilar boti
    if (db.get("seeker_token")) {
      const s = await db.one(`SELECT (SELECT COUNT(*) FROM seekers WHERE joined_at>=?) AS nw, (SELECT COUNT(*) FROM seekers WHERE last_seen>=?) AS act,
        (SELECT COUNT(*) FROM seekers WHERE joined_at>=? AND ref_by IS NOT NULL) AS ref, (SELECT COUNT(*) FROM seek_apply WHERE at>=?) AS ap,
        (SELECT COUNT(*) FROM seek_apply WHERE outcome='h' AND outcome_at>=?) AS hired`, w1, w1, w1, w1, w1);
      lines.push("", `👤 <b>Izlovchilar boti:</b> +${fmt(s.nw)} yangi (do'st taklifi bilan ${fmt(s.ref)}), faol ${fmt(s.act)}`,
        `📨 Murojaatlar: ${fmt(s.ap)} · 🎉 ishga kirganlar: ${fmt(s.hired)}`);
    }
    // ish beruvchilar va daromad
    const e = await db.one(`SELECT (SELECT COUNT(*) FROM emp_jobs WHERE created_at>=?) AS jobs,
      (SELECT COALESCE(SUM(price),0) FROM orders WHERE status IN ('paid','running','pinned','aired','done') AND paid_at>=?) AS inc,
      (SELECT COALESCE(SUM(price),0) FROM orders WHERE status IN ('paid','running','pinned','aired','done') AND paid_at>=? AND paid_at<?) AS inc0,
      (SELECT COUNT(*) FROM leads WHERE status='yangi') AS leads`, w1, w1, w2, w1);
    lines.push("", `🏢 Ish beruvchilardan e'lonlar: ${fmt(e.jobs)} · 🎯 yangi potensial mijozlar: ${fmt(e.leads)}`,
      `💵 Daromad: <b>${fmt(e.inc)} so'm</b>${e.inc0 ? pct(e.inc, e.inc0) : ""}`);
    // texnik
    const ai = await db.one("SELECT COUNT(*) AS n, SUM(last_ok_at>=?) AS ok FROM ai_providers WHERE active=1", now() - 6 * 3600);
    const reads = await db.all("SELECT reads FROM usage ORDER BY day DESC LIMIT 7");
    const avg = reads.length ? reads.reduce((a, r) => a + r.reads, 0) / reads.length : 0;
    lines.push("", `⚙️ AI: ${ai.ok || 0}/${ai.n || 0} ishlayapti · baza: kuniga o'rtacha ${fmtK(avg)} o'qish`,
      "<i>Raqiblar hisoboti — Kanal qidiruv botida (dushanba 10:00).</i>");
    return lines.join("\n");
  }

  /** Chorshanba kunduzi har kanalda: «Bizda ish» kanallari ro'yxati (obunachilar, haftalik vakansiyalar) — o'zaro reklama. */
  async crossPromo() {
    const t = localNow();
    if (this.db.get("cross_promo") === false || t.wd !== 2 || !pastTime(this.db.get("cross_promo_time") || "12:00")) return;
    if (this.publisher.pauseReason()) return;
    const done = this.db.get("cross_promo_done") || {};
    const chans = await this.db.all("SELECT * FROM channels WHERE active=1 AND bot_ok=1 AND username IS NOT NULL ORDER BY title");
    if (chans.length < 2) return;
    const hist = this.db.get("own_subs") || {};
    const subs = hist[Object.keys(hist).sort().at(-1)] || {};
    const week = await this.db.all("SELECT channel_id, COUNT(*) AS n FROM publications WHERE published_at>=? GROUP BY channel_id", now() - 7 * 86400);
    const wk = new Map(week.map((r) => [r.channel_id, r.n]));
    const general = this.db.get("general_channel_id");
    const bot = this.db.get("seeker_username");
    for (const ch of chans) {
      if (done[ch.chat_id] === t.date || this.left < 3) continue;
      done[ch.chat_id] = t.date;
      await this.db.set("cross_promo_done", done);
      const lines = ["📢 <b>«Bizda ish» kanallari</b> — viloyatingizdagi ishlar alohida kanalda", ""];
      for (const c of [...chans].sort((a, b) => (b.chat_id === general) - (a.chat_id === general))) {
        const extra = [subs[c.chat_id] ? `${String(subs[c.chat_id]).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} obunachi` : "", wk.get(c.chat_id) ? `haftada ${wk.get(c.chat_id)} ta vakansiya` : ""].filter(Boolean).join(" · ");
        lines.push(`${c.chat_id === ch.chat_id ? "📍" : "•"} <a href="https://t.me/${c.username}">${esc(c.title)}</a>${extra ? ` — ${extra}` : ""}${c.chat_id === ch.chat_id ? " <i>(siz shu yerdasiz)</i>" : ""}`);
      }
      lines.push("", "Qarindosh va do'stlaringiz boshqa viloyatda ish qidirayotgan bo'lsa — shu postni ularga yuboring 🤝");
      if (bot) lines.push(`🔎 Kasbingiz bo'yicha shaxsiy xabarlar: @${bot}`);
      try {
        await this.bot.send(ch.chat_id, lines.join("\n"), bot ? { reply_markup: kb([[["🔔 Menga mos ish", `https://t.me/${bot}?start=d`]]]) } : {});
      } catch (e) { console.warn("promo", ch.chat_id, e.message); }
    }
  }

  /** Yakshanba kechqurun har kanalda: haftaning eng yuqori maoshli 10 ta (hali yopilmagan) vakansiyasi. */
  async weeklyTop() {
    const t = localNow();
    if (this.db.get("weekly_top") === false || t.wd !== 6 || !pastTime(this.db.get("weekly_top_time") || "18:00")) return;
    if (this.publisher.pauseReason()) return;
    const done = this.db.get("weekly_top_done") || {};
    const since = localDayStart() - 6 * 86400;
    const d0 = localNow(since);
    const p2 = (n) => String(n).padStart(2, "0");
    const title = `🏆 <b>Haftaning TOP-10 eng yuqori maoshli vakansiyasi</b> — ${p2(d0.d)}.${p2(d0.mo)}–${p2(t.d)}.${p2(t.mo)}`;
    for (const ch of await this.db.all("SELECT * FROM channels WHERE active=1 AND bot_ok=1")) {
      if (done[ch.chat_id] === t.date || this.left < 3) continue;
      done[ch.chat_id] = t.date;
      await this.db.set("weekly_top_done", done);
      const text = await channelDigest(this.db, ch, Number(this.db.get("usd_rate")) || 12800, 10, { since, title, min: 5 });
      if (!text) continue;
      const bot = this.db.get("seeker_username");
      try {
        await this.bot.send(ch.chat_id, text, bot ? { reply_markup: kb([[["🔔 Mos ish haqida xabar olish", `https://t.me/${bot}?start=d`]]]) } : {});
      } catch (e) { console.warn("top10", ch.chat_id, e.message); }
    }
  }

  /** Kanallarda kunlik dayjest: bugungi eng yaxshi (maoshi yuqori) vakansiyalar ro'yxati. */
  async channelDigests() {
    if (this.db.get("channel_digest") === false || !pastTime(this.db.get("channel_digest_time") || "20:00")) return;
    if (this.publisher.pauseReason()) return;
    const today = localNow().date;
    const done = this.db.get("channel_digest_done") || {};
    for (const ch of await this.db.all("SELECT * FROM channels WHERE active=1 AND bot_ok=1")) {
      if (done[ch.chat_id] === today || this.left < 3) continue;
      done[ch.chat_id] = today;
      await this.db.set("channel_digest_done", done);
      const text = await channelDigest(this.db, ch, Number(this.db.get("usd_rate")) || 12800);
      if (!text) continue;
      const bot = this.db.get("seeker_username");
      try {
        await this.bot.send(ch.chat_id, text, bot ? { reply_markup: kb([[["🔔 Mos ish haqida xabar olish", `https://t.me/${bot}?start=d`]]]) } : {});
      } catch (e) { console.warn("dayjest", ch.chat_id, e.message); }
    }
  }

  /** Eski postlar uchun qidiruv matni (bir martalik, oxirgi 7 kun). */
  async backfillSearch() {
    if (now() - Number(this.db.get("stext_idle") || 0) < 6 * 3600) return 0;
    const rows = await this.db.all(`SELECT id, raw_text, data_json FROM posts WHERE stext IS NULL AND data_json IS NOT NULL
      AND status IN ('queued','published','unrouted','expired','closed') AND created_at>=? LIMIT 150`, now() - 8 * 86400);
    if (!rows.length) { await this.db.set("stext_idle", now()); return 0; }
    await this.db.batch(rows.map((r) => ["UPDATE posts SET stext=? WHERE id=?", searchText(r, JSON.parse(r.data_json)), r.id]));
    return rows.length;
  }

  /** O'z kanallarimiz obunachilari: kuniga bir marta yoziladi (60 kun saqlanadi), o'zgarish satrlari qaytadi. */
  async ownSubs() {
    const day = localNow().date;
    const hist = this.db.get("own_subs") || {};
    const counts = hist[day] || {};
    const missing = (await this.db.all("SELECT chat_id FROM channels WHERE active=1")).filter((c) => counts[c.chat_id] == null);
    if (!hist[day] || missing.length) {
      for (const ch of missing) {
        if (this.left < 2) break;
        try { counts[ch.chat_id] = await this.bot.call("getChatMemberCount", { chat_id: ch.chat_id }); } catch { /* o'tkazib yuboramiz */ }
      }
      hist[day] = counts;
      const keep = Object.keys(hist).sort().slice(-60);
      for (const k of Object.keys(hist)) if (!keep.includes(k)) delete hist[k];
      await this.db.set("own_subs", hist);
    }
    const days = Object.keys(hist).sort();
    const at = (back) => hist[days[days.length - 1 - back]] || null;
    const cur = hist[day], prev = at(1), week = at(Math.min(7, days.length - 1));
    const lines = [];
    const sign = (n) => (n > 0 ? `+${n}` : String(n));
    for (const ch of await this.db.all("SELECT chat_id, title, username FROM channels WHERE active=1 ORDER BY title")) {
      const n = cur?.[ch.chat_id];
      if (n == null) continue;
      const d1 = prev?.[ch.chat_id] != null && prev !== cur ? sign(n - prev[ch.chat_id]) : "—";
      const d7 = week?.[ch.chat_id] != null && week !== cur ? sign(n - week[ch.chat_id]) : "—";
      lines.push(`• ${esc(ch.title || "@" + ch.username)}: <b>${n}</b> (${d1} / ${d7})`);
    }
    return { lines, today: cur || {} };
  }

  // ------------------------------------------------------------------ navbatni tozalash
  async expire() {
    const ttl = now() - Number(this.db.get("queue_ttl_hours")) * 3600;
    const rows = await this.db.all(
      // navbatga qo'yilgan vaqt bo'yicha (indeks) — butun navbat o'qilmaydi; qayta chiqarilgan (pullik) post ham darhol eskirmaydi
      "SELECT DISTINCT p.id, p.region, p.source_id FROM queue q INDEXED BY queue_time JOIN posts p ON p.id=q.post_id WHERE q.created_at<? LIMIT 200", ttl);
    const stmts = [];
    for (const r of rows) {
      stmts.push(["DELETE FROM queue WHERE post_id=?", r.id]);
      stmts.push(["UPDATE posts SET status=CASE WHEN EXISTS (SELECT 1 FROM publications WHERE post_id=?) THEN 'published' ELSE 'expired' END WHERE id=?", r.id, r.id]);
      stmts.push(["INSERT INTO events(ts, kind, region, source_id) VALUES(?,?,?,?)", now(), "expired", r.region, r.source_id]);
    }
    stmts.push(["UPDATE posts SET status='expired' WHERE status IN ('unrouted','new','hold') AND created_at<?", ttl]);
    await this.db.batch(stmts);
    for (const r of await this.db.all("SELECT region, COUNT(*) AS c FROM posts WHERE status='unrouted' GROUP BY region")) {
      await this.notify(`⚠️ <b>${rname(r.region)}</b> kanalga ulanmagan, ${r.c} ta post kutib turibdi.\n🔀 Yo'naltirish bo'limida ulang.`,
        `unrouted:${r.region}`);
    }
  }

  async purge() {
    const ttl = now() - Number(this.db.get("rejected_ttl_days")) * 86400;
    await this.db.batch([
      ["DELETE FROM posts WHERE status IN ('rejected','duplicate') AND created_at<?", ttl],
      ["UPDATE posts SET raw_text=NULL WHERE status IN ('expired','closed') AND created_at<?", ttl],
      ["DELETE FROM events WHERE ts<?", now() - 365 * 86400],
      ["DELETE FROM notify_log WHERE ts<?", now() - 7 * 86400],
      ["DELETE FROM fsm WHERE updated_at<?", now() - 86400],
      ["DELETE FROM seek_fsm WHERE at<?", now() - 3 * 86400],
      ["DELETE FROM seek_match WHERE at<?", now() - 14 * 86400],
      ["DELETE FROM complaints WHERE at<?", now() - 60 * 86400],
      ["DELETE FROM seek_apply WHERE at<?", now() - 90 * 86400],
      ["DELETE FROM post_phones WHERE created_at<?", now() - (Number(this.db.get("dup_days")) + 1) * 86400],
      ["DELETE FROM usage WHERE day<?", new Date(Date.now() - 40 * 86400_000).toISOString().slice(0, 10)],
      // o'rganish misollari: oxirgi 20 000 tasi saqlanadi
      ["DELETE FROM ml_examples WHERE created_at < (SELECT MIN(created_at) FROM (SELECT created_at FROM ml_examples ORDER BY created_at DESC LIMIT 20000))"],
    ]);
  }

  /** Bir martalik: mavjud postlarning telefonlarini post_phones jadvaliga ko'chirish (oxirgi dup_days kun). */
  async backfillPhones() {
    if (this.db.get("phones_ready")) return;
    const since = now() - (Number(this.db.get("dup_days")) + 1) * 86400;
    const from = Number(this.db.get("phones_bf_id")) || 0;
    const rows = await this.db.all(
      "SELECT id, phones_key, created_at FROM posts WHERE id>? AND created_at>=? AND phones_key IS NOT NULL AND phones_key<>'' ORDER BY id LIMIT 400", from, since);
    const stmts = [];
    for (const r of rows) for (const ph of r.phones_key.split(",")) if (ph) stmts.push(["INSERT OR IGNORE INTO post_phones(phone, post_id, created_at) VALUES(?,?,?)", ph, r.id, r.created_at]);
    if (stmts.length) await this.db.batch(stmts);
    if (rows.length < 400) await this.db.set("phones_ready", true);
    else await this.db.set("phones_bf_id", rows[rows.length - 1].id);
  }

  // ------------------------------------------------------------------ ko'rishlar soni (ochiq kanallarimiz)
  async updateViews() {
    const since = now() - 7 * 86400;
    const chans = await this.db.all(
      "SELECT DISTINCT p.channel_id, c.username FROM publications p JOIN channels c ON c.chat_id=p.channel_id WHERE p.published_at>=? AND c.username IS NOT NULL", since);
    for (const ch of chans) {
      if (this.left < 3) break;
      let posts;
      try {
        this.spend();
        ({ posts } = await fetchChannel(ch.username, { fetchImpl: this.fetch }));
      } catch { continue; }
      const stmts = posts.filter((p) => p.views != null)
        .map((p) => ["UPDATE publications SET views=? WHERE channel_id=? AND message_id=?", p.views, ch.channel_id, p.id]);
      await this.db.batch(stmts);
    }
  }

  /**
   * Har kanal uchun soatlik og'irlik: shu soatda chiqqan postlar o'rtacha ko'rishlari / kanal o'rtachasi (oxirgi 14 kun,
   * ko'rishlar yig'ilib bo'lgan — 1 kundan eski postlar). Kam ma'lumotli soatlar — 1.
   */
  async hourWeights() {
    const rows = await this.db.all("SELECT channel_id, published_at, views FROM publications WHERE published_at>=? AND published_at<? AND views IS NOT NULL AND views>0",
      now() - 14 * 86400, now() - 86400);
    const by = new Map();
    for (const r of rows) {
      if (!by.has(r.channel_id)) by.set(r.channel_id, Array.from({ length: 24 }, () => []));
      by.get(r.channel_id)[localNow(r.published_at).h].push(r.views);
    }
    const out = {};
    for (const [chId, hours] of by) {
      const all = hours.flat();
      if (all.length < 30) continue;
      const mean = all.reduce((a, b) => a + b, 0) / all.length;
      out[chId] = hours.map((v) => (v.length >= 3 ? Math.round((v.reduce((a, b) => a + b, 0) / v.length / mean) * 100) / 100 : 1));
    }
    await this.db.set("hour_weights", out);
    return Object.keys(out).length;
  }

  // ------------------------------------------------------------------ holat nazorati
  async health() {
    const req = this.db.get("emergency_requested_at");
    if (req && !this.db.get("emergency_active") && now() - req >= 48 * 3600) {
      await this.db.set("emergency_active", true);
      await this.notify("🔐 Favqulodda rejim yoqildi: zaxira admin endi admin panelni boshqara oladi.");
    }
    const s = await this.db.one("SELECT COUNT(*) AS total, SUM(error IS NOT NULL) AS bad FROM sources WHERE active=1");
    if (s.total >= 3 && s.bad === s.total) {
      await this.notify("🚨 Birorta manba o'qilmayapti! t.me bilan muammo bo'lishi mumkin.", "tme_all", 6 * 3600);
    }
    // kuzatuvchi: kunduzi 3 soat birorta post kelmasa (manbalar bor-u, o'qish to'xtagan bo'lishi mumkin)
    const lt = localNow();
    const active = s.total || 0;
    if (active >= 5 && lt.h >= 10 && lt.h < 22) {
      const last = await this.db.one("SELECT MAX(ts) AS t FROM events WHERE kind='received'");
      const lastOk = await this.db.one("SELECT MAX(last_ok_at) AS t FROM sources WHERE active=1");
      if (!last.t || now() - last.t > 3 * 3600) {
        const why = !lastOk.t || now() - lastOk.t > 1800 ? "manbalar o'qilmayapti (t.me bilan aloqa yoki cheklov)" : "manbalar o'qilyapti, lekin yangi post yo'q";
        await this.notify(`🚨 <b>3 soatdan beri birorta yangi post kelmadi.</b>\nSabab: ${why}.\nManbalar: ${active} ta faol.`, "no_posts", 3 * 3600);
      }
    }
    // navbatda post bor, lekin 2 soatdan beri hech narsa chiqmayapti
    // eng eski navbatdagi post (indeks bo'yicha, butun navbat sanalmaydi)
    const q = lt.h >= 9 && lt.h < 22 ? await this.db.one("SELECT MIN(created_at) AS oldest FROM queue") : null;
    if (q?.oldest && q.oldest < now() - 2 * 3600) {
      const pub = await this.db.one("SELECT MAX(ts) AS t FROM events WHERE kind='published'");
      if (!pub.t || now() - pub.t > 2 * 3600) {
        await this.notify(`🚨 <b>Navbatda postlar bor, lekin 2 soatdan beri hech narsa joylanmadi.</b>\nBot kanallarda admin ekanini va jadval/oraliq sozlamalarini tekshiring.`, "no_publish", 3 * 3600);
      }
    }
    // AI'lar ketma-ket ishlamayapti
    const streak = Number(this.db.get("ai_fail_streak") || 0);
    if (streak >= 10) {
      const errs = (await this.db.all("SELECT name, last_error FROM ai_providers WHERE active=1")).map((p) => `• ${esc(p.name)}: ${esc(String(p.last_error || "—").slice(0, 100))}`).join("\n");
      await this.notify(`🚨 <b>AI xizmatlari ketma-ket ${streak} marta ishlamadi</b> — postlar kutib turibdi.\n${errs}\n\n🤖 AI bo'limida yangi bepul xizmat qo'shing.`, "ai_down", 3 * 3600);
    }
    const stuck = await this.db.one("SELECT COUNT(*) AS c FROM posts WHERE status='new' AND created_at<?", now() - 3600);
    if (stuck.c > 50) {
      await this.notify(`⏳ ${stuck.c} ta post bir soatdan beri qayta ishlanmay turibdi. AI cheklovi tugagan bo'lishi mumkin — 🤖 AI bo'limiga qarang.`,
        "stuck", 6 * 3600);
    }
  }

  async usdRate() {
    try {
      this.spend();
      const r = await this.fetch("https://cbu.uz/uz/arkhiv-kursov-valyut/json/USD/");
      const data = await r.json();
      const rate = parseFloat(data[0].Rate);
      if (rate > 1000 && rate < 100000) await this.db.set("usd_rate", rate);
    } catch (e) {
      console.log("dollar kursi olinmadi", e.message);
    }
  }
}
