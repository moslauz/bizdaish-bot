// D1 (SQLite) sxemasi va yordamchi qatlam.
import { DEFAULT_SETTINGS, DEFAULT_WORDS } from "./defaults.js";
import { utcDay } from "./usage.js";

export const now = () => Math.floor(Date.now() / 1000);

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // Hamkor kanallar (faqat ochiq: t.me/s/<username> orqali o'qiladi)
  `CREATE TABLE IF NOT EXISTS sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    title TEXT,
    region TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    last_id INTEGER,              -- oxirgi ko'rilgan post raqami
    next_poll_at INTEGER NOT NULL DEFAULT 0,
    next_check_at INTEGER NOT NULL DEFAULT 0,  -- tahrir/o'chirishni tekshirish vaqti
    last_ok_at INTEGER,
    last_post_at INTEGER,
    error TEXT,
    fail_count INTEGER NOT NULL DEFAULT 0,
    added_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sources_poll ON sources(active, next_poll_at)`,
  `CREATE TABLE IF NOT EXISTS channels (
    chat_id INTEGER PRIMARY KEY,
    username TEXT,
    title TEXT,
    signature TEXT,
    image_file_id TEXT,
    interval_sec INTEGER,
    daily_limit INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    bot_ok INTEGER NOT NULL DEFAULT 1,
    last_post_at INTEGER,
    added_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS routes (region TEXT NOT NULL, channel_id INTEGER NOT NULL, PRIMARY KEY (region, channel_id))`,
  `CREATE TABLE IF NOT EXISTS region_settings (region TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 1, to_general INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS region_words (region TEXT NOT NULL, word TEXT NOT NULL, PRIMARY KEY (region, word))`,
  `CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id INTEGER NOT NULL,
    source_msg_id INTEGER NOT NULL,
    region TEXT NOT NULL,
    status TEXT NOT NULL,          -- new | processing | queued | published | rejected | duplicate | closed | expired | unrouted
    reject_reason TEXT,
    reject_detail TEXT,
    raw_text TEXT,
    raw_html TEXT,                 -- asl post (Telegram HTML)
    data_json TEXT,
    text_hash TEXT,
    src_hash TEXT,                 -- hamkor matnining xeshi (tahrirni aniqlash uchun)
    phones_key TEXT,
    title_key TEXT,
    profession TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (source_id, source_msg_id))`,
  `CREATE INDEX IF NOT EXISTS posts_hash ON posts(text_hash, created_at)`,
  `CREATE TABLE IF NOT EXISTS tg_users (username TEXT PRIMARY KEY, kind TEXT NOT NULL, checked_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS posts_phones ON posts(phones_key, created_at)`,
  `CREATE INDEX IF NOT EXISTS posts_status ON posts(status, created_at)`,
  `CREATE INDEX IF NOT EXISTS posts_source ON posts(source_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS ml_examples (
    post_id INTEGER PRIMARY KEY,
    label TEXT NOT NULL,
    feats TEXT NOT NULL,
    source TEXT NOT NULL,
    pred TEXT,
    pred_p REAL,
    created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ml_examples_t ON ml_examples(created_at)`,
  `CREATE TABLE IF NOT EXISTS ml_model (id INTEGER PRIMARY KEY, data TEXT NOT NULL, n INTEGER NOT NULL, trained_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    channel_id INTEGER NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (post_id, channel_id))`,
  `CREATE INDEX IF NOT EXISTS queue_channel ON queue(channel_id, priority DESC, id)`,
  `CREATE INDEX IF NOT EXISTS queue_time ON queue(created_at)`,
  `CREATE TABLE IF NOT EXISTS publications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    channel_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    region TEXT,
    profession TEXT,
    published_at INTEGER NOT NULL,
    closed INTEGER NOT NULL DEFAULT 0,
    has_photo INTEGER NOT NULL DEFAULT 0,
    views INTEGER)`,
  `CREATE INDEX IF NOT EXISTS pub_post ON publications(post_id)`,
  `CREATE INDEX IF NOT EXISTS pub_time ON publications(published_at)`,
  `CREATE INDEX IF NOT EXISTS pub_channel ON publications(channel_id, published_at)`,
  `CREATE TABLE IF NOT EXISTS ads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT,
    from_chat_id INTEGER NOT NULL,
    from_message_id INTEGER NOT NULL,
    buttons_json TEXT,
    channels_json TEXT NOT NULL,
    start_at INTEGER NOT NULL,
    pin_hours INTEGER NOT NULL DEFAULT 0,
    delete_hours INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ad_publications (
    ad_id INTEGER NOT NULL,
    channel_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    published_at INTEGER NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    unpinned INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0,
    views INTEGER,
    PRIMARY KEY (ad_id, channel_id))`,
  `CREATE TABLE IF NOT EXISTS blacklist (value TEXT PRIMARY KEY, kind TEXT NOT NULL, added_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS wordlists (kind TEXT NOT NULL, word TEXT NOT NULL, PRIMARY KEY (kind, word))`,
  `CREATE TABLE IF NOT EXISTS events (
    ts INTEGER NOT NULL, kind TEXT NOT NULL, region TEXT, source_id INTEGER, channel_id INTEGER, reason TEXT)`,
  `CREATE INDEX IF NOT EXISTS events_ts ON events(ts)`,
  `CREATE TABLE IF NOT EXISTS holidays (
    key TEXT NOT NULL, year INTEGER NOT NULL, date TEXT NOT NULL,
    confirmed INTEGER NOT NULL DEFAULT 0, reminded INTEGER NOT NULL DEFAULT 0, posted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (key, year))`,
  `CREATE TABLE IF NOT EXISTS search_posts (channel_id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL, posted_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ai_providers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,            -- workers_ai | claude | gemini | openai
    name TEXT NOT NULL,
    api_key TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL,
    base_url TEXT,
    priority INTEGER NOT NULL DEFAULT 100,
    active INTEGER NOT NULL DEFAULT 1,
    ok_count INTEGER NOT NULL DEFAULT 0,
    fail_count INTEGER NOT NULL DEFAULT 0,
    skip_until INTEGER NOT NULL DEFAULT 0,
    no_json_mode INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    last_error_at INTEGER,
    last_ok_at INTEGER,
    added_at INTEGER NOT NULL)`,
  // Admin panel holati (matn kiritish bosqichlari)
  `CREATE TABLE IF NOT EXISTS fsm (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  // Bildirishnomalar takrorlanmasligi uchun
  `CREATE TABLE IF NOT EXISTS notify_log (key TEXT PRIMARY KEY, ts INTEGER NOT NULL)`,
  // Ish izlovchilar boti
  `CREATE TABLE IF NOT EXISTS seekers (user_id INTEGER PRIMARY KEY, first_name TEXT, username TEXT, regions TEXT NOT NULL DEFAULT '',
    keywords TEXT NOT NULL DEFAULT '', min_salary INTEGER, mode TEXT NOT NULL DEFAULT 'instant', active INTEGER NOT NULL DEFAULT 1,
    blocked INTEGER NOT NULL DEFAULT 0, sub_ok_at INTEGER, sub_warned_at INTEGER, digest_day TEXT, last_query TEXT, resume TEXT,
    joined_at INTEGER NOT NULL, last_seen INTEGER)`,
  `CREATE TABLE IF NOT EXISTS seek_match (user_id INTEGER NOT NULL, post_id INTEGER NOT NULL, at INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
    sent_at INTEGER, msg_id INTEGER, via_link INTEGER NOT NULL DEFAULT 0, closed_done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, post_id))`,
  `CREATE INDEX IF NOT EXISTS seek_match_sent ON seek_match(sent, at)`,
  `CREATE INDEX IF NOT EXISTS seek_match_post ON seek_match(post_id)`,
  `CREATE TABLE IF NOT EXISTS seek_fsm (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS seek_queries (q TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, last_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS complaints (post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (post_id, user_id))`,
  // kunlik D1 o'qishlari (o'zimiz sanaymiz)
  `CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, reads INTEGER NOT NULL DEFAULT 0)`,
  // telefon -> post (dublikat tekshiruvi LIKE '%..%' o'rniga aniq qidiruv)
  `CREATE TABLE IF NOT EXISTS post_phones (phone TEXT NOT NULL, post_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (phone, post_id)) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS post_phones_time ON post_phones(created_at)`,
  // ish izlovchi murojaatlari (natijasi 3 kundan keyin so'raladi)
  `CREATE TABLE IF NOT EXISTS seek_apply (user_id INTEGER NOT NULL, post_id INTEGER NOT NULL, at INTEGER NOT NULL,
    asked INTEGER NOT NULL DEFAULT 0, outcome TEXT, outcome_at INTEGER, PRIMARY KEY (user_id, post_id))`,
  `CREATE INDEX IF NOT EXISTS seek_apply_ask ON seek_apply(asked, at)`,
  `CREATE INDEX IF NOT EXISTS seek_apply_post ON seek_apply(post_id)`,
  // ish beruvchilar, ularning e'lonlari va pullik xizmat buyurtmalari
  `CREATE TABLE IF NOT EXISTS employers (user_id INTEGER PRIMARY KEY, company TEXT, verified INTEGER NOT NULL DEFAULT 0, brand_until INTEGER,
    quota_jobs INTEGER NOT NULL DEFAULT 0, quota_pins INTEGER NOT NULL DEFAULT 0, reminded INTEGER, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS emp_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, region TEXT NOT NULL, text TEXT NOT NULL,
    post_id INTEGER, status TEXT NOT NULL, reason TEXT, notified INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS emp_jobs_user ON emp_jobs(user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS emp_jobs_st ON emp_jobs(status, notified)`,
  `CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, job_id INTEGER,
    price INTEGER NOT NULL, status TEXT NOT NULL, receipt TEXT, cursor INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0,
    unpin_at INTEGER, created_at INTEGER NOT NULL, paid_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS orders_st ON orders(status)`,
  // potensial mijozlar (manbalarda ko'p e'lon beradigan ish beruvchilar, telefon bo'yicha)
  `CREATE TABLE IF NOT EXISTS leads (phone TEXT PRIMARY KEY, name TEXT, tg TEXT, regions TEXT NOT NULL DEFAULT '', vac INTEGER NOT NULL DEFAULT 0,
    rep INTEGER NOT NULL DEFAULT 0, titles TEXT, sal INTEGER, last_at INTEGER, score INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'yangi',
    note TEXT, status_at INTEGER, updated_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS leads_score ON leads(status, score)`,
  // raqam obro'si: shikoyat va firibgarlik hodisalari, admin qarori (suspect | trusted | blocked)
  `CREATE TABLE IF NOT EXISTS phone_rep (phone TEXT PRIMARY KEY, scams INTEGER NOT NULL DEFAULT 0, complaints INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT '', flagged_at INTEGER, updated_at INTEGER)`,
  // kasb × viloyat maosh statistikasi (kuniga bir marta qayta hisoblanadi)
  `CREATE TABLE IF NOT EXISTS salary_stats (key TEXT NOT NULL, region TEXT NOT NULL, name TEXT, n INTEGER NOT NULL,
    p25 INTEGER, med INTEGER, p75 INTEGER, at INTEGER, PRIMARY KEY (key, region))`,
];

// Scheduler (Durable Object) ichida sozlamalar va so'z ro'yxatlari qisqa muddat xotirada saqlanadi.
const CACHE = { settings: null, at: 0, words: null, wordsAt: 0 };
export const dropProcessCache = () => { CACHE.settings = null; CACHE.words = null; };


export class DB {
  /** cacheMs > 0 — sozlamalar shu muddat jarayon xotirasida saqlanadi (faqat Scheduler uchun). */
  constructor(d1, { cacheMs = 0 } = {}) {
    this.d1 = d1;
    this.settings = null;
    this.cacheMs = cacheMs;
    this.reads = 0;
    this.writes = 0;
  }

  count(r) {
    this.reads += Number(r?.meta?.rows_read) || 0;
    this.writes += Number(r?.meta?.rows_written) || 0;
    return r;
  }

  async all(sql, ...params) {
    const r = this.count(await this.d1.prepare(sql).bind(...params).all());
    return r.results || [];
  }

  async one(sql, ...params) {
    const r = this.count(await this.d1.prepare(sql).bind(...params).all());
    return r.results?.[0] || null;
  }

  /** INSERT/UPDATE/DELETE. Qaytaradi: {lastId, changes}. */
  async run(sql, ...params) {
    this.dropCache(sql);
    const r = this.count(await this.d1.prepare(sql).bind(...params).run());
    return { lastId: r.meta?.last_row_id, changes: r.meta?.changes ?? 0 };
  }

  async batch(stmts) {
    if (!stmts.length) return;
    for (const [sql] of stmts) this.dropCache(sql);
    const res = await this.d1.batch(stmts.map(([sql, ...p]) => this.d1.prepare(sql).bind(...p)));
    for (const r of res || []) this.count(r);
  }

  /**
   * Shu ishga tushishdagi o'qish/yozishlarni kunlik hisobga qo'shadi; bugungi jami o'qishni qaytaradi (yozishlar — this.dayWrites).
   * min — shundan kam bo'lsa yozilmaydi (yozish limitini tejash; kichik webhook so'rovlari hisobga kirmaydi).
   */
  async flushUsage(min = 1) {
    const n = this.reads, w = this.writes + 1;
    if (!n || n < min) return null;
    this.reads = 0; this.writes = 0;
    const r = await this.d1.prepare("INSERT INTO usage(day, reads, writes) VALUES(?, ?, ?) ON CONFLICT(day) DO UPDATE SET reads=reads+excluded.reads, writes=writes+excluded.writes RETURNING reads, writes")
      .bind(utcDay(), n, w).all();
    this.dayWrites = Number(r.results?.[0]?.writes) || 0;
    return Number(r.results?.[0]?.reads) || null;
  }

  async migrate() {
    await this.d1.batch(SCHEMA.map((s) => this.d1.prepare(s)));
    for (const sql of ["ALTER TABLE posts ADD COLUMN raw_html TEXT", "ALTER TABLE sources ADD COLUMN auto INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE sources ADD COLUMN kq_miss INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE ai_providers ADD COLUMN max_batch INTEGER NOT NULL DEFAULT 0",
      "CREATE TABLE IF NOT EXISTS source_skip (username TEXT PRIMARY KEY, added_at INTEGER NOT NULL)",
      "ALTER TABLE posts ADD COLUMN stext TEXT",
      "ALTER TABLE seekers ADD COLUMN dislikes TEXT NOT NULL DEFAULT ''", "ALTER TABLE seekers ADD COLUMN ui_msg INTEGER",
      "ALTER TABLE seekers ADD COLUMN v2 INTEGER NOT NULL DEFAULT 0", "ALTER TABLE seekers ADD COLUMN src TEXT",
      "CREATE INDEX IF NOT EXISTS posts_region ON posts(region, created_at)",
      // faqat tekshiriladigan manbalar (xato/o'chirilganlar indeks boshida to'planib qolmasin)
      "CREATE INDEX IF NOT EXISTS sources_check_ok ON sources(next_check_at) WHERE active=1 AND error IS NULL",
      // yozish limitini tejash: kam foydali indekslar olib tashlanadi
      "DROP INDEX IF EXISTS sources_ok_at", "DROP INDEX IF EXISTS sources_check",
      "ALTER TABLE usage ADD COLUMN writes INTEGER NOT NULL DEFAULT 0",
      "CREATE INDEX IF NOT EXISTS events_kind ON events(kind, ts)",
      "CREATE INDEX IF NOT EXISTS pub_msg ON publications(channel_id, message_id)",
      // do'st taklifi: kim taklif qilgan, hisoblanganmi (obuna bo'lgach), taklif qilganlar soni
      "ALTER TABLE seekers ADD COLUMN ref_by INTEGER", "ALTER TABLE seekers ADD COLUMN ref_ok INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE seekers ADD COLUMN ref_n INTEGER NOT NULL DEFAULT 0",
      "CREATE INDEX IF NOT EXISTS seekers_ref ON seekers(ref_by)",
      // yaqin ish: tanlangan shahar/tuman va joylashuv
      "ALTER TABLE orders ADD COLUMN meta TEXT",
      // nomzodlar, rezyumelar bazasi, «xodim topdingizmi?»
      "ALTER TABLE seek_apply ADD COLUMN cv_sent INTEGER NOT NULL DEFAULT 0", "ALTER TABLE seek_apply ADD COLUMN emp_answer TEXT",
      "ALTER TABLE seekers ADD COLUMN cv_open INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE emp_jobs ADD COLUMN found_asked INTEGER NOT NULL DEFAULT 0", "ALTER TABLE emp_jobs ADD COLUMN found INTEGER",
      `CREATE TABLE IF NOT EXISTS cv_invites (id INTEGER PRIMARY KEY AUTOINCREMENT, emp_id INTEGER NOT NULL, seeker_id INTEGER NOT NULL, job_id INTEGER,
        status TEXT NOT NULL DEFAULT 'sent', at INTEGER NOT NULL, answered_at INTEGER)`,
      "CREATE INDEX IF NOT EXISTS cv_inv_emp ON cv_invites(emp_id, at)",
      "CREATE INDEX IF NOT EXISTS seekers_cv ON seekers(cv_open)",
      "ALTER TABLE ai_providers ADD COLUMN fail_streak INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE seekers ADD COLUMN near TEXT", "ALTER TABLE seekers ADD COLUMN lat REAL", "ALTER TABLE seekers ADD COLUMN lon REAL"]) {
      try { await this.d1.prepare(sql).run(); } catch { /* ustun allaqachon bor */ }
    }
    const cnt = await this.one("SELECT COUNT(*) AS c FROM wordlists");
    if (!cnt.c) {
      const stmts = [];
      for (const [kind, words] of Object.entries(DEFAULT_WORDS)) {
        for (const w of words) stmts.push(["INSERT OR IGNORE INTO wordlists(kind, word) VALUES(?, ?)", kind, w]);
      }
      await this.batch(stmts);
    }
  }

  // ---------------------------------------------------------------- sozlamalar
  async load() {
    if (this.settings) return;
    if (this.cacheMs && CACHE.settings && Date.now() - CACHE.at < this.cacheMs) {
      this.settings = CACHE.settings;
      return;
    }
    const rows = await this.all("SELECT key, value FROM settings");
    this.settings = {};
    for (const r of rows) {
      try { this.settings[r.key] = JSON.parse(r.value); } catch { /* buzilgan qiymat — standart ishlatiladi */ }
    }
    DB.last = this.settings;
    if (this.cacheMs) Object.assign(CACHE, { settings: this.settings, at: Date.now() });
  }

  get(key) {
    if (this.settings && key in this.settings) return this.settings[key];
    return DEFAULT_SETTINGS[key] ?? null;
  }

  async set(key, value) {
    if (this.settings) this.settings[key] = value;
    await this.run("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      key, JSON.stringify(value));
  }

  // ---------------------------------------------------------------- ro'yxatlar
  dropCache(sql) {
    if (/wordlists/i.test(sql)) { this._words = null; CACHE.words = null; }
    if (/\bsources\b/i.test(sql)) this._srcNames = null;
  }

  // bitta ishga tushish ichida qayta o'qilmaydi (D1 o'qishlarini tejash)
  async words(kind) {
    if (this.cacheMs) {
      if (!CACHE.words || Date.now() - CACHE.wordsAt > 10 * this.cacheMs) Object.assign(CACHE, { words: {}, wordsAt: Date.now() });
      this._words = CACHE.words;
    }
    this._words ||= {};
    this._words[kind] ||= (await this.all("SELECT word FROM wordlists WHERE kind=? ORDER BY word", kind)).map((r) => r.word);
    return this._words[kind];
  }

  async regionWords() {
    const out = {};
    for (const r of await this.all("SELECT region, word FROM region_words")) (out[r.region] ||= []).push(r.word);
    return out;
  }

  async blacklist() {
    return new Set((await this.all("SELECT value FROM blacklist")).map((r) => r.value));
  }

  async event(kind, region = null, sourceId = null, channelId = null, reason = null) {
    await this.run("INSERT INTO events(ts, kind, region, source_id, channel_id, reason) VALUES(?,?,?,?,?,?)",
      now(), kind, region, sourceId, channelId, reason);
  }

  async regionSetting(region) {
    const r = await this.one("SELECT active, to_general FROM region_settings WHERE region=?", region);
    return r ? { active: r.active, to_general: r.to_general } : { active: 1, to_general: 1 };
  }

  async setRegionSetting(region, field, value) {
    if (!["active", "to_general"].includes(field)) throw new Error("bad field");
    await this.run("INSERT OR IGNORE INTO region_settings(region) VALUES(?)", region);
    await this.run(`UPDATE region_settings SET ${field}=? WHERE region=?`, value, region);
  }

  async routesFor(region) {
    return (await this.all(
      "SELECT r.channel_id FROM routes r JOIN channels c ON c.chat_id=r.channel_id WHERE r.region=? AND c.active=1",
      region)).map((r) => r.channel_id);
  }

  async sourceUsernames() {
    this._srcNames ||= (await this.all("SELECT username FROM sources")).map((r) => r.username.toLowerCase());
    return new Set(this._srcNames);
  }
}
