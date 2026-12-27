// Unified Discord message studio with native Components V2 payload support.
import app from "./index.js";
import { discordApi } from "./discord.js";

const json = (data, status = 200) => Response.json(data, { status });
const COMPONENTS_V2 = 32768;
const MAX_COMPONENTS = 40;
const MAX_TEXT = 4000;
const table = env => env.DB.prepare("CREATE TABLE IF NOT EXISTS studio_messages(id TEXT PRIMARY KEY,channel_id TEXT,content TEXT,label TEXT,url TEXT,message_id TEXT,next_at INTEGER,repeat_min INTEGER,error TEXT,updated_at INTEGER,destination_type TEXT DEFAULT 'channel',recipient_id TEXT DEFAULT '',payload_json TEXT DEFAULT '')").run();
const call = (env, path, method, body) => discordApi(path, env.DISCORD_BOT_TOKEN, { method, ...(body && { body: JSON.stringify(body) }) });

export function normalizeComponentsV2(input) {
  let payload = input;
  if (Array.isArray(payload)) payload = { flags: COMPONENTS_V2, components: payload };
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("JSON harus berupa object message Discord atau array components.");
  if (payload.content != null || payload.embeds != null) throw new Error("Components V2 tidak dapat digabung dengan content atau embeds legacy.");
  if (!Array.isArray(payload.components) || !payload.components.length) throw new Error("JSON harus memiliki array components yang tidak kosong.");
  const flags = Number(payload.flags ?? COMPONENTS_V2);
  if ((flags & COMPONENTS_V2) !== COMPONENTS_V2) throw new Error("Message flag IS_COMPONENTS_V2 (32768) wajib aktif.");
  const result = { flags, components: payload.components, allowed_mentions: payload.allowed_mentions || { parse: [] } };
  const count = { value: 0 }, chars = { value: 0 };
  const walk = nodes => {
    for (const node of nodes) {
      if (!node || typeof node !== "object" || !Number.isInteger(Number(node.type))) throw new Error("Setiap component harus berupa object dengan type angka.");
      count.value++;
      if (count.value > MAX_COMPONENTS) throw new Error("Components V2 maksimal 40 component.");
      if (node.type === 10) chars.value += String(node.content || "").length;
      if (node.type === 17 || node.type === 9 || node.type === 1 || node.type === 14 || node.type === 12 || node.type === 13 || node.type === 18 || node.type === 19 || node.type === 20 || node.type === 21 || node.type === 22 || node.type === 23 || node.type === 24 || node.type === 25) {
        if (Array.isArray(node.components)) walk(node.components);
        if (Array.isArray(node.items)) walk(node.items);
        if (Array.isArray(node.accessory) && node.accessory.length) walk(node.accessory);
        else if (node.accessory && typeof node.accessory === "object") walk([node.accessory]);
      }
    }
  };
  walk(result.components);
  if (chars.value > MAX_TEXT) throw new Error("Total teks Text Display maksimal 4.000 karakter.");
  return result;
}

