const API = "https://discord.com/api/v10";

export async function discordApi(path, token, options = {}) {
  if (!token) throw new Error("DISCORD_BOT_TOKEN belum dikonfigurasi pada Cloudflare Worker.");
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const body = await response.text();
  if (!response.ok) {
    console.error("Discord API request failed", {
      method: options.method || "GET",
      path,
      status: response.status,
      response: body.slice(0, 1000)
    });
    throw new Error(`Discord API ${response.status}: ${body.slice(0, 400)}`);
  }
  return body ? JSON.parse(body) : null;
}

export async function registerCommands(env, commands) {
  if (!env.DISCORD_APPLICATION_ID || !env.DISCORD_BOT_TOKEN || !env.DISCORD_GUILD_ID) {
    throw new Error("DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN, dan DISCORD_GUILD_ID wajib diisi.");
  }
  // Remove only this application's known store commands from global scope. Preserve unrelated global commands.
  const globalCommands = await discordApi(`/applications/${env.DISCORD_APPLICATION_ID}/commands`, env.DISCORD_BOT_TOKEN);
  const managedNames = new Set(["sales","dashboard","tiket","historis","log","trx","topbuyer","stock"]);
  const retainedGlobal = (globalCommands || []).filter(command => !managedNames.has(command.name));
  if (retainedGlobal.length !== (globalCommands || []).length) {
    await discordApi(`/applications/${env.DISCORD_APPLICATION_ID}/commands`, env.DISCORD_BOT_TOKEN, { method: "PUT", body: JSON.stringify(retainedGlobal) });
  }
  // Replace the complete guild command set and verify the response.
  const registered = await discordApi(`/applications/${env.DISCORD_APPLICATION_ID}/guilds/${env.DISCORD_GUILD_ID}/commands`, env.DISCORD_BOT_TOKEN, { method: "PUT", body: JSON.stringify(commands) });
  const expected = new Set(commands.map(command => command.name));
  const actual = new Set((registered || []).map(command => command.name));
  if (expected.size !== actual.size || [...expected].some(name => !actual.has(name))) {
    throw new Error("Verifikasi command Discord gagal. Daftar command yang terdaftar tidak sama dengan konfigurasi.");
  }
  return registered;
}

export async function upsertDashboard(env, payload) {
  const channelId = await env.DB.prepare("SELECT value FROM settings WHERE key='dashboard_channel_id'").first();
  const messageId = await env.DB.prepare("SELECT value FROM settings WHERE key='dashboard_message_id'").first();
  if (!channelId?.value) throw new Error("Channel dashboard belum diatur di Admin Panel.");
  let result;
  if (messageId?.value) {
    try {
      result = await discordApi(`/channels/${channelId.value}/messages/${messageId.value}`, env.DISCORD_BOT_TOKEN, { method: "PATCH", body: JSON.stringify(payload) });
    } catch {
      result = await discordApi(`/channels/${channelId.value}/messages`, env.DISCORD_BOT_TOKEN, { method: "POST", body: JSON.stringify(payload) });
    }
  } else {
    result = await discordApi(`/channels/${channelId.value}/messages`, env.DISCORD_BOT_TOKEN, { method: "POST", body: JSON.stringify(payload) });
  }
  await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('dashboard_message_id',?)").bind(result.id).run();
  return result;
}
