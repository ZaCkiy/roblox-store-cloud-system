// Pembuat pesan Discord: membungkus Worker utama tanpa mengubah index.js.
import app from "./index.js";
import { discordApi } from "./discord.js";

const json = (data, status = 200) => Response.json(data, { status });
const table = env => env.DB.prepare("CREATE TABLE IF NOT EXISTS studio_messages(id TEXT PRIMARY KEY,channel_id TEXT,content TEXT,label TEXT,url TEXT,message_id TEXT,next_at INTEGER,repeat_min INTEGER,error TEXT,updated_at INTEGER)").run();
const call = (env, path, method, body) => discordApi(path, env.DISCORD_BOT_TOKEN, { method, ...(body && { body: JSON.stringify(body) }) });
const payload = m => ({ content: m.content, allowed_mentions: { parse: [] }, components: m.label && m.url ? [{ type: 1, components: [{ type: 2, style: 5, label: m.label, url: m.url }] }] : [] });
const save = (env, m) => env.DB.prepare("INSERT OR REPLACE INTO studio_messages VALUES(?,?,?,?,?,?,?,?,?,?)").bind(m.id, m.channel_id, m.content, m.label, m.url, m.message_id, m.next_at, m.repeat_min, m.error, Date.now()).run();

async function channels(env) {
  const out = [];
  for (const g of await call(env, "/users/@me/guilds", "GET"))
    for (const c of await call(env, `/guilds/${g.id}/channels`, "GET"))
      if (c.type === 0 || c.type === 5) out.push({ id: c.id, name: `${g.name} · #${c.name}` });
  return out;
}

async function api(request, env, ctx, url) {
  // Hanya owner/admin: /api/services menolak role lain.
  const check = await app.fetch(new Request(new URL("/api/services", url), { headers: request.headers }), env, ctx);
  if (!check.ok) return json({ error: "Akses ditolak. Login sebagai owner atau admin." }, check.status);
  await table(env);
  if (request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT * FROM studio_messages ORDER BY updated_at DESC LIMIT 50").all();
    return json({ messages: results, channels: await channels(env) });
  }
  if (request.method !== "POST" || request.headers.get("origin") !== url.origin) return json({ error: "Permintaan tidak valid." }, 403);
  const b = await request.json();
  if (b.action === "delete") {
    await env.DB.prepare("DELETE FROM studio_messages WHERE id=?").bind(String(b.id)).run();
    return json({ ok: true });
  }
  const old = b.id ? await env.DB.prepare("SELECT * FROM studio_messages WHERE id=?").bind(String(b.id)).first() : null;
  const m = {
    id: old?.id || crypto.randomUUID(), channel_id: old?.message_id ? old.channel_id : String(b.channel_id || ""),
    content: String(b.content || "").trim(), label: String(b.label || "").slice(0, 80), url: String(b.url || ""),
    message_id: old?.message_id || null, next_at: Number(b.next_at) || null, repeat_min: Number(b.repeat_min) || 0, error: null
  };
  if (!/^\d{15,22}$/.test(m.channel_id) || !m.content || m.content.length > 2000) return json({ error: "Pilih channel dan isi pesan 1–2000 karakter." }, 400);
  if (m.url && !/^https:\/\//.test(m.url)) return json({ error: "Link tombol harus diawali https://" }, 400);
  if (m.message_id) {
    m.next_at = old.next_at; m.repeat_min = old.repeat_min;
    await call(env, `/channels/${m.channel_id}/messages/${m.message_id}`, "PATCH", payload(m));
  } else if (!m.next_at) {
    m.repeat_min = 0;
    m.message_id = (await call(env, `/channels/${m.channel_id}/messages`, "POST", payload(m))).id;
  }
  await save(env, m);
  return json({ ok: true, id: m.id });
}

export async function runDue(env, now = Date.now()) {
  await table(env);
  const { results } = await env.DB.prepare("SELECT * FROM studio_messages WHERE next_at<=? LIMIT 10").bind(now).all();
  for (const m of results) {
    const step = m.repeat_min * 60000;
    const next = step ? m.next_at + step * (Math.floor((now - m.next_at) / step) + 1) : null;
    // Klaim dulu agar cron yang tumpang tindih tidak mengirim dua kali.
    const claim = await env.DB.prepare("UPDATE studio_messages SET next_at=? WHERE id=? AND next_at=?").bind(next, m.id, m.next_at).run();
    if (!claim.meta.changes) continue;
    try {
      const sent = await call(env, `/channels/${m.channel_id}/messages`, "POST", payload(m));
      await save(env, { ...m, next_at: next, message_id: sent.id, error: null });
    } catch (e) {
      await save(env, { ...m, next_at: next, error: String(e.message).slice(0, 200) });
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/studio") return app.fetch(request, env, ctx);
    try { return await api(request, env, ctx, url); }
    catch (e) { console.error(e); return json({ error: e.message }, 502); }
  },
  async scheduled(event, env, ctx) {
    await app.scheduled(event, env, ctx);
    if (event.cron === "*/5 * * * *") ctx.waitUntil(runDue(env));
  }
};
