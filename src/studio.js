// Unified Discord message studio with native Components V2 payload support.
import app from "./index.js";
import { discordApi, listGuildTextChannels } from "./discord.js";
import { applyAccountRuntimeConfig } from "./account-v2.js";

const json = (data, status = 200) => Response.json(data, { status });
const COMPONENTS_V2 = 32768;
const MAX_COMPONENTS = 40;
const MAX_TEXT = 4000;
const assertHttpUrl = (value, label) => {
  if (typeof value !== "string" || !value.trim()) throw new Error(label + " wajib diisi dengan URL lengkap.");
  let parsed;
  try { parsed = new URL(value.trim()); } catch { throw new Error(label + " tidak valid. Masukkan URL lengkap, misalnya https://example.com. Teks kata kunci bukan URL."); }
  if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || /\s/.test(value)) throw new Error(label + " harus menggunakan http:// atau https://, memiliki nama domain yang valid, dan tidak boleh memuat kredensial.");
  return parsed.href;
};
const table = env => env.DB.prepare("CREATE TABLE IF NOT EXISTS studio_messages(id TEXT PRIMARY KEY,channel_id TEXT,content TEXT,label TEXT,url TEXT,message_id TEXT,next_at INTEGER,repeat_min INTEGER,error TEXT,updated_at INTEGER,created_at INTEGER DEFAULT 0,destination_type TEXT DEFAULT 'channel',recipient_id TEXT DEFAULT '',payload_json TEXT DEFAULT '')").run();
const call = (env, path, method, body) => discordApi(path, env.DISCORD_BOT_TOKEN, { method, ...(body && { body: JSON.stringify(body) }) });

