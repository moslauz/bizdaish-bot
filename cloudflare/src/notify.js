// Adminga ogohlantirish (takrorlanmasligi uchun kalit + kutish vaqti, D1 da saqlanadi).
import { now } from "./db.js";

export function adminIds(env, db) {
  const ids = [];
  const main = Number(env.ADMIN_ID || db.get("admin_id"));
  if (main) ids.push(main);
  const backup = Number(env.BACKUP_ADMIN_ID || db.get("backup_admin_id"));
  if (backup && backup !== main && db.get("emergency_active")) ids.push(backup);
  return ids;
}

export function makeNotifier(env, db, bot) {
  const notify = async (text, key = null, cooldown = 6 * 3600) => {
    if (key) {
      const row = await db.one("SELECT ts FROM notify_log WHERE key=?", key);
      if (row && now() - row.ts < cooldown) return false;
      await db.run("INSERT INTO notify_log(key, ts) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET ts=excluded.ts", key, now());
    }
    for (const id of adminIds(env, db)) {
      try {
        await bot.send(id, text);
      } catch (e) {
        console.warn("adminga yuborilmadi", e.message);
      }
    }
    return true;
  };
  return notify;
}
