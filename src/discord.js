import { applyButtonConfig } from "./ui-config.js";

const API = "https://discord.com/api/v10";

export async function discordApi(path, token, options = {}) {
  if (options.body && typeof options.body === "string" && options.headers?.["Content-Type"] !== "multipart/form-data") {
    try { const parsed=JSON.parse(options.body); options={...options,body:JSON.stringify(await applyButtonConfig({DISCORD_BOT_TOKEN:token,DISCORD_GUILD_ID:options.guildId},parsed))}; } catch (error) { if (error instanceof SyntaxError) throw error; throw error; }
  }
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
    const error = new Error(`Discord API ${response.status}: ${body.slice(0, 400)}`);
    error.status = response.status;
    try { error.retryAfter = Number(JSON.parse(body).retry_after || 0); } catch {}
    throw error;
  }
  return body ? JSON.parse(body) : null;
}

export async function registerCommands(env, commands) {
  if (!env.DISCORD_APPLICATION_ID || !env.DISCORD_BOT_TOKEN || !env.DISCORD_GUILD_ID) {
    throw new Error("DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN, dan DISCORD_GUILD_ID wajib diisi.");
  }
  // Remove only this application's known store commands from global scope. Preserve unrelated global commands.
  const globalCommands = await discordApi(`/applications/${env.DISCORD_APPLICATION_ID}/commands`, env.DISCORD_BOT_TOKEN);
  const managedNames = new Set(["sales","dashboard","tiket","historis","log","trx","topbuyer","stock","dell"]);
  const retainedGlobal = (globalCommands || []).filter(command => !managedNames.has(command.name));
  if (retainedGlobal.length !== (globalCommands || []).length) {
    await discordApi(`/applications/${env.DISCORD_APPLICATION_ID}/commands`, env.DISCORD_BOT_TOKEN, { method: "PUT", body: JSON.stringify(retainedGlobal) });
  }
  // Avoid repeated bulk overwrites. Discord rate-limits command registration,
  // so compare the current guild set and only PUT when the definitions changed.
  const guildPath = `/applications/${env.DISCORD_APPLICATION_ID}/guilds/${env.DISCORD_GUILD_ID}/commands`;
  const currentGuild = await discordApi(guildPath, env.DISCORD_BOT_TOKEN);
  const signature = command => JSON.stringify({
    type: command.type ?? 1,
    name: command.name,
    description: command.description || "",
    options: command.options || [],
    default_member_permissions: command.default_member_permissions ?? null,
    dm_permission: command.dm_permission ?? null,
    contexts: command.contexts ?? null,
    integration_types: command.integration_types ?? null
  });
  const currentSignatures = (currentGuild || []).map(signature).sort();
  const expectedSignatures = (commands || []).map(signature).sort();
  const unchanged = currentSignatures.length === expectedSignatures.length &&
    currentSignatures.every((value,index) => value === expectedSignatures[index]);
  const registered = unchanged ? currentGuild : await discordApi(guildPath, env.DISCORD_BOT_TOKEN, { method: "PUT", body: JSON.stringify(commands) });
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


export async function upsertStorefrontMenu(env) {
  const read = async key => (await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value || "";
  const channelId = await read("ticket_channel_id");
  if (!/^[0-9]{15,22}$/.test(channelId)) throw new Error("Ticket Channel ID belum dikonfigurasi.");
  const title = (await read("storefront_menu_title")) || "Pilih layanan yang ingin dibeli";
  const description = (await read("storefront_menu_description")) || "Pilih layanan di bawah ini untuk memulai pesanan.";
  const banner = await read("storefront_menu_banner");
  const colorRaw = await read("dashboard_color");
  const color = /^[0-9a-fA-F]{6}$/.test(colorRaw) ? parseInt(colorRaw,16) : 0x5865F2;
  const embed = { title, description, color, footer:{text:"Roblox Store"} };
  if (banner.toLowerCase().startsWith("https://")) embed.image = {url:banner};
  const payload = {
    embeds:[embed],
    components:[{type:1,components:[
      {type:2,style:1,label:"Robux",custom_id:"storefront_buy_robux",emoji:{name:"💎"}},
      {type:2,style:2,label:"Limited Item",custom_id:"storefront_buy_limited",emoji:{name:"🎒"}}
    ]}],
    allowed_mentions:{parse:[]}
  };
  const storedId = await read("storefront_menu_message_id");
  let message;
  if (storedId) {
    try {
      message = await discordApi("/channels/"+channelId+"/messages/"+storedId,env.DISCORD_BOT_TOKEN,{method:"PATCH",body:JSON.stringify(payload)});
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
  if (!message) message = await discordApi("/channels/"+channelId+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify(payload)});
  await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('storefront_menu_message_id',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(message.id).run();
  return message;
}