export function normalizeComponentsV2(input) {
  let payload = input;
  if (payload && typeof payload === "object" && !Array.isArray(payload) && payload.message && typeof payload.message === "object" && !payload.components) payload = payload.message;
  if (payload && typeof payload === "object" && !Array.isArray(payload) && payload.payload && typeof payload.payload === "object" && !payload.components) payload = payload.payload;
  if (Array.isArray(payload)) payload = { flags: COMPONENTS_V2, components: payload };
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("JSON harus berupa object message Discord atau array components.");
  if (payload.content != null || payload.embeds != null) throw new Error("Components V2 tidak dapat digabung dengan content atau embeds legacy.");
  if (!Array.isArray(payload.components) || !payload.components.length) throw new Error("JSON harus memiliki array components yang tidak kosong.");
  const flags = Number(payload.flags ?? COMPONENTS_V2);
  if (!Number.isInteger(flags) || (flags & COMPONENTS_V2) !== COMPONENTS_V2) throw new Error("Message flag IS_COMPONENTS_V2 (32768) wajib aktif.");
  const result = { flags, components: payload.components, allowed_mentions: payload.allowed_mentions || { parse: [] } };
  const count = { value: 0 }, chars = { value: 0 };
  const walk = (nodes, parentType = null) => {
    if (!Array.isArray(nodes)) throw new Error("Daftar child components harus berupa array.");
    for (const node of nodes) {
      if (!node || typeof node !== "object" || Array.isArray(node) || !Number.isInteger(Number(node.type))) throw new Error("Setiap component harus berupa object dengan type angka.");
      const type = Number(node.type);
      count.value++;
      if (count.value > MAX_COMPONENTS) throw new Error("Components V2 maksimal 40 component.");
      if (type === 10) {
        if (typeof node.content !== "string" || !node.content.length) throw new Error("Text Display wajib memiliki content.");
        node.content = node.content.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n");
        chars.value += node.content.length;
      }
      const allowedParents = {
        1: [null, 17, 24], 2: [1, 9], 3: [1], 5: [1], 6: [1], 7: [1], 8: [1],
        9: [null, 17, 24], 10: [null, 17, 9, 24], 11: [9], 12: [null, 17, 24],
        13: [null, 17, 24], 14: [null, 17, 24], 17: [null], 24: [null, 17],
        25: [1, 9], 26: [25]
      };
      if (!allowedParents[type]) throw new Error("Component type " + type + " tidak didukung untuk pesan Components V2.");
      if (!allowedParents[type].includes(parentType)) throw new Error("Component type " + type + " tidak valid di dalam " + (parentType ?? "root") + ".");
      if (type === 1) {
        if (!Array.isArray(node.components) || node.components.length < 1 || node.components.length > 5) throw new Error("Action Row harus memiliki 1 sampai 5 komponen.");
        const childTypes = node.components.map(child => Number(child?.type));
        const selectTypes = [3, 5, 6, 7, 8];
        if (childTypes.some(child => ![2, 25, ...selectTypes].includes(child))) throw new Error("Action Row hanya boleh berisi Button, Overflow Menu, atau satu Select Menu.");
        if (childTypes.some(child => selectTypes.includes(child)) && childTypes.length !== 1) throw new Error("Select Menu harus menjadi satu-satunya komponen dalam Action Row.");
        walk(node.components, type);
        continue;
      }
      if (type === 9) {
        if (!Array.isArray(node.components) || node.components.length < 1 || node.components.length > 3 || node.components.some(child => Number(child?.type) !== 10)) throw new Error("Section harus memiliki 1 sampai 3 Text Display.");
        if (!node.accessory || ![2, 11, 25].includes(Number(node.accessory.type))) throw new Error("Section wajib memiliki accessory Button, Thumbnail, atau Overflow Menu.");
        walk(node.components, type);
        walk([node.accessory], type);
        continue;
      }
      if (type === 17) {
        const allowed = [1, 9, 10, 12, 13, 14, 24];
        if (!Array.isArray(node.components) || node.components.length < 1 || node.components.length > 10 || node.components.some(child => !allowed.includes(Number(child?.type)))) throw new Error("Container harus memiliki 1 sampai 10 child components yang didukung.");
        walk(node.components, type);
        continue;
      }
      if (type === 24) {
        if (!Array.isArray(node.items) || node.items.length < 1 || node.items.length > 10) throw new Error("Collapsible harus memiliki 1 sampai 10 items.");
        for (const item of node.items) {
          if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Setiap Collapsible item harus berupa object.");
          if (typeof item.label !== "string" || item.label.length < 1 || item.label.length > 100) throw new Error("Label Collapsible item harus 1 sampai 100 karakter.");
          if (item.description != null && (typeof item.description !== "string" || item.description.length < 1 || item.description.length > 100)) throw new Error("Deskripsi Collapsible item harus 1 sampai 100 karakter.");
          if (item.expanded != null && typeof item.expanded !== "boolean") throw new Error("expanded pada Collapsible item harus boolean.");
          const allowed = [1, 9, 10, 12, 13, 14];
          if (!Array.isArray(item.components) || item.components.length < 1 || item.components.some(child => !allowed.includes(Number(child?.type)))) throw new Error("Collapsible item harus memiliki child components yang valid.");
          walk(item.components, type);
        }
        continue;
      }
      if (type === 25) {
        if (!Array.isArray(node.groups) || node.groups.length < 1 || node.groups.length > 8) throw new Error("Overflow Menu harus memiliki 1 sampai 8 groups.");
        let menuItems = 0;
        for (const group of node.groups) {
          if (!group || typeof group !== "object" || Array.isArray(group)) throw new Error("Setiap Overflow Menu group harus berupa object.");
          if (group.label != null && (typeof group.label !== "string" || group.label.length < 1 || group.label.length > 80)) throw new Error("Label Overflow Menu group harus 1 sampai 80 karakter.");
          if (!Array.isArray(group.components) || group.components.length < 1 || group.components.length > 8) throw new Error("Overflow Menu group harus memiliki 1 sampai 8 Menu Action Items.");
          menuItems += group.components.length;
          if (group.components.some(item => Number(item?.type) !== 26)) throw new Error("Overflow Menu group hanya boleh berisi Menu Action Item (type 26).");
          walk(group.components, type);
        }
        if (menuItems > 8) throw new Error("Overflow Menu maksimal 8 Menu Action Items.");
        continue;
      }
      if (type === 2) {
        const style = Number(node.style);
        if (![1, 2, 3, 4, 5, 6].includes(style)) throw new Error("Button style harus 1 sampai 6.");
        if (node.label != null && (typeof node.label !== "string" || node.label.length > 80)) throw new Error("Label Button maksimal 80 karakter.");
        if (style === 5) {
          if (node.custom_id != null || node.sku_id != null) throw new Error("Link Button hanya boleh memakai URL, hapus custom_id atau sku_id.");
          assertHttpUrl(node.url, "Link Button URL");
        }
        if (style === 6 && (!node.sku_id || node.custom_id != null || node.url != null)) throw new Error("Premium Button wajib memiliki sku_id dan tidak boleh memiliki custom_id atau URL.");
        if (style >= 1 && style <= 4) {
          if (typeof node.custom_id !== "string" || !node.custom_id.trim() || node.custom_id.length > 100 || node.url != null || node.sku_id != null) throw new Error("Button aksi wajib memiliki custom_id 1-100 karakter dan tidak boleh memiliki URL atau sku_id.");
        }
      }
      if (type === 26) {
        const style = Number(node.style ?? 1);
        if (typeof node.label !== "string" || node.label.length < 1 || node.label.length > 80) throw new Error("Label Menu Action Item harus 1 sampai 80 karakter.");
        if (![1, 2, 3].includes(style)) throw new Error("Menu Action Item style harus 1 sampai 3.");
        if (style === 3) {
          if (node.custom_id != null) throw new Error("Link Menu Action Item tidak boleh memiliki custom_id.");
          assertHttpUrl(node.url, "Menu Action Item URL");
        } else if (typeof node.custom_id !== "string" || !node.custom_id.trim() || node.custom_id.length > 100 || node.url != null) throw new Error("Menu Action Item aksi wajib memiliki custom_id 1-100 karakter dan tidak boleh memiliki URL.");
      }
      if (type === 11) {
        if (node.size != null && ![0, 1, 2, 3, 4].includes(Number(node.size))) throw new Error("Thumbnail size harus 0 sampai 4.");
        assertHttpUrl(node.media?.url, "Thumbnail URL");
      }
      if (type === 12) {
        if (!Array.isArray(node.items) || node.items.length < 1 || node.items.length > 10) throw new Error("Media Gallery harus memiliki 1 sampai 10 items.");
        for (const item of node.items) {
          if (!item || typeof item !== "object" || !item.media || typeof item.media.url !== "string" || !item.media.url.trim()) throw new Error("Setiap gambar Media Gallery wajib memiliki URL atau hasil upload.");
          assertHttpUrl(item.media.url, "Media Gallery URL");
          if (item.description != null && (typeof item.description !== "string" || item.description.length > 1024)) throw new Error("Alt text Media Gallery maksimal 1.024 karakter.");
          if (item.spoiler != null && typeof item.spoiler !== "boolean") throw new Error("Spoiler Media Gallery harus boolean.");
        }
      }
      if (type === 13) assertHttpUrl(node.file?.url, "File URL");
    }
    if (chars.value > MAX_TEXT) throw new Error("Total teks Text Display maksimal 4.000 karakter.");
  };
  walk(result.components);
  if (chars.value > MAX_TEXT) throw new Error("Total teks Text Display maksimal 4.000 karakter.");
  return result;
}