const legacyPayload = m => {
  if (m.payload_json) return { ...JSON.parse(m.payload_json), allowed_mentions: { parse: [] } };
  return { content: m.content, allowed_mentions: { parse: [] }, components: m.label && m.url ? [{ type: 1, components: [{ type: 2, style: 5, label: m.label, url: m.url }] }] : [] };
};
const save = (env, m) => env.DB.prepare("INSERT OR REPLACE INTO studio_messages(id,channel_id,content,label,url,message_id,next_at,repeat_min,error,updated_at,destination_type,recipient_id,payload_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
  .bind(m.id,m.channel_id,m.content,m.label,m.url,m.message_id,m.next_at,m.repeat_min,m.error,Date.now(),m.destination_type||"channel",m.recipient_id||"",m.payload_json||"").run();

async function ensureSchema(env) {
  await table(env);
  const { results = [] } = await env.DB.prepare("PRAGMA table_info(studio_messages)").all();
  const columns = new Set(results.map(row => row.name));
  for (const [name, definition] of [["destination_type","TEXT DEFAULT 'channel'"],["recipient_id","TEXT DEFAULT ''"],["payload_json","TEXT DEFAULT ''"]]) {
    if (!columns.has(name)) await env.DB.prepare("ALTER TABLE studio_messages ADD COLUMN "+name+" "+definition).run();
  }
}

async function channels(env) {
  if (!/^\\d{15,22}$/.test(String(env.DISCORD_GUILD_ID || ""))) throw new Error("DISCORD_GUILD_ID belum dikonfigurasi.");
  const guild = await call(env, `/guilds/${env.DISCORD_GUILD_ID}`, "GET");
  const list = await call(env, `/guilds/${env.DISCORD_GUILD_ID}/channels`, "GET");
  return (list || []).filter(channel => channel.type === 0 || channel.type === 5)
    .map(channel => ({ id: channel.id, name: `${guild.name} · #${channel.name}` }));
}

async function sendDiscordMessage(env, m, body) {
  let channelId = m.channel_id;
  if (m.destination_type === "user" && !m.message_id) {
    const dm = await call(env, "/users/@me/channels", "POST", { recipient_id: m.recipient_id });
    channelId = dm.id;
  }
  if (!/^\d{15,22}$/.test(String(channelId || ""))) throw new Error("Channel tujuan tidak valid.");
  if (m.message_id && m.destination_type !== "user") {
    return call(env, `/channels/${channelId}/messages/${m.message_id}`, "PATCH", body);
  }
  const sent = await call(env, `/channels/${channelId}/messages`, "POST", body);
  return { ...sent, channel_id: channelId };
}

async function api(request, env, ctx, url) {
  const check = await app.fetch(new Request(new URL("/api/services", url), { headers: request.headers }), env, ctx);
  if (!check.ok) return json({ error: "Akses ditolak. Login sebagai owner atau admin." }, check.status);
  await ensureSchema(env);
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
  const destinationType = String(b.destination_type || old?.destination_type || "channel");
  if (!["channel","user"].includes(destinationType)) return json({ error: "Pilih tujuan Saluran atau User." }, 400);
  let payload;
  try { payload = normalizeComponentsV2(b.payload ?? (b.payload_json ? JSON.parse(b.payload_json) : null)); }
  catch (error) { return json({ error: error.message }, 400); }
  const recipientId = destinationType === "user" ? String(b.recipient_id || old?.recipient_id || "") : "";
  const channelId = destinationType === "channel" ? String(b.channel_id || old?.channel_id || "") : "";
  if (destinationType === "user" && !/^\d{15,22}$/.test(recipientId)) return json({ error: "Cari dan pilih penerima Discord terlebih dahulu." }, 400);
  if (destinationType === "channel" && !/^\d{15,22}$/.test(channelId)) return json({ error: "Pilih channel tujuan terlebih dahulu." }, 400);
  const at = Number(b.next_at) || null;
  const m = {
    id: old?.id || crypto.randomUUID(), channel_id: old?.message_id ? old.channel_id : channelId,
    content: "", label: "", url: "", message_id: old?.message_id || null,
    next_at: at, repeat_min: Number(b.repeat_min) || 0, error: null,
    destination_type: destinationType, recipient_id: recipientId, payload_json: JSON.stringify(payload)
  };
  if (m.next_at && destinationType === "user") return json({ error: "Pesan terjadwal untuk DM belum didukung. Kirim DM langsung." }, 400);
  if (m.message_id && destinationType !== (old?.destination_type || "channel")) return json({ error: "Tujuan pesan yang sudah terkirim tidak dapat diganti. Buat pesan baru." }, 400);
  if (m.message_id) {
    m.next_at = old.next_at; m.repeat_min = old.repeat_min;
    await sendDiscordMessage(env, m, payload);
  } else if (!m.next_at) {
    m.repeat_min = 0;
    const sent = await sendDiscordMessage(env, m, payload);
    m.message_id = sent.id;
    if (destinationType === "user") m.channel_id = sent.channel_id;
  }
  await save(env, m);
  return json({ ok: true, id: m.id, message_id: m.message_id, destination_type: destinationType });
}

export async function runDue(env, now = Date.now()) {
  await ensureSchema(env);
  const { results } = await env.DB.prepare("SELECT * FROM studio_messages WHERE next_at<=? AND destination_type='channel' LIMIT 10").bind(now).all();
  for (const m of results) {
    const step = m.repeat_min * 60000;
    const next = step ? m.next_at + step * (Math.floor((now - m.next_at) / step) + 1) : null;
    const claim = await env.DB.prepare("UPDATE studio_messages SET next_at=? WHERE id=? AND next_at=?").bind(next, m.id, m.next_at).run();
    if (!claim.meta.changes) continue;
    try {
      const sent = await sendDiscordMessage(env, m, legacyPayload(m));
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
