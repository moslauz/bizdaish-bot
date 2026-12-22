// Hamkor kanallarni t.me/s orqali kuzatish: yangi postlar, o'chirilgan va tahrirlangan postlar.
import * as F from "./filters.js";
import { now } from "./db.js";
import { TmeError, fetchChannel } from "./tme.js";
import { rname } from "./regions.js";

const CHECK_EVERY = 10 * 60;      // tahrir/o'chirishni tekshirish oralig'i
const TRACK_HOURS = 48;           // shuncha soatlik postlar kuzatiladi

export class Poller {
  constructor(db, processor, publisher, notify, fetchImpl = fetch) {
    this.db = db;
    this.processor = processor;
    this.publisher = publisher;
    this.notify = notify;
    this.fetch = (...a) => fetchImpl(...a);
    this.requests = 0;
  }

  get(username, opts = {}) {
    this.requests++;
    return fetchChannel(username, { ...opts, fetchImpl: this.fetch });
  }

  /** Manbalar ko'payganda oraliq o'zi uzayadi: har daqiqada `poll_batch` ta tekshiriladi. */
  async adjustInterval() {
    const base = Number(this.db.get("poll_interval_sec")) || 120;
    const batch = Number(this.db.get("poll_batch")) || 8;
    // manbalar soni soatiga bir marta sanaladi
    let sc = this.db.get("src_count");
    if (!sc || now() - sc.at > 3600) {
      sc = { n: (await this.db.one("SELECT COUNT(*) AS c FROM sources WHERE active=1")).c, at: now() };
      await this.db.set("src_count", sc);
    }
    const n = sc.n;
    const need = Math.ceil((n / batch) * 60 * 1.15);
    this.interval = Math.max(base, need);
    if (need > 900) {
      await this.notify(`ℹ️ Manbalar soni ${n} ta — bepul tarifda har biri ~${Math.round(need / 60)} daqiqada bir tekshiriladi. `
        + "Postlar biroz kechroq kelishi mumkin; faol bo'lmagan manbalarni olib tashlash yoki to'xtatish tezlashtiradi.", "poll_capacity", 7 * 86400);
    }
    return this.interval;
  }

  nextPoll() {
    const base = this.interval || Number(this.db.get("poll_interval_sec")) || 120;
    return now() + base + Math.floor(Math.random() * Math.max(10, base / 4));
  }

  /** Navbati kelgan manbalardan yangi postlarni oladi. */
  async pollDue(limit) {
    if (now() < (this.db.get("tme_backoff_until") || 0)) return 0;
    await this.adjustInterval();
    const rows = await this.db.all(
      "SELECT * FROM sources WHERE active=1 AND next_poll_at<=? ORDER BY next_poll_at LIMIT ?", now(), limit);
    let got = 0;
    for (const s of rows) {
      try {
        got += await this.pollOne(s);
      } catch (e) {
        if (!(e instanceof TmeError)) throw e;
        await this.onError(s, e);
        if (/429/.test(e.message)) {
          await this.db.set("tme_backoff_until", now() + 180);
          break;
        }
      }
    }
    return got;
  }

  async pollOne(s) {
    if (s.last_id == null) {
      // Birinchi marta: eski postlar olinmaydi, faqat bundan keyingilari.
      const { posts, title } = await this.get(s.username);
      const last = posts.length ? posts[posts.length - 1].id : 0;
      await this.okUpdate(s, last, title, this.nextPoll());
      return 0;
    }
    const { posts, title } = await this.get(s.username, { after: s.last_id });
    const fresh = posts.filter((p) => p.id > s.last_id);
    const maxAge = Number(this.db.get("queue_ttl_hours")) * 3600;
    const usable = fresh.filter((p) => !p.date || now() - p.date < maxAge);
    const n = usable.length ? await this.processor.ingest(s, usable) : 0;
    const last = fresh.length ? fresh[fresh.length - 1].id : s.last_id;
    // 20 tadan ko'p yangi post bo'lsa — keyingisi darhol olinadi
    const next = fresh.length >= 15 ? now() : this.nextPoll();
    await this.okUpdate(s, last, title, next);
    return n;
  }