export function resolveDiscordGuildId(env) {
  const guildId = String(env?.DISCORD_GUILD_ID ?? "").trim();
  if (!/^[0-9]{15,22}$/.test(guildId)) throw new Error("DISCORD_GUILD_ID belum dikonfigurasi dengan Discord Server ID yang valid.");
  return guildId;
}

const legacyPayload = m => {
  if (m.payload_json) return { ...JSON.parse(m.payload_json), allowed_mentions: { parse: [] } };
  return { content: m.content, allowed_mentions: { parse: [] }, components: m.label && m.url ? [{ type: 1, components: [{ type: 2, style: 5, label: m.label, url: m.url }] }] : [] };
};
const save = async (env, m) => {
  const now = Date.now();
  const createdAt = Number(m.created_at) || now;
  await env.DB.prepare("INSERT OR REPLACE INTO studio_messages(id,channel_id,content,label,url,message_id,next_at,repeat_min,error,updated_at,created_at,destination_type,recipient_id,payload_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(m.id,m.channel_id,m.content,m.label,m.url,m.message_id,m.next_at,m.repeat_min,m.error,now,createdAt,m.destination_type||"channel",m.recipient_id||"",m.payload_json||"").run();
  await env.DB.prepare("DELETE FROM studio_messages WHERE id NOT IN (SELECT id FROM studio_messages ORDER BY updated_at DESC, id DESC LIMIT 10)").run();
};

async function ensureSchema(env) {
  await table(env);
  const { results = [] } = await env.DB.prepare("PRAGMA table_info(studio_messages)").all();
  const columns = new Set(results.map(row => row.name));
  for (const [name, definition] of [["destination_type","TEXT DEFAULT 'channel'"],["recipient_id","TEXT DEFAULT ''"],["payload_json","TEXT DEFAULT ''"],["created_at","INTEGER DEFAULT 0"]]) {
    if (!columns.has(name)) await env.DB.prepare("ALTER TABLE studio_messages ADD COLUMN "+name+" "+definition).run();
  }
  await env.DB.prepare("UPDATE studio_messages SET created_at=updated_at WHERE created_at IS NULL OR created_at=0").run();
}

async function channels(env) {
  return listGuildTextChannels(env);
}

export async function sendDiscordMessage(env, m, body) {
  let channelId = m.channel_id;
  if (m.destination_type === "user" && !m.message_id) {
    const dm = await call(env, "/users/@me/channels", "POST", { recipient_id: m.recipient_id });
    channelId = dm.id;
  }
  if (!/^\d{15,22}$/.test(String(channelId || ""))) throw new Error("Channel tujuan tidak valid.");
  if (m.message_id) {
    const updated = await call(env, `/channels/${channelId}/messages/${m.message_id}`, "PATCH", body);
    if (!updated?.id || String(updated.id) !== String(m.message_id)) throw new Error("Discord tidak mengonfirmasi pembaruan pesan yang sama.");
    return { ...updated, channel_id: channelId };
  }
  const sent = await call(env, `/channels/${channelId}/messages`, "POST", body);
  if (!sent?.id) throw new Error("Discord tidak mengembalikan Message ID. Pesan belum dapat dikonfirmasi terkirim.");
  return { ...sent, channel_id: channelId };
}

async function api(request, env, ctx, url) {
  const check = await app.fetch(new Request(new URL("/api/services", url), { headers: request.headers }), env, ctx);
  if (!check.ok) return json({ error: "Akses ditolak. Login sebagai owner atau admin." }, check.status);
  await ensureSchema(env);
  if (request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT * FROM studio_messages ORDER BY updated_at DESC, id DESC LIMIT 10").all();
    return json({ messages: results, channels: await channels(env) });
  }
  if (request.method !== "POST" || request.headers.get("origin") !== url.origin) return json({ error: "Permintaan tidak valid." }, 403);
  const b = await request.json();
  if (b.action === "upload") {
    const mime = String(b.mime || "");
    const data = String(b.data_base64 || "");
    if (!["image/png","image/jpeg","image/webp","image/gif"].includes(mime)) return json({ error: "Format gambar harus PNG, JPG, WEBP, atau GIF." }, 400);
    if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length > 5600000) return json({ error: "Gambar wajib diisi dan maksimal 4 MB." }, 400);
    const id = crypto.randomUUID();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS studio_media(id TEXT PRIMARY KEY,mime TEXT NOT NULL,data_base64 TEXT NOT NULL,file_name TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL)").run();
    await env.DB.prepare("INSERT INTO studio_media(id,mime,data_base64,file_name,created_at) VALUES(?,?,?,?,?)").bind(id,mime,data,String(b.file_name || "image").slice(0,100),Date.now()).run();
    return json({ ok: true, id, url: url.origin + "/media/studio/" + id });
  }
  if (b.action === "delete") {
    const id = String(b.id || "").trim();
    if (!id) return json({ error: "ID histori tidak valid." }, 400);
    const deleted = await env.DB.prepare("DELETE FROM studio_messages WHERE id=?").bind(id).run();
    if (!deleted.meta?.changes) return json({ error: "Histori sudah tidak ditemukan. Muat ulang daftar pesan." }, 404);
    return json({ ok: true, deleted: id });
  }
  const requestedId = String(b.id || "").trim();
  const old = requestedId ? await env.DB.prepare("SELECT * FROM studio_messages WHERE id=?").bind(requestedId).first() : null;
  if (requestedId && !old) return json({ error: "Riwayat pesan tidak ditemukan. Muat ulang riwayat sebelum mengirim." }, 404);
  // An edit always targets the original destination; the browser cannot redirect an existing message.
  const destinationType = String(old?.destination_type || b.destination_type || "channel");
  if (!["channel","user"].includes(destinationType)) return json({ error: "Pilih tujuan Saluran atau User." }, 400);
  let payload;
  try { payload = normalizeComponentsV2(b.payload ?? (b.payload_json ? JSON.parse(b.payload_json) : null)); }
  catch (error) { return json({ error: error.message }, 400); }
  const recipientId = destinationType === "user" ? String(old?.recipient_id || b.recipient_id || "") : "";
  const channelId = destinationType === "channel" ? String(old?.channel_id || b.channel_id || "") : "";
  if (destinationType === "user" && !/^\d{15,22}$/.test(recipientId)) return json({ error: "Cari dan pilih penerima Discord terlebih dahulu." }, 400);
  if (destinationType === "channel" && !/^\d{15,22}$/.test(channelId)) return json({ error: "Pilih channel tujuan terlebih dahulu." }, 400);
  const at = Number(b.next_at) || null;
  const m = {
    id: old?.id || crypto.randomUUID(), channel_id: old?.message_id ? old.channel_id : channelId,
    content: "", label: "", url: "", message_id: old?.message_id || null,
    created_at: old?.created_at || Date.now(),
    next_at: at, repeat_min: Number(b.repeat_min) || 0, error: null,
    destination_type: destinationType, recipient_id: recipientId, payload_json: JSON.stringify(payload)
  };
  if (m.next_at && destinationType === "user") return json({ error: "Pesan terjadwal untuk DM belum didukung. Kirim DM langsung." }, 400);
  if (m.message_id && destinationType !== (old?.destination_type || "channel")) return json({ error: "Tujuan pesan yang sudah terkirim tidak dapat diganti. Buat pesan baru." }, 400);
  if (m.message_id) {
    m.next_at = old.next_at; m.repeat_min = old.repeat_min;
    const updated = await sendDiscordMessage(env, m, payload);
    m.message_id = updated.id;
  } else if (!m.next_at) {
    m.repeat_min = 0;
    const sent = await sendDiscordMessage(env, m, payload);
    m.message_id = sent.id;
    if (destinationType === "user") m.channel_id = sent.channel_id;
  }
  await save(env, m);
  return json({ ok: true, action: old?.message_id ? "updated" : old ? "sent" : "created", id: m.id, message_id: m.message_id, channel_id: m.channel_id, destination_type: destinationType });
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
    const mediaMatch = url.pathname.match(/^\/media\/studio\/([a-f0-9-]{36})$/i);
    if (mediaMatch && request.method === "GET") {
      try {
        const row = await env.DB.prepare("SELECT mime,data_base64 FROM studio_media WHERE id=?").bind(mediaMatch[1]).first();
        if (!row) return new Response("Not found", { status: 404 });
        const bytes = Uint8Array.from(atob(row.data_base64), c => c.charCodeAt(0));
        return new Response(bytes, { headers: { "content-type": row.mime, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
      } catch (error) { return new Response("Not found", { status: 404 }); }
    }
    if (url.pathname !== "/api/studio") return app.fetch(request, env, ctx);
    try { env = await applyAccountRuntimeConfig(env); return await api(request, env, ctx, url); }
    catch (e) { console.error(e); return json({ error: e.message }, 502); }
  },
  async scheduled(event, env, ctx) {
    await app.scheduled(event, env, ctx);
    if (event.cron === "*/5 * * * *") ctx.waitUntil(runDue(env));
  }
};
