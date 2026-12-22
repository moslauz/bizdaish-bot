// Kanallarga joylash: navbat, interval, tanaffuslar, yopilgan va tahrirlangan vakansiyalar.
import * as F from "./filters.js";
import { now } from "./db.js";
import { CAPTION_LIMIT, TEXT_LIMIT, render, visibleLen } from "./formatter.js";
import { TgError } from "./tg.js";
import { Defer } from "./processor.js";

// O'zbekiston vaqti: UTC+5 (yozgi vaqt yo'q)
export const TZ_OFFSET = 5 * 3600;
/** Mahalliy vaqt: {y, mo, d, h, mi, wd (0=dushanba), date "YYYY-MM-DD", hm "HH:MM"} */
export function localNow(ts = now()) {
  const d = new Date((ts + TZ_OFFSET) * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return {
    y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(),
    wd: (d.getUTCDay() + 6) % 7,
    date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
    hm: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
  };
}
/** Bugun mahalliy 00:00 ning unix vaqti */
export function localDayStart(ts = now()) {
  return Math.floor((ts + TZ_OFFSET) / 86400) * 86400 - TZ_OFFSET;
}
const toMin = (hm) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
export function inWindow(hm, start, end) {
  const t = toMin(hm), s = toMin(start), e = toMin(end);
  return s <= e ? (t >= s && t < e) : (t >= s || t < e);
}

export function postLink(ch, messageId) {
  if (ch.username) return `https://t.me/${ch.username}/${messageId}`;
  return `https://t.me/c/${String(ch.chat_id).replace(/^-100/, "")}/${messageId}`;
}

export class Publisher {
  constructor(db, bot, notify) {
    this.db = db;
    this.bot = bot;
    this.notify = notify;
  }

  pauseReason() {
    if (this.db.get("paused")) return "Tizim to'xtatilgan";
    const t = localNow();
    if (inWindow(t.hm, this.db.get("night_start"), this.db.get("night_end"))) return "Tungi tanaffus";
    if (this.db.get("juma_enabled") && t.wd === 4 && inWindow(t.hm, this.db.get("juma_start"), this.db.get("juma_end"))) return "Juma tanaffusi";
    return null;
  }

  async holidayHold() {
    if (!this.db.get("holidays_enabled")) return false;
    const row = await this.db.one("SELECT posted FROM holidays WHERE date=?", localNow().date);
    return !!(row && !row.posted);
  }

  /**
   * Post tugmalari. region berilsa (kanal postlari) — ish izlovchilar botiga «Menga mos ish» tugmasi qo'shiladi:
   * u botni shu viloyat bilan ochadi (foydalanuvchi hech narsa tanlamaydi).
   */
  markup(link, extra = null, region = undefined) {
    const rows = [];
    for (const row of (extra ?? this.db.get("buttons")) || []) {
      const btns = [];
      for (const b of row) {
        let url = b.url || "";
        if (url === "{share}") {
          if (!link) continue;
          url = "https://t.me/share/url?url=" + encodeURIComponent(link);
        }
        if (url) btns.push({ text: b.text, url });
      }
      if (btns.length) rows.push(btns);
    }
    const bot = this.db.get("seeker_username");
    if (region !== undefined && bot && this.db.get("seeker_enabled") !== false && this.db.get("seeker_channel_button") !== false) {
      const arg = region && region !== "butun" ? `r_${region}` : "c";
      rows.push([{ text: this.db.get("seeker_button_text") || "🔎 Menga mos ish topish", url: `https://t.me/${bot}?start=${arg}` }]);
    }
    return rows.length ? { inline_keyboard: rows } : undefined;
  }

  /** Har bir kanalga navbati kelgan bitta postni joylaydi. maxSends — shu ishga tushishdagi chegara. */
  async tick(maxSends = 10) {
    if (now() < (this.db.get("flood_until") || 0) || this.pauseReason() || (await this.holidayHold())) return 0;
    const general = this.db.get("general_channel_id");
    const channels = await this.db.all("SELECT * FROM channels WHERE active=1 AND bot_ok=1");
    let sent = 0;
    const hour = localNow().h;
    for (const ch of channels) {
      if (sent >= maxSends) break;
      const def = ch.chat_id === general ? this.db.get("interval_general_sec") : this.db.get("interval_region_sec");
      // faol soatlarda tezroq, sokin soatlarda sekinroq (o'rtacha tezlik o'zgarmaydi)
      const w = this.hourWeight(ch.chat_id, hour);
      const interval = (ch.interval_sec || Number(def)) / w;
      if (ch.last_post_at && now() - ch.last_post_at < interval) continue;
      if (ch.daily_limit) {
        // kunlik limiti to'lgan kanal shu kun qayta sanalmaydi (har 20 soniyada o'qimaslik uchun)
        const full = this.db.get("pub_full") || {};
        const today = localNow().date;
        if (full[ch.chat_id] === today) continue;
        const c = await this.db.one("SELECT COUNT(*) AS c FROM publications WHERE channel_id=? AND published_at>=?", ch.chat_id, localDayStart());
        if (c.c >= ch.daily_limit) {
          for (const k of Object.keys(full)) if (full[k] !== today) delete full[k];
          await this.db.set("pub_full", { ...full, [ch.chat_id]: today });
          continue;
        }
        // kunlik limit kun bo'yi teng taqsimlanadi: qolgan vaqt / qolgan postlar
        if (this.db.get("smart_pacing") !== false && ch.last_post_at && now() - ch.last_post_at < this.pace(ch.daily_limit - c.c) / w) continue;
      }
      // eng to'liq e'lon oldin; har 1 ball ≈ 30 daqiqa yangilikka teng (admin "keyingi" qilgani — 100 ball).
      // Eng faol soatlarda sifat ko'proq hisobga olinadi: eng yaxshi e'lonlar ko'proq odamga yetadi.
      const per = w >= 1.2 ? 5400 : 1800;
      const item = await this.db.one(
        `SELECT q.id, q.post_id FROM queue q JOIN posts p ON p.id=q.post_id WHERE q.channel_id=? AND p.status='queued' ORDER BY q.priority*${per} + q.created_at DESC, q.id LIMIT 1`,
        ch.chat_id);
      if (!item) continue;
      if (await this.publish(item.id, item.post_id, ch)) sent++;
      if (now() < (this.db.get("flood_until") || 0)) break;
    }
    return sent;
  }

  /** Kanal uchun shu soatning og'irligi (ko'rishlar statistikasidan, 0.6–1.6; ma'lumot bo'lmasa 1). */
  hourWeight(chatId, hour) {
    if (this.db.get("smart_hours") === false) return 1;
    const w = (this.db.get("hour_weights") || {})[chatId]?.[hour];
    return w ? Math.min(1.6, Math.max(0.6, Number(w))) : 1;
  }

  /** Qolgan `left` ta postni tungi tanaffusgacha teng taqsimlash uchun oraliq (soniya). */
  pace(left) {
    if (left <= 0) return Infinity;
    const t = localNow();
    const start = this.db.get("night_start"), end = this.db.get("night_end");
    let until = (start === end ? 24 * 60 : toMin(start)) - (t.h * 60 + t.mi);
    if (until <= 0) until += 24 * 60;
    return Math.floor((until * 60) / left * 0.9);
  }

  async publish(queueId, postId, ch) {
    const post = await this.db.one("SELECT * FROM posts WHERE id=?", postId);
    const data = JSON.parse(post.data_json);
    const signature = ch.signature || this.db.get("signature") || "";
    let image = ch.image_file_id || this.db.get("image_file_id");
    // asl matn surat ostiga sig'masa (1024 belgi) — mazmun qisqarmasin, surat'siz matn sifatida chiqadi
    if (image && data.original_html && visibleLen(render(data, post.region, signature, { salaryTag: data.salary_tag, limit: TEXT_LIMIT })) > CAPTION_LIMIT) image = null;
    const text = render(data, post.region, signature, { salaryTag: data.salary_tag, limit: image ? CAPTION_LIMIT : TEXT_LIMIT });
    let msg;
    try {
      msg = image
        ? await this.bot.call("sendPhoto", { chat_id: ch.chat_id, photo: image, caption: text, parse_mode: "HTML", reply_markup: this.markup(null, null, post.region) })
        : await this.bot.send(ch.chat_id, text, { reply_markup: this.markup(null, null, post.region) });
    } catch (e) {
      if (!(e instanceof TgError)) throw e;
      if (e.retryAfter) {
        await this.db.set("flood_until", now() + e.retryAfter + 1);
        await this.notify(`⏳ Telegram cheklovi: ${e.retryAfter} soniya kutilmoqda.`, "flood", 1800);
      } else if (e.forbidden) {
        await this.db.run("UPDATE channels SET bot_ok=0 WHERE chat_id=?", ch.chat_id);
        await this.notify(`⚠️ Bot «${ch.title}» kanalida post joylay olmayapti: ${e.message}\nBotni kanalga qayta admin qiling.`, `forbidden:${ch.chat_id}`);
      } else if (e.code === 400) {
        await this.db.run("DELETE FROM queue WHERE id=?", queueId);
        await this.notify(`⚠️ Post #${postId} «${ch.title}» kanaliga joylanmadi: ${e.message}`, "badreq", 600);
      }
      return false;
    }
    const link = postLink(ch, msg.message_id);
    const hasShare = (this.db.get("buttons") || []).some((row) => row.some((b) => b.url === "{share}"));
    if (hasShare) {
      try {
        await this.bot.call("editMessageReplyMarkup", { chat_id: ch.chat_id, message_id: msg.message_id, reply_markup: this.markup(link, null, post.region) });
      } catch { /* muhim emas */ }
    }
    await this.db.batch([
      ["INSERT INTO publications(post_id, channel_id, message_id, region, profession, published_at, has_photo) VALUES(?,?,?,?,?,?,?)",
        postId, ch.chat_id, msg.message_id, post.region, post.profession, now(), image ? 1 : 0],
      ["DELETE FROM queue WHERE id=?", queueId],
      ["UPDATE channels SET last_post_at=? WHERE chat_id=?", now(), ch.chat_id],
      ["UPDATE posts SET status='published' WHERE id=? AND NOT EXISTS (SELECT 1 FROM queue WHERE post_id=?)", postId, postId],
      ["INSERT INTO events(ts, kind, region, source_id, channel_id) VALUES(?,?,?,?,?)", now(), "published", post.region, post.source_id, ch.chat_id],
    ]);
    return true;
  }

  // ------------------------------------------------------------------ hamkor post o'zgarishlari
  async renderFor(pub, post, data, closed) {
    const ch = await this.db.one("SELECT signature FROM channels WHERE chat_id=?", pub.channel_id);
    const signature = ch?.signature || this.db.get("signature") || "";
    return render(data, post.region, signature, { closed, salaryTag: data.salary_tag, limit: pub.has_photo ? CAPTION_LIMIT : TEXT_LIMIT });
  }

  async editPublication(pub, text) {
    const ch = await this.db.one("SELECT * FROM channels WHERE chat_id=?", pub.channel_id);
    const mk = this.markup(ch ? postLink(ch, pub.message_id) : null, null, pub.region ?? null);
    try {
      if (pub.has_photo) {
        await this.bot.call("editMessageCaption", { chat_id: pub.channel_id, message_id: pub.message_id, caption: text, parse_mode: "HTML", reply_markup: mk });
      } else {
        await this.bot.call("editMessageText", { chat_id: pub.channel_id, message_id: pub.message_id, text, parse_mode: "HTML", reply_markup: mk, link_preview_options: { is_disabled: true } });
      }
    } catch (e) {
      if (!(e instanceof TgError) || !e.notModified) console.warn("tahrirlanmadi", e.message);
    }
  }

  async onSourceDeleted(sourceId, msgIds) {
    for (const mid of msgIds) {
      const post = await this.db.one("SELECT * FROM posts WHERE source_id=? AND source_msg_id=?", sourceId, mid);
      if (!post || !["queued", "published", "unrouted", "new"].includes(post.status)) continue;
      await this.db.batch([
        ["DELETE FROM queue WHERE post_id=?", post.id],
        ["UPDATE posts SET status='closed' WHERE id=?", post.id],
        ["INSERT INTO events(ts, kind, region, source_id) VALUES(?,?,?,?)", now(), "closed", post.region, sourceId],
      ]);
      if (!post.data_json) continue;
      const data = JSON.parse(post.data_json);
      for (const pub of await this.db.all("SELECT * FROM publications WHERE post_id=? AND closed=0", post.id)) {
        await this.editPublication(pub, await this.renderFor(pub, post, data, true));
        await this.db.run("UPDATE publications SET closed=1 WHERE id=?", pub.id);
      }
    }
  }

  async onSourceEdited(sourceId, msgId, text, processor, html = null) {
    const post = await this.db.one("SELECT * FROM posts WHERE source_id=? AND source_msg_id=?", sourceId, msgId);
    if (!post) return;
    const newHash = F.textHash(text);
    if (newHash === post.src_hash) return;
    await this.db.run("UPDATE posts SET src_hash=? WHERE id=?", newHash, post.id);
    if (post.status === "new") {
      await this.db.run("UPDATE posts SET raw_text=?, raw_html=? WHERE id=?", text, html, post.id);
      return;
    }
    if (!["queued", "published"].includes(post.status)) return;
    if (await processor.checkText(text)) return; // yangi matn filtrdan o'tmasa, eski variant qoladi
    let data, bad;
    try {
      [data, bad] = await processor.analyze(text, post.region, await this.db.sourceUsernames());
    } catch (e) {
      if (e instanceof Defer) return; // AI ishlamasa eski variant qoladi
      throw e;
    }
    if (bad || !data) return;
    const old = post.data_json ? JSON.parse(post.data_json) : {};
    data.salary_tag = F.salaryTag(data.salary_min, data.salary_max, data.salary_currency, data.salary_period, Number(this.db.get("usd_rate")));
    if (data.region_guess == null) data.region_guess = old.region_guess ?? null;
    if (this.db.get("keep_original")) data.original_html = await processor.originalHtml(html, text, data);
    await this.db.run("UPDATE posts SET data_json=?, raw_text=?, raw_html=?, text_hash=? WHERE id=?", JSON.stringify(data), text, html, F.textHash(text), post.id);
    for (const pub of await this.db.all("SELECT * FROM publications WHERE post_id=? AND closed=0", post.id)) {
      await this.editPublication(pub, await this.renderFor(pub, post, data, false));
    }
  }
}