  async onError(s, e) {
    const fails = s.fail_count + 1;
    if (e.permanent) {
      await this.db.run("UPDATE sources SET error=?, fail_count=?, next_poll_at=? WHERE id=?",
        e.message, fails, now() + 6 * 3600, s.id);
      await this.notify(
        `⚠️ <b>@${s.username}</b> (${rname(s.region)}) o'qilmayapti: ${e.message}.\n`
        + "Kanal yopiq bo'lib qolgan yoki nomi o'zgargan bo'lishi mumkin. Manbalar bo'limida tekshiring.",
        `src:${s.id}`, 24 * 3600);
      return;
    }
    const base = Number(this.db.get("poll_interval_sec")) || 120;
    const wait = Math.min(base * 2 ** Math.min(fails, 5), 3600);
    await this.db.run("UPDATE sources SET error=?, fail_count=?, next_poll_at=? WHERE id=?",
      e.message, fails, now() + wait, s.id);
    if (fails === 10) {
      await this.notify(`⚠️ <b>@${s.username}</b> bir necha marta o'qilmadi: ${e.message}`, `srcfail:${s.id}`, 24 * 3600);
    }
  }

  /** Yaqinda olingan postlar hamkor kanalda o'chirilgan yoki tahrirlanganini tekshiradi. */
  /** Muvaffaqiyatli o'qishdan keyin: xato ustunlari faqat o'zgargan bo'lsa yoziladi (indeks yozuvlarini tejash). */
  async okUpdate(s, last, title, next) {
    const reset = s.error != null || s.fail_count ? ", error=NULL, fail_count=0" : "";
    const t = title && title !== s.title ? title : null;
    await this.db.run(`UPDATE sources SET last_id=?, last_ok_at=?, next_poll_at=?${t ? ", title=?" : ""}${reset} WHERE id=?`,
      ...(t ? [last, now(), next, t, s.id] : [last, now(), next, s.id]));
  }

  async checkChanges(limit) {
    if (now() < (this.db.get("tme_backoff_until") || 0)) return 0;
    const since = now() - TRACK_HOURS * 3600;
    // D1 o'qishlarini tejash: avval vaqti kelgan manbalar, keyin har biri uchun bitta post indeks bo'yicha tekshiriladi
    const cand = await this.db.all("SELECT s.* FROM sources s INDEXED BY sources_check_ok WHERE s.active=1 AND s.error IS NULL AND s.next_check_at<=? ORDER BY s.next_check_at LIMIT ?",
      now(), limit * 4);
    const rows = [];
    for (const c of cand) {
      if (rows.length >= limit) break;
      const has = await this.db.one("SELECT 1 AS x FROM posts WHERE source_id=? AND created_at>=? AND status IN ('new','queued','published','unrouted') LIMIT 1", c.id, since);
      if (has) rows.push(c);
      else await this.db.run("UPDATE sources SET next_check_at=? WHERE id=?", now() + CHECK_EVERY, c.id);
    }
    let n = 0;
    for (const s of rows) {
      await this.db.run("UPDATE sources SET next_check_at=? WHERE id=?", now() + CHECK_EVERY, s.id);
      try {
        n += await this.checkOne(s, since);
      } catch (e) {
        if (!(e instanceof TmeError)) throw e;
        if (/429/.test(e.message)) { await this.db.set("tme_backoff_until", now() + 180); break; }
      }
    }
    return n;
  }

  async checkOne(s, since) {
    const ours = await this.db.all(
      "SELECT source_msg_id, src_hash FROM posts WHERE source_id=? AND created_at>=? AND status IN ('new','queued','published','unrouted') ORDER BY source_msg_id",
      s.id, since);
    if (!ours.length) return 0;
    let { posts } = await this.get(s.username);
    if (posts.length && ours[0].source_msg_id < posts[0].id) {
      // Kuzatilayotgan eng eski post birinchi sahifada yo'q — oldingi sahifani ham olamiz
      const older = await this.get(s.username, { before: posts[0].id });
      posts = [...older.posts, ...posts];
    }
    if (posts.length < 2) return 0;
    const byId = new Map(posts.map((p) => [p.id, p]));
    const lo = posts[0].id, hi = posts[posts.length - 1].id;
    const deleted = [];
    let changes = 0;
    for (const o of ours) {
      const id = o.source_msg_id;
      if (id < lo || id > hi) continue;
      const p = byId.get(id);
      if (!p) { deleted.push(id); continue; }
      if (p.text && F.textHash(p.text) !== o.src_hash) {
        await this.publisher.onSourceEdited(s.id, id, p.text, this.processor, p.html);
        changes++;
      }
    }
    if (deleted.length) {
      await this.publisher.onSourceDeleted(s.id, deleted);
      changes += deleted.length;
    }
    return changes;
  }
}
