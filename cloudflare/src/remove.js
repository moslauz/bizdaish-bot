// Postni kanallardan olib tashlash (admin buyrug'i yoki shikoyat bo'yicha).
/** Xarom yoki noto'g'ri chiqqan postni kanallardan o'chiradi va rad etilgan deb belgilaydi. */
export async function removePosts(app, ids, reason = "admin: xarom") {
  const out = [];
  for (const id of ids.slice(0, 20)) {
    const pubs = await app.db.all("SELECT * FROM publications WHERE post_id=?", Number(id));
    let ok = 0;
    for (const p of pubs) {
      try { await app.bot.call("deleteMessage", { chat_id: p.channel_id, message_id: p.message_id }); ok++; } catch (e) { out.push([id, p.channel_id, e.message]); }
    }
    await app.db.run("DELETE FROM publications WHERE post_id=?", Number(id));
    await app.db.run("DELETE FROM queue WHERE post_id=?", Number(id)).catch(() => {});
    await app.db.run("UPDATE posts SET status='rejected', reject_reason=? WHERE id=?", reason, Number(id));
    out.push([id, ok]);
  }
  return out;
}
