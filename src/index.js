import { verifyDiscordRequest, signSession, verifySessionCookie } from "./security.js";
import { listLimitedInventory, saveLimitedItem, hideLimitedItem, publishLimitedListing, isLimitedListingStale } from "./rolimons.js";
import { syncRobloxInventory } from "./roblox-inventory.js";
import { registerCommands, upsertDashboard, discordApi, listGuildTextChannels } from "./discord.js";
import { buildDashboardEmbed, dashboardData, rupiah, syncMemberCount } from "./store.js";
import { verifyUserPassword } from "./users.js";
import { applyAccountRuntimeConfig, handleAccountAuth, handleAccountApi } from "./account-v2.js";
import { handlePurchaseInteraction, purchaseModalResponse } from "./purchases.js";
import { handleStorefrontInteraction, syncStorefrontMenu, syncClaimPanel } from "./storefront.js";
import { BUTTON_DEFINITIONS, TEXT_DEFINITIONS, getUiConfig } from "./ui-config.js";
import {
  PRICING_MODE_LABELS,
  listCategories,
  getCategoryBySlug,
  saveCategory,
  saveCategoryFields,
  reorderCategories,
  listPaymentMethods,
  savePaymentMethodsGlobal,
  getTicketDetailV2
} from "./services-v2.js";

const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", ...headers }
});

function cookieValue(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const part = raw.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));
  return part ? decodeURIComponent(part.slice(name.length+1)) : "";
}
async function adminAuth(request, env) {
  const session = await verifySessionCookie(cookieValue(request, "rscs_session"), env.ADMIN_SESSION_SECRET);
  if (!session || !["owner", "admin", "staff"].includes(session.role)) return null;
  const discordIdValid = String(session.discord_id || "").length >= 15 && String(session.discord_id || "").length <= 22 && [...String(session.discord_id || "")].every(char => char >= "0" && char <= "9");
  if (session.auth_method !== "discord" || !discordIdValid) return session;

  const discordId = String(session.discord_id);
  const owner = await env.DB.prepare("SELECT value FROM settings WHERE key='owner_discord_id'").first();
  if (String(owner?.value || "") === discordId) return { ...session, role: "owner" };

  const assigned = await env.DB.prepare("SELECT role,active FROM account_users WHERE discord_id=?").bind(discordId).first();
  if (assigned) {
    if (!assigned.active || !["admin", "staff"].includes(assigned.role)) return null;
    return { ...session, role: assigned.role };
  }

  const legacyAdmin = await env.DB.prepare("SELECT discord_id FROM store_admins WHERE discord_id=?").bind(discordId).first();
  return legacyAdmin ? { ...session, role: "admin" } : null;
}
function cookieHeader(value, maxAge=43200) {
  return `rscs_session=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
async function adminApi(request, env, url) {
  if (url.pathname === "/api/login" && request.method === "POST") {
    const body = await request.json().catch(()=>({}));
    if (!env.ADMIN_SESSION_SECRET) return json({ error: "Konfigurasi sesi server belum lengkap." }, 500);
    const usernameKey = String(body.username || "").trim().toLowerCase().slice(0,80);
    if (!usernameKey || typeof body.password !== "string" || body.password.length > 256) return json({error:"Kredensial tidak valid."},400);
    const now = Math.floor(Date.now()/1000);
    const attempt = await env.DB.prepare("SELECT attempts,window_started_at,locked_until FROM login_attempts WHERE username_key=?").bind(usernameKey).first();
    if (Number(attempt?.locked_until || 0) > now) return json({error:"Terlalu banyak percobaan login. Coba lagi beberapa menit."},429,{"Retry-After":String(Number(attempt.locked_until)-now)});
    const user = await verifyUserPassword(usernameKey, body.password);
    if (!user) {
      const windowStart = Number(attempt?.window_started_at || 0);
      const attempts = windowStart && now-windowStart < 900 ? Number(attempt?.attempts || 0)+1 : 1;
      const lockedUntil = attempts >= 8 ? now+900 : 0;
      await env.DB.prepare("INSERT INTO login_attempts(username_key,attempts,window_started_at,locked_until,updated_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(username_key) DO UPDATE SET attempts=excluded.attempts,window_started_at=excluded.window_started_at,locked_until=excluded.locked_until,updated_at=CURRENT_TIMESTAMP").bind(usernameKey,attempts,windowStart && now-windowStart < 900 ? windowStart : now,lockedUntil).run();
      return json({ error: "Username atau password salah." }, 401);
    }
    await env.DB.prepare("DELETE FROM login_attempts WHERE username_key=?").bind(usernameKey).run();
    const payload = btoa(JSON.stringify({ username:user.username, role:user.role, exp: Math.floor(Date.now()/1000)+43200 }))
      .replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
    const cookie = `${payload}.${await signSession(payload, env.ADMIN_SESSION_SECRET)}`;
    return json({ ok:true }, 200, { "Set-Cookie": cookieHeader(cookie) });
  }
  if (url.pathname === "/api/logout" && request.method === "POST") {
    return json({ ok:true }, 200, { "Set-Cookie": cookieHeader("",0) });
  }
  const session = await adminAuth(request, env);
  if (!session) return json({ error:"Sesi admin tidak valid." }, 401);
  const accountResponse = await handleAccountApi(request, env, url, session);
  if (accountResponse) return accountResponse;
  if (url.pathname === "/api/discord/channels" && request.method === "GET") {
    try {
      const channels = await listGuildTextChannels(env);
      return json({ ok: true, guildId: String(env.DISCORD_GUILD_ID || ""), channels });
    } catch (error) {
      return json({ error: error.message || "Daftar channel Discord gagal dimuat." }, 502);
    }
  }
  const ownerOnly = ["/api/rolimons/sync","/api/limited-inventory/sync","/api/limited-listing/settings","/api/limited-listing/publish","/api/limited-inventory/price","/api/limited-inventory/hide","/api/bot-chat/search","/api/bot-chat/send","/api/storefront/menu/publish","/api/settings","/api/fields","/api/admins","/api/permissions","/api/templates","/api/commands/sync","/api/dashboard/refresh","/api/dashboard/reset","/api/transactions/reset","/api/transactions/player","/api/discount-codes","/api/storefront/menu/sync","/api/storefront/claim-panel/sync","/api/ui-config","/api/services","/api/payment-methods","/api/account/config","/api/account/users"];
  if (ownerOnly.some(path => url.pathname === path || url.pathname.startsWith(path + "/")) && !["owner","admin"].includes(session.role)) {
    return json({error:"Akses ditolak. Hanya owner/admin yang dapat mengubah konfigurasi ini."},403);
  }

  if (url.pathname === "/api/limited-inventory" && request.method === "GET") {
    return json(await listLimitedInventory(env));
  }
  if (url.pathname === "/api/limited-inventory/hide" && request.method === "POST") {
    const body=await request.json().catch(()=>({}));
    try {
      const hidden=await hideLimitedItem(env,body);
      let listing=null,listing_error="";
      try { listing=await publishLimitedListing(env); }
      catch(error) {
        listing_error=String(error.message||error);
        console.error("Limited listing publish after LIVE item removal failed:",error);
      }
      return json({ok:true,hidden,listing,listing_error});
    } catch(error) {
      return json({error:error.message||"Gagal menghapus item LIVE COLLECTION."},400);
    }
  }
  if (url.pathname === "/api/limited-inventory/price" && request.method === "POST") {
    const body=await request.json().catch(()=>({}));
    try {
      const saved=await saveLimitedItem(env,body);
      let listing=null,listing_error="";
      try { listing=await publishLimitedListing(env); }
      catch(error) {
        listing_error=String(error.message||error);
        console.error("Limited listing publish after item price save failed:",error);
      }
      return json({ok:true,saved,listing,listing_error});
    } catch(error) {
      return json({error:error.message||"Harga item gagal disimpan."},400);
    }
  }
  if (url.pathname === "/api/limited-listing/settings" && request.method === "POST") {
    const body=await request.json().catch(()=>({}));
    const channel=String(body.channel_id||"").trim();
    const userId=String(body.user_id||"3181935827").trim();
    if(!/^\d{15,22}$/.test(channel)) return json({error:"Pilih channel Discord yang valid."},400);
    if(!/^\d{1,20}$/.test(userId)) return json({error:"Rolimons User ID tidak valid."},400);
    let availableChannels;
    try { availableChannels = await listGuildTextChannels(env); }
    catch (error) { return json({error:error.message || "Tidak dapat memverifikasi channel pada Guild ID aktif."},502); }
    if (!availableChannels.some(item => item.id === channel)) {
      return json({error:"Channel tidak termasuk Guild ID yang sedang dikonfigurasi. Muat ulang daftar channel."},400);
    }
    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('limited_listing_channel_id',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(channel),
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('rolimons_user_id',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(userId),
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('roblox_inventory_user_id',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(userId)
    ]);
    return json({ok:true});
  }
  if (url.pathname === "/api/limited-listing/publish" && request.method === "POST") {
    try { return json(await publishLimitedListing(env)); }
    catch(error) { return json({error:error.message||"Listing Discord gagal diperbarui."},502); }
  }
  if ((url.pathname === "/api/rolimons/sync" || url.pathname === "/api/limited-inventory/sync") && request.method === "POST") {
    try {
      const sync=await syncRobloxInventory(env,{force:true});
      const channel=await env.DB.prepare("SELECT value FROM settings WHERE key='limited_listing_channel_id'").first();
      let listing=null,listing_error="";
      if(String(channel?.value||"").trim()) {
        try { listing=await publishLimitedListing(env); }
        catch(error) { listing_error=String(error.message||error); console.error("Limited listing publish after inventory sync failed:",error); }
      }
      return json({ok:true,sync,listing,listing_error});
    } catch(error) {
      console.error("Roblox Open Cloud inventory sync failed:",error);
      return json({error:error.message||"Sinkronisasi Roblox Inventory gagal. Stok sebelumnya tetap disimpan."},502);
    }
  }
  if (url.pathname === "/api/bot-chat/search" && request.method === "POST") {
    const body=await request.json().catch(()=>({}));
    const query=String(body.query||"").trim();
    if(!query || query.length>80) return json({error:"Masukkan User ID atau username dengan format valid."},400);
    if(!env.DISCORD_BOT_TOKEN) return json({error:"DISCORD_BOT_TOKEN belum dikonfigurasi."},503);
    try {
      let users=[];
      if(/^\d{15,22}$/.test(query)) {
        users=[await discordApi("/users/"+query,env.DISCORD_BOT_TOKEN)];
      } else {
        if(query.length<2 || query.length>32 || !/^[A-Za-z0-9_.]+$/.test(query)) return json({error:"Username harus 2-32 karakter. Gunakan User ID untuk hasil yang lebih akurat."},400);
        if(!env.DISCORD_GUILD_ID) return json({error:"DISCORD_GUILD_ID belum dikonfigurasi untuk pencarian username."},503);
        const members=await discordApi("/guilds/"+env.DISCORD_GUILD_ID+"/members/search?query="+encodeURIComponent(query)+"&limit=10",env.DISCORD_BOT_TOKEN);
        users=(members||[]).map(member=>({...member.user,member_nick:member.nick||""})).filter(user=>user?.id);
      }
      const results=users.slice(0,10).map(user=>({
        id:String(user.id),username:String(user.username||"Unknown"),
        display_name:String(user.global_name||user.member_nick||user.username||"Unknown"),
        avatar:user.avatar ? "https://cdn.discordapp.com/avatars/"+user.id+"/"+user.avatar+".png?size=64" : ""
      }));
      return json({ok:true,users:results,message:results.length?"":"Tidak ada pengguna yang cocok."});
    } catch(error) {
      if(error.status===403) return json({error:"Bot tidak memiliki akses untuk mencari anggota server. Aktifkan Server Members Intent di Discord Developer Portal, atau cari menggunakan Discord User ID."},403);
      if(error.status===404) return json({error:"Pengguna tidak ditemukan. Pastikan Discord User ID benar."},404);
      if(error.status===400) return json({error:"Discord menolak pencarian. Periksa User ID atau username."},400);
      console.error("Bot Chat user search failed",error);
      return json({error:"Pencarian pengguna Discord gagal. Coba lagi."},502);
    }
  }
  if (url.pathname === "/api/bot-chat/send" && request.method === "POST") {
    const body=await request.json().catch(()=>({}));
    const recipientId=String(body.recipient_id||"").trim();
    const content=typeof body.content==="string"?body.content.trim():"";
    if(!/^\d{15,22}$/.test(recipientId)) return json({error:"Discord User ID penerima tidak valid."},400);
    if(!content || content.length>2000) return json({error:"Pesan wajib diisi dan maksimal 2.000 karakter."},400);
    if(!env.DISCORD_BOT_TOKEN) return json({error:"DISCORD_BOT_TOKEN belum dikonfigurasi."},503);
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS bot_chat_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_username TEXT NOT NULL, recipient_id TEXT NOT NULL, recipient_username TEXT NOT NULL DEFAULT '', message_preview TEXT NOT NULL DEFAULT '', message_length INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    const recent=await env.DB.prepare("SELECT COUNT(*) AS n FROM bot_chat_logs WHERE admin_username=? AND datetime(created_at)>=datetime('now','-1 minute')").bind(session.username).first();
    if(Number(recent?.n||0)>=5) return json({error:"Batas pengiriman tercapai. Maksimal 5 DM per menit untuk setiap admin."},429,{"Retry-After":"60"});
    let recipient;
    try {
      recipient=await discordApi("/users/"+recipientId,env.DISCORD_BOT_TOKEN);
    } catch(error) {
      await env.DB.prepare("INSERT INTO bot_chat_logs(admin_username,recipient_id,message_preview,message_length,status,error) VALUES(?,?,?,?,'failed',?)").bind(session.username,recipientId,content.slice(0,240),content.length,String(error.message||"User lookup failed").slice(0,300)).run();
      return json({error:error.status===404?"Pengguna Discord tidak ditemukan.":"Tidak dapat memverifikasi pengguna Discord. Coba lagi."},error.status===404?404:502);
    }
    try {
      const dm=await discordApi("/users/@me/channels",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({recipient_id:recipientId})});
      await discordApi("/channels/"+dm.id+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({content,allowed_mentions:{parse:[]}})});
      await env.DB.prepare("INSERT INTO bot_chat_logs(admin_username,recipient_id,recipient_username,message_preview,message_length,status,error) VALUES(?,?,?,?,?,'sent','')").bind(session.username,recipientId,String(recipient.username||"").slice(0,80),content.slice(0,240),content.length).run();
      return json({ok:true,recipient:{id:recipientId,username:String(recipient.username||"Unknown")}});
    } catch(error) {
      await env.DB.prepare("INSERT INTO bot_chat_logs(admin_username,recipient_id,recipient_username,message_preview,message_length,status,error) VALUES(?,?,?,?,?,'failed',?)").bind(session.username,recipientId,String(recipient.username||"").slice(0,80),content.slice(0,240),content.length,String(error.message||"DM delivery failed").slice(0,300)).run();
      console.error("Bot Chat DM delivery failed",error);
      if(error.status===403) return json({error:"Discord menolak DM ini. Pengguna mungkin membatasi DM dari server atau memblokir bot."},403);
      return json({error:"DM gagal dikirim. Discord menolak permintaan atau bot tidak dapat membuka DM pengguna."},502);
    }
  }
  if (url.pathname === "/api/storefront/menu/sync" && request.method === "POST") {
    try { const message = await syncStorefrontMenu(env); return json({ok:true,message_id:message.id}); }
    catch (error) { return json({error:error.message||"Gagal sinkronisasi Main Menu."},400); }
  }
  if (url.pathname === "/api/storefront/claim-panel/sync" && request.method === "POST") {
    try { const result = await syncClaimPanel(env); return json({ok:true,count:result.count,channel_id:result.channel_id}); }
    catch (error) { return json({error:error.message||"Gagal memperbarui Admin Claim Panel."},400); }
  }
  if (url.pathname === "/api/storefront/menu/publish" && request.method === "POST") {
    try {
      const message = await syncStorefrontMenu(env);
      return json({ok:true,message_id:message.id,channel_id:message.channel_id});
    } catch (error) {
      console.error("Storefront menu publish failed",error);
      return json({error:"Gagal menerbitkan Main Menu Discord V2. Periksa Ticket Channel ID dan izin bot."},502);
    }
  }
  if (url.pathname === "/api/members/sync" && request.method === "POST") {
    const result = await syncMemberCount(env, true);
    return json(result, result.ok ? 200 : 502);
  }
  if (url.pathname === "/api/overview" && request.method === "GET") {
    const d = await dashboardData(env);
    const products = await env.DB.prepare("SELECT * FROM products ORDER BY id DESC").all();
    const discountCodes = await env.DB.prepare("SELECT dc.*, (SELECT GROUP_CONCAT(product_id) FROM discount_code_products WHERE code_id=dc.id) AS product_ids FROM discount_codes dc ORDER BY dc.id DESC").all();
    const admins = await env.DB.prepare("SELECT discord_id,label,created_at FROM store_admins ORDER BY created_at DESC").all();
    const commands = await buildSlashCommands();
    const commandNames = commands.map(command => command.name);
    if (commandNames.length) {
      const placeholders = commandNames.map(() => "?").join(",");
      await env.DB.prepare("DELETE FROM command_permissions WHERE command_name NOT IN (" + placeholders + ")").bind(...commandNames).run();
    }
    const permissions = await env.DB.prepare("SELECT * FROM command_permissions ORDER BY command_name").all();
    const templates = await env.DB.prepare("SELECT * FROM text_templates ORDER BY template_key").all();
    const transactions = await env.DB.prepare("SELECT * FROM transactions ORDER BY id DESC LIMIT 100").all();
    const transactionPlayers = await env.DB.prepare("SELECT buyer_id,(SELECT buyer_name FROM transactions t2 WHERE t2.buyer_id=t1.buyer_id ORDER BY id DESC LIMIT 1) AS buyer_name,COUNT(*) AS tx_count FROM transactions t1 GROUP BY buyer_id ORDER BY MAX(id) DESC").all();
    const fields = await env.DB.prepare("SELECT * FROM dashboard_fields ORDER BY sort_order").all();
    const integrations = {
      discordBotToken: Boolean(env.DISCORD_BOT_TOKEN),
      discordApplicationId: Boolean(env.DISCORD_APPLICATION_ID),
      discordPublicKey: Boolean(env.DISCORD_PUBLIC_KEY),
      discordGuildId: Boolean(env.DISCORD_GUILD_ID),
      dashboardChannel: Boolean(d.settings.dashboard_channel_id),
      ticketChannel: Boolean(d.settings.ticket_channel_id),
      buyerListChannel: Boolean(d.settings.buyer_list_channel_id)
    };
    const paymentMethods = await listPaymentMethods(env);
    const services = await listCategories(env);
    const uiConfig=await getUiConfig(env);
    const storefrontTickets = await env.DB.prepare("SELECT id,buyer_id,buyer_name,ticket_type,service_slug,service_name_snapshot,pricing_mode,roblox_username,item_name,quantity,robux_amount,unit_price_idr,proposed_price_idr,total_idr,status,claimed_by,created_at,updated_at FROM storefront_tickets ORDER BY created_at DESC LIMIT 100").all().catch(()=>({results:[]}));
    return json({ uiConfig, paymentMethods, services, pricingModes: PRICING_MODE_LABELS, storefrontTickets: storefrontTickets.results || [], data:d, products:products.results, discountCodes:discountCodes.results, commands, admins:admins.results, permissions:permissions.results, templates:templates.results, transactions:transactions.results, transactionPlayers:transactionPlayers.results, fields:fields.results, integrations });
  }
  if (url.pathname === "/api/services" && request.method === "GET") {
    const services = await listCategories(env);
    return json({ ok: true, services, pricingModes: PRICING_MODE_LABELS });
  }
  if (url.pathname === "/api/services" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    try {
      const saved = await saveCategory(env, b, { isNew: Boolean(b.is_new) });
      return json({ ok: true, service: saved, services: await listCategories(env) });
    } catch (error) {
      return json({ error: error.message || "Gagal menyimpan kategori layanan." }, 400);
    }
  }
  if (url.pathname === "/api/services/reorder" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    try {
      const services = await reorderCategories(env, b.slugs);
      return json({ ok: true, services });
    } catch (error) {
      return json({ error: error.message || "Gagal mengubah urutan kategori." }, 400);
    }
  }
  const svcFieldsMatch = url.pathname.match(/^\/api\/services\/([a-z0-9_]+)\/fields$/);
  if (svcFieldsMatch && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    try {
      const saved = await saveCategoryFields(env, svcFieldsMatch[1], b.fields);
      return json({ ok: true, service: saved });
    } catch (error) {
      return json({ error: error.message || "Gagal menyimpan field formulir." }, 400);
    }
  }
  const svcToggleMatch = url.pathname.match(/^\/api\/services\/([a-z0-9_]+)\/toggle$/);
  if (svcToggleMatch && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    const existing = await getCategoryBySlug(env, svcToggleMatch[1]);
    if (!existing) return json({ error: "Kategori tidak ditemukan." }, 404);
    try {
      const enabled = b.enabled === false || b.enabled === 0 || b.enabled === "0" ? 0 : 1;
      const saved = await saveCategory(env, { ...existing, enabled });
      return json({ ok: true, service: saved });
    } catch (error) {
      return json({ error: error.message || "Gagal mengubah status kategori." }, 400);
    }
  }
  const svcDeleteMatch = url.pathname.match(/^\/api\/services\/([a-z0-9_]+)$/);
  if (svcDeleteMatch && request.method === "DELETE") {
    const existing = await getCategoryBySlug(env, svcDeleteMatch[1]);
    if (!existing) return json({ error: "Kategori tidak ditemukan." }, 404);
    if (existing.is_legacy) return json({ error: "Kategori legacy tidak boleh dihapus. Nonaktifkan saja jika diperlukan." }, 400);
    await env.DB.prepare("DELETE FROM service_categories WHERE slug=?").bind(svcDeleteMatch[1]).run();
    return json({ ok: true, services: await listCategories(env) });
  }
  const ticketDetailMatch = url.pathname.match(/^\/api\/tickets\/([A-Za-z0-9_-]+)\/detail$/);
  if (ticketDetailMatch && request.method === "GET") {
    const detail = await getTicketDetailV2(env, ticketDetailMatch[1]);
    if (!detail) return json({ error: "Tiket tidak ditemukan." }, 404);
    return json({ ok: true, ...detail });
  }
  if (url.pathname === "/api/settings" && request.method === "POST") {
    const b = await request.json();
    const channelKeys = ["dashboard_channel_id","ticket_channel_id","admin_claim_channel_id","buyer_list_channel_id","review_channel_id"];
    for (const key of channelKeys) if (b[key] !== undefined && String(b[key]).trim() !== "" && !/^\d{15,22}$/.test(String(b[key]).trim())) return json({error:key+" harus berupa Discord Channel ID yang valid."},400);
    if (b.top_buyer_limit !== undefined && (!Number.isInteger(Number(b.top_buyer_limit)) || Number(b.top_buyer_limit)<1 || Number(b.top_buyer_limit)>25)) return json({error:"Batas Top Buyer harus 1 sampai 25."},400);
    if (b.owner_discord_id !== undefined && String(b.owner_discord_id).trim() !== "" && !/^\d{15,22}$/.test(String(b.owner_discord_id).trim())) return json({error:"Owner Discord User ID harus berupa ID Discord 15-22 digit."},400);
    if (b.dashboard_color !== undefined && !/^(#)?[0-9a-fA-F]{6}$/.test(String(b.dashboard_color))) return json({error:"Warna dashboard harus format hex 6 digit."},400);
    if (b.operational_status !== undefined && !["OPEN","CLOSED","BREAK"].includes(String(b.operational_status))) return json({error:"Status toko tidak valid."},400);
    for (const key of ["store_name","dashboard_title"]) if (b[key] !== undefined && String(b[key]).length>100) return json({error:key+" maksimal 100 karakter."},400);
    if (b.payment_instructions !== undefined && String(b.payment_instructions).length>1500) return json({error:"Instruksi pembayaran maksimal 1500 karakter."},400);
    if (b.storefront_menu_title !== undefined && String(b.storefront_menu_title).length>100) return json({error:"Judul Main Menu maksimal 100 karakter."},400);
    if (b.storefront_menu_description !== undefined && String(b.storefront_menu_description).length>1000) return json({error:"Deskripsi Main Menu maksimal 1000 karakter."},400);
    if (b.storefront_menu_banner !== undefined && String(b.storefront_menu_banner).trim() !== "" && (!/^https:\/\//i.test(String(b.storefront_menu_banner).trim()) || String(b.storefront_menu_banner).length>500)) return json({error:"Banner Main Menu harus berupa URL HTTPS maksimal 500 karakter."},400);
    for (const key of ["payment_methods_intro","payment_after_text"]) if (b[key] !== undefined && String(b[key]).length>1500) return json({error:"Teks pembayaran maksimal 1500 karakter."},400);
    const allowed = ["store_name","dashboard_channel_id","ticket_channel_id","admin_claim_channel_id","buyer_list_channel_id","review_channel_id","payment_instructions","payment_methods_intro","payment_after_text","dashboard_title","dashboard_color","operational_status","top_buyer_limit","owner_discord_id","storefront_menu_title","storefront_menu_description","storefront_menu_banner","main_menu_enabled","ticket_close_require_confirm","ticket_rating_via_dm","ticket_admin_only_claimer_and_owner"];
    const stmt = allowed.filter(k=>b[k] !== undefined).map(k=>env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(k,String(b[k]).trim()));
    if (stmt.length) await env.DB.batch(stmt);
    return json({ ok:true });
  }
  if (url.pathname === "/api/fields" && request.method === "POST") {
    const { fields } = await request.json();
    if (!Array.isArray(fields) || fields.length > 20) return json({error:"Format field tidak valid."},400);
    const stmts = fields.map((f,i)=>env.DB.prepare("UPDATE dashboard_fields SET enabled=?,sort_order=? WHERE field_key=?").bind(f.enabled?1:0, i+1, f.field_key));
    await env.DB.batch(stmts);
    return json({ok:true});
  }
  if (url.pathname === "/api/products" && request.method === "DELETE") {
    const id = Number(url.searchParams.get("id"));
    if (!Number.isSafeInteger(id) || id < 1) return json({error:"ID produk tidak valid."},400);
    const result = await env.DB.prepare("UPDATE products SET active=0 WHERE id=?").bind(id).run();
    if (!result.meta.changes) return json({error:"Produk tidak ditemukan."},404);
    let listing=null,listing_error="";
    try { listing=await publishLimitedListing(env); }
    catch(error) { listing_error=String(error.message||error); console.error("Limited listing publish after manual product archive failed:",error); }
    return json({ok:true,archived:true,listing,listing_error});
  }
  if (url.pathname === "/api/products" && request.method === "POST") {
    const b = await request.json();
    const productName=String(b.name||"").trim(), price=Number(b.price_idr), stock=Number(b.stock), discountPercent=Number(b.discount_percent||0);
    if (!productName || productName.length>80 || !Number.isSafeInteger(price) || price<=0 || !Number.isSafeInteger(stock) || stock<0 || !Number.isFinite(discountPercent) || discountPercent<0 || discountPercent>99) return json({error:"Nama produk (maksimal 80 karakter), harga positif, dan stok bilangan bulat valid wajib diisi."},400);
    if (b.id !== undefined && b.id !== "" && (!Number.isSafeInteger(Number(b.id)) || Number(b.id)<1)) return json({error:"ID produk tidak valid."},400);
    const icon = String(b.icon_data || "");
    if (icon && (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(icon) || icon.length > 180000)) return json({error:"Icon harus berupa PNG/JPG/WEBP/GIF dan maksimal sekitar 130 KB."},400);
    const manualCollection="OTHER";
    if (b.id) {
      if (icon) {
        await env.DB.prepare("UPDATE products SET name=?,category=?,price_idr=?,stock=?,active=?,icon_data=?,discount_percent=? WHERE id=?")
          .bind(productName,manualCollection,price,stock,b.active===false?0:1,icon,discountPercent,Number(b.id)).run();
      } else {
        await env.DB.prepare("UPDATE products SET name=?,category=?,price_idr=?,stock=?,active=?,discount_percent=? WHERE id=?")
          .bind(productName,manualCollection,price,stock,b.active===false?0:1,discountPercent,Number(b.id)).run();
      }
    } else {
      await env.DB.prepare("INSERT INTO products(name,category,price_idr,stock,active,icon_data,discount_percent) VALUES(?,?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET category=excluded.category,price_idr=excluded.price_idr,stock=excluded.stock,active=excluded.active,icon_data=excluded.icon_data,discount_percent=excluded.discount_percent")
        .bind(productName,manualCollection,price,stock,b.active===false?0:1,icon,discountPercent).run();
    }
    let listing=null,listing_error="";
    try { listing=await publishLimitedListing(env); }
    catch(error) { listing_error=String(error.message||error); console.error("Limited listing publish after manual product save failed:",error); }
    return json({ok:true,collection_name:manualCollection,listing,listing_error});
  }
  if (url.pathname === "/api/discount-codes" && request.method === "POST") {
    const b=await request.json();
    const code=String(b.code||"").trim().toUpperCase();
    const percent=Number(b.discount_percent);
    const maxUses=b.max_uses===""||b.max_uses==null?null:Number(b.max_uses);
    const startDate=b.starts_at?new Date(b.starts_at):null;
    const endDate=b.expires_at?new Date(b.expires_at):null;
    if((startDate&&!Number.isFinite(startDate.getTime()))||(endDate&&!Number.isFinite(endDate.getTime()))) return json({error:"Format masa berlaku tidak valid."},400);
    const starts=startDate?startDate.toISOString():null;
    const expires=endDate?endDate.toISOString():null;
    const ids=Array.isArray(b.product_ids)?[...new Set(b.product_ids.map(Number))]:[];
    if(!/^[A-Z0-9_-]{3,32}$/.test(code)||!Number.isFinite(percent)||percent<=0||percent>90) return json({error:"Kode 3-32 karakter (A-Z, angka, _ atau -) dan diskon 1-90% wajib diisi."},400);
    if(maxUses!==null&&(!Number.isSafeInteger(maxUses)||maxUses<1)) return json({error:"Batas penggunaan harus bilangan bulat minimal 1."},400);
    if(starts&&expires&&new Date(starts)>=new Date(expires)) return json({error:"Masa mulai harus sebelum masa berakhir."},400);
    if(ids.length){const placeholders=ids.map(()=>"?").join(",");const found=await env.DB.prepare("SELECT COUNT(*) AS n FROM products WHERE active=1 AND id IN ("+placeholders+")").bind(...ids).first();if(Number(found.n)!==ids.length)return json({error:"Ada produk pilihan yang tidak valid atau nonaktif."},400);}
    let result;
    try {
      result=await env.DB.prepare("INSERT INTO discount_codes(code,discount_percent,starts_at,expires_at,max_uses,active) VALUES(?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET discount_percent=excluded.discount_percent,starts_at=excluded.starts_at,expires_at=excluded.expires_at,max_uses=excluded.max_uses,active=excluded.active").bind(code,percent,starts,expires,maxUses,b.active===false?0:1).run();
      const row=await env.DB.prepare("SELECT id FROM discount_codes WHERE code=?").bind(code).first();
      await env.DB.prepare("DELETE FROM discount_code_products WHERE code_id=?").bind(row.id).run();
      if(ids.length) await env.DB.batch(ids.map(id=>env.DB.prepare("INSERT INTO discount_code_products(code_id,product_id) VALUES(?,?)").bind(row.id,id)));
    } catch(e){console.error("Discount code save failed",e);return json({error:"Gagal menyimpan kode diskon."},500);}
    return json({ok:true});
  }
  if (url.pathname === "/api/discount-codes" && request.method === "DELETE") {
    const id=Number(url.searchParams.get("id"));
    if(!Number.isSafeInteger(id)||id<1)return json({error:"ID kode tidak valid."},400);
    const code = await env.DB.prepare("SELECT code FROM discount_codes WHERE id=?").bind(id).first();
    await env.DB.batch([
      env.DB.prepare("UPDATE discount_codes SET active=0 WHERE id=?").bind(id),
      env.DB.prepare("UPDATE purchase_sessions SET discount_code='',discount_percent=0 WHERE discount_code=? COLLATE NOCASE").bind(code?.code || "__NO_MATCH__")
    ]);
    return json({ok:true});
  }
  if (url.pathname === "/api/admins" && request.method === "POST") {
    const b=await request.json(), id=String(b.discord_id||"").trim();
    if (!/^\d{15,22}$/.test(id)) return json({error:"Discord User ID tidak valid."},400);
    await env.DB.prepare("INSERT INTO store_admins(discord_id,label) VALUES(?,?) ON CONFLICT(discord_id) DO UPDATE SET label=excluded.label").bind(id,String(b.label||"").slice(0,80)).run();
    return json({ok:true});
  }
  if (url.pathname.startsWith("/api/admins/") && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM store_admins WHERE discord_id=?").bind(url.pathname.split("/").pop()).run();
    return json({ok:true});
  }
  if (url.pathname === "/api/permissions" && request.method === "POST") {
    const b=await request.json();
    const registeredCommands = await buildSlashCommands();
    if (!registeredCommands.some(command => command.name === b.command_name) || !["everyone","admin","specific"].includes(b.access_type)) return json({error:"Permission tidak valid atau command tidak terdaftar di backend."},400);
    if (b.access_type === "specific" && (!Array.isArray(b.user_ids) || !b.user_ids.length || b.user_ids.some(x=>! /^\d{15,22}$/.test(String(x))))) return json({error:"Mode ID khusus membutuhkan Discord User ID valid."},400);
    if (Array.isArray(b.user_ids) && b.user_ids.length>50) return json({error:"Maksimal 50 Discord User ID."},400);
    const ids=Array.isArray(b.user_ids)?[...new Set(b.user_ids.map(String))]:[];
    await env.DB.prepare("INSERT INTO command_permissions(command_name,access_type,user_ids) VALUES(?,?,?) ON CONFLICT(command_name) DO UPDATE SET access_type=excluded.access_type,user_ids=excluded.user_ids,updated_at=CURRENT_TIMESTAMP").bind(b.command_name,b.access_type,JSON.stringify(ids)).run();
    return json({ok:true});
  }
  if (url.pathname === "/api/ui-config" && request.method === "POST") {
    const b=await request.json().catch(()=>({}));
    const buttonKeys=new Set(BUTTON_DEFINITIONS.map(x=>x.key)),textDefs=new Map(TEXT_DEFINITIONS.map(x=>[x.key,x]));
    if(!b.buttons||typeof b.buttons!=="object"||Array.isArray(b.buttons)||!b.texts||typeof b.texts!=="object"||Array.isArray(b.texts))return json({error:"Format konfigurasi tombol dan teks tidak valid."},400);
    const buttons={},texts={};
    for(const [key,value] of Object.entries(b.buttons)){
      if(!buttonKeys.has(key)||!value||typeof value!=="object")return json({error:"Key tombol tidak dikenal: "+key},400);
      const label=String(value.label??""),icon=String(value.icon??"");
      if(label.length>100||icon.length>100)return json({error:"Label maksimal 100 karakter dan icon maksimal 100 karakter."},400);
      buttons[key]={label,icon};
    }
    for(const [key,value] of Object.entries(b.texts)){
      const def=textDefs.get(key);if(!def||typeof value!=="string"||value.length>def.maxLength)return json({error:"Teks tidak valid atau melewati batas: "+key},400);
      texts[key]=value;
    }
    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('button_config_json',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify(buttons)),
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('ui_texts_json',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(JSON.stringify(texts))
    ]);
    return json({ok:true,uiConfig:await getUiConfig(env)});
  }
  if (url.pathname === "/api/payment-methods" && request.method === "POST") {
    const b=await request.json().catch(()=>({}));
    try {
      const methods = await savePaymentMethodsGlobal(env, b.methods);
      return json({ok:true,count:methods.length,paymentMethods:methods});
    } catch (error) {
      return json({error:error.message||"Data metode pembayaran tidak valid."},400);
    }
  }
  if (url.pathname === "/api/templates" && request.method === "POST") {
    const b=await request.json();
    if (!["ticket_welcome","payment_prompt","order_received","order_done"].includes(b.template_key) || typeof b.content!=="string" || b.content.length>2000) return json({error:"Template tidak valid."},400);
    for (const key of ["payment_methods_intro","payment_after_text"]) if (b[key] !== undefined) { if (typeof b[key] !== "string" || b[key].length>1500) return json({error:"Teks pembayaran maksimal 1500 karakter."},400); await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(key,b[key]).run(); }
    if (b.image_assets && typeof b.image_assets==="object") {
      const allowedAssets=["payment_bank_image","payment_store_image"];
      const writes=[];
      for(const [key,value] of Object.entries(b.image_assets)){
        if(!allowedAssets.includes(key)||typeof value!=="string"||(value!==""&&(value.length>700000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value))))return json({error:"Gambar pembayaran tidak valid atau melebihi 500 KB."},400);
        writes.push(env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(key,value));
      }
      if(writes.length)await env.DB.batch(writes);
    }
    if(b.bank_text!==undefined){
      if(typeof b.bank_text!=="string"||b.bank_text.length>1500)return json({error:"Teks rekening maksimal 1500 karakter."},400);
      await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('payment_bank_text',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(b.bank_text).run();
    }
    if(b.qris_text!==undefined){
      if(typeof b.qris_text!=="string"||b.qris_text.length>1500)return json({error:"Teks instruksi QRIS maksimal 1500 karakter."},400);
      await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('payment_qris_text',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(b.qris_text).run();
    }
    if (b.image_data !== undefined) {
      if (b.template_key !== "payment_prompt") return json({error:"Gambar hanya tersedia untuk teks pembayaran."},400);
      if (b.image_data !== "" && (typeof b.image_data !== "string" || b.image_data.length>700000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(b.image_data))) return json({error:"Gambar QRIS tidak valid atau melebihi 500 KB."},400);
      await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('payment_qris_image',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(b.image_data).run();
    }
    await env.DB.prepare("INSERT INTO text_templates(template_key,content) VALUES(?,?) ON CONFLICT(template_key) DO UPDATE SET content=excluded.content,updated_at=CURRENT_TIMESTAMP").bind(b.template_key,b.content).run();
    return json({ok:true});
  }
  if (url.pathname === "/api/commands/sync" && request.method === "POST") {
    try {
      const commands = await buildSlashCommands();
      const result = await registerCommands(env, commands);
      return json({ok:true, count:result.length, message:"Command Discord sudah sinkron."});
    } catch (error) {
      console.error("Discord command sync failed", error);
      const limited = Number(error?.status) === 429;
      const retryAfter = Math.max(1, Math.ceil(Number(error?.retryAfter || 0)));
      return json({
        error: limited ? "Discord sedang membatasi sinkronisasi command. Tunggu sebentar lalu coba sekali lagi." : "Sinkronisasi command Discord gagal.",
        retry_after: limited ? retryAfter : undefined
      }, limited ? 429 : 502, limited ? {"Retry-After":String(retryAfter)} : {});
    }
  }
  if (url.pathname === "/api/dashboard/refresh" && request.method === "POST") {
    const result = await upsertDashboard(env, await buildDashboardEmbed(env));
    return json({ok:true,message_id:result.id});
  }
  if (url.pathname === "/api/dashboard/reset" && request.method === "POST") {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('dashboard_reset_at',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP"),
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('operational_status','OPEN',CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='OPEN',updated_at=CURRENT_TIMESTAMP")
    ]);
    const result = await upsertDashboard(env, await buildDashboardEmbed(env));
    return json({ok:true,message_id:result.id});
  }
  if (url.pathname === "/api/transactions/reset" && request.method === "DELETE") {
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions").first();
    await env.DB.batch([
      env.DB.prepare("UPDATE purchase_orders SET transaction_id=NULL WHERE transaction_id IN (SELECT id FROM transactions)"),
      env.DB.prepare("DELETE FROM transactions")
    ]);
    await upsertDashboard(env, await buildDashboardEmbed(env));
    return json({ok:true,deleted:Number(count?.n||0)});
  }
  if (url.pathname === "/api/transactions/player" && request.method === "DELETE") {
    const buyerId = String(url.searchParams.get("buyer_id") || "").trim();
    if (!/^\d{15,22}$/.test(buyerId)) return json({error:"Discord User ID player tidak valid."},400);
    const result = await env.DB.batch([
      env.DB.prepare("UPDATE purchase_orders SET transaction_id=NULL WHERE transaction_id IN (SELECT id FROM transactions WHERE buyer_id=?)").bind(buyerId),
      env.DB.prepare("DELETE FROM transactions WHERE buyer_id=?").bind(buyerId)
    ]);
    await upsertDashboard(env, await buildDashboardEmbed(env));
    return json({ok:true,deleted:Number(result[1]?.meta?.changes||0),buyer_id:buyerId});
  }
  if (url.pathname === "/api/transactions" && request.method === "POST") {
    const b = await request.json();
    const productId = Number(b.product_id);
    const quantity = Number(b.quantity || 1);
    if (!b.buyer_id || !b.buyer_name || !Number.isSafeInteger(productId) || productId < 1 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) return json({error:"Pembeli, produk, dan jumlah transaksi wajib valid."},400);
    const product = await env.DB.prepare("SELECT id,name,price_idr,stock,active FROM products WHERE id=?").bind(productId).first();
    if (!product || !product.active) return json({error:"Produk tidak ditemukan atau tidak aktif."},404);
    if (product.stock < quantity) return json({error:"Stok produk tidak mencukupi."},409);
    const result = await env.DB.prepare("INSERT INTO transactions(buyer_id,buyer_name,product_id,product_name,quantity,amount_idr,status,staff_id,note) VALUES(?,?,?,?,?,?,'pending',?,?)")
      .bind(String(b.buyer_id).slice(0,32),String(b.buyer_name).slice(0,100),product.id,product.name,quantity,product.price_idr*quantity,session.username,String(b.note||"").slice(0,300)).run();
    return json({ok:true,transaction_id:result.meta.last_row_id,status:"pending"},201);
  }
  const completeMatch = url.pathname.match(/^\/api\/transactions\/(\d+)\/complete$/);
  if (completeMatch && request.method === "POST") {
    if (!["owner","admin"].includes(session.role)) return json({error:"Hanya owner/admin yang dapat menyelesaikan transaksi."},403);
    const id = Number(completeMatch[1]);
    const tx = await env.DB.prepare("SELECT id,product_id,quantity,status FROM transactions WHERE id=?").bind(id).first();
    if (!tx) return json({error:"Transaksi tidak ditemukan."},404);
    if (tx.status !== "pending") return json({error:"Hanya transaksi pending yang dapat diselesaikan."},409);
    const batch = await env.DB.batch([
      env.DB.prepare("UPDATE products SET stock=stock-? WHERE id=? AND stock>=? AND EXISTS(SELECT 1 FROM transactions WHERE id=? AND status='pending')").bind(tx.quantity,tx.product_id,tx.quantity,id),
      env.DB.prepare("UPDATE transactions SET status='completed',staff_id=?,completed_by=?,completed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending' AND changes()=1").bind(session.username,session.username,id)
    ]);
    if (Number(batch[0]?.meta?.changes || 0) !== 1 || Number(batch[1]?.meta?.changes || 0) !== 1) return json({error:"Stok tidak cukup atau transaksi sudah diproses."},409);
    await upsertDashboard(env, await buildDashboardEmbed(env)).catch(error=>console.error("Dashboard refresh after transaction failed",error));
    return json({ok:true,status:"completed"});
  }
  return json({error:"Endpoint tidak ditemukan."},404);
}

async function buildSlashCommands() {
  return [
    {type:1,name:"dashboard",description:"Perbarui dashboard toko"},
    {type:1,name:"tiket",description:"Buat tiket pembelian"},
    {type:1,name:"historis",description:"Lihat riwayat pembelianmu"},
    {type:1,name:"log",description:"Lihat log transaksi toko"},
    {type:1,name:"createcode",description:"Buat kode diskon baru",options:[
      {type:3,name:"code",description:"Nama kode diskon, contoh RAMADAN2027",required:true,min_length:3,max_length:32},
      {type:10,name:"diskon",description:"Persentase diskon, 1 sampai 90",required:true,min_value:1,max_value:90},
      {type:3,name:"mulai_berlaku",description:"Tanggal mulai, format YYYY-MM-DD (opsional)",required:false},
      {type:3,name:"berakhir",description:"Tanggal berakhir, format YYYY-MM-DD (opsional)",required:false},
      {type:4,name:"batas_penggunaan",description:"Maksimal jumlah penggunaan (opsional)",required:false,min_value:1,max_value:2147483647}
    ]},
    {type:1,name:"dell",description:"Pilih beberapa command untuk menjalankan reset"}
  ];
}

async function handleDiscord(request, env, ctx) {
  const raw = await request.text();
  if (!await verifyDiscordRequest(request, raw, env.DISCORD_PUBLIC_KEY)) return new Response("Invalid signature",{status:401});
  const interaction = JSON.parse(raw);
  if (interaction.type === 1) return json({type:1});
  const storefrontResponse = await handleStorefrontInteraction(env, interaction, ctx);
  if (storefrontResponse) return storefrontResponse;
  const purchaseResponse = await handlePurchaseInteraction(env, interaction, ctx);
  if (purchaseResponse) return purchaseResponse;
  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("dell_")) {
    const member = interaction.member?.user || interaction.user || {};
    const userId = member.id;
    const adminRow = await env.DB.prepare("SELECT discord_id FROM store_admins WHERE discord_id=?").bind(userId).first().catch(()=>null);
    const envAdmins = (env.ADMIN_DISCORD_IDS || "").split(",").map(x=>x.trim()).filter(Boolean);
    if (!adminRow && !envAdmins.includes(userId)) return json({type:4,data:{content:"Kamu tidak memiliki izin untuk menjalankan /dell.",flags:64}});
    const customId = String(interaction.data.custom_id);
    const playerPicker = (prior="") => json({type:7,data:{content:(prior ? prior+"\n\n" : "")+"Pilih targetplayer yang historisnya akan dihapus.",components:[{type:1,components:[{type:5,custom_id:"dell_historis_player",placeholder:"Pilih targetplayer",min_values:1,max_values:1}]}]}});
    const finishHistoris = async targetId => {
      if (!/^\d{15,22}$/.test(String(targetId))) return json({type:4,data:{content:"Target player tidak valid.",flags:64}});
      const result = await env.DB.batch([
        env.DB.prepare("UPDATE purchase_orders SET transaction_id=NULL WHERE transaction_id IN (SELECT id FROM transactions WHERE buyer_id=?)").bind(String(targetId)),
        env.DB.prepare("DELETE FROM transactions WHERE buyer_id=?").bind(String(targetId))
      ]);
      await upsertDashboard(env, await buildDashboardEmbed(env));
      return json({type:7,data:{content:"Historis transaksi <@"+targetId+"> berhasil dihapus. "+Number(result[1]?.meta?.changes||0)+" catatan dihapus.",components:[],allowed_mentions:{parse:[]}}});
    };
    if (customId === "dell_historis_player") {
      const targetId = interaction.data?.values?.[0];
      return finishHistoris(targetId);
    }
    if (customId.startsWith("dell_code_select")) {
      const selectedId = interaction.data?.values?.[0];
      const selected = await env.DB.prepare("SELECT code FROM discount_codes WHERE id=? AND active=1").bind(selectedId).first().catch(()=>null);
      if (!selected) return json({type:4,data:{content:"Kode tidak ditemukan atau sudah tidak aktif.",flags:64}});
      await env.DB.batch([
        env.DB.prepare("UPDATE discount_codes SET active=0 WHERE id=? AND active=1").bind(selectedId),
        env.DB.prepare("UPDATE purchase_sessions SET discount_code='',discount_percent=0 WHERE discount_code=? COLLATE NOCASE").bind(selected.code)
      ]);
      const prior = "Kode **"+selected.code+"** berhasil dinonaktifkan.";
      return customId.split(":")[1] === "h" ? playerPicker(prior) : json({type:7,data:{content:prior,components:[]}});
    }
    if (customId === "dell_action_select") {
      const selected = interaction.data?.values || [];
      const messages = [];
      if (selected.includes("dashboard")) {
        await env.DB.batch([
          env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('dashboard_reset_at',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP"),
          env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('operational_status','OPEN',CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='OPEN',updated_at=CURRENT_TIMESTAMP")
        ]);
        await upsertDashboard(env, await buildDashboardEmbed(env));
        messages.push("Statistik dashboard direset. Status toko OPEN. Riwayat transaksi asli tetap tersimpan.");
      }
      if (selected.includes("log")) {
        const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions").first();
        await env.DB.batch([
          env.DB.prepare("UPDATE purchase_orders SET transaction_id=NULL WHERE transaction_id IN (SELECT id FROM transactions)"),
          env.DB.prepare("DELETE FROM transactions")
        ]);
        await upsertDashboard(env, await buildDashboardEmbed(env));
        messages.push("Seluruh log transaksi dihapus. "+Number(count?.n||0)+" catatan dihapus.");
      }
      const wantsCode = selected.includes("code");
      const wantsHistoris = selected.includes("historis");
      if (wantsCode) {
        const result = await env.DB.prepare("SELECT id,code,discount_percent FROM discount_codes WHERE active=1 AND (starts_at IS NULL OR datetime(starts_at)<=datetime('now')) AND (expires_at IS NULL OR datetime(expires_at)>datetime('now')) AND (max_uses IS NULL OR used_count<max_uses) ORDER BY created_at DESC LIMIT 25").all();
        const codes = result.results || [];
        if (!codes.length) messages.push("Tidak ada kode diskon aktif.");
        else return json({type:7,data:{content:messages.join("\n")+"\n\nPilih kode diskon yang ingin dinonaktifkan.",components:[{type:1,components:[{type:3,custom_id:"dell_code_select"+(wantsHistoris?":h":""),placeholder:"Pilih kode diskon",min_values:1,max_values:1,options:codes.map(item=>({label:item.code,value:String(item.id),description:String(item.discount_percent)+"% diskon"}))}]}]}});
      }
      if (wantsHistoris) return playerPicker(messages.join("\n"));
      const noOp = selected.filter(value=>!["dashboard","log","code","historis"].includes(value));
      if (noOp.length) messages.push("Tidak ada aturan reset untuk: "+noOp.map(x=>"/"+x).join(", ")+". Tidak ada tindakan untuk command tersebut.");
      if (!messages.length) messages.push("Tidak ada tindakan reset yang dijalankan.");
      return json({type:7,data:{content:messages.join("\n"),components:[]}});
    }
  }
  if (interaction.type !== 2) return json({type:4,data:{content:"Interaksi belum didukung.",flags:64}});
  const name = interaction.data?.name;
  const options = interaction.data?.options || [];
  const member = interaction.member?.user || interaction.user || {};
  const userId = member.id;
  const adminRow = await env.DB.prepare("SELECT discord_id FROM store_admins WHERE discord_id=?").bind(userId).first().catch(()=>null);
  const envAdmins = (env.ADMIN_DISCORD_IDS || "").split(",").map(x=>x.trim()).filter(Boolean);
  const isAdmin = Boolean(adminRow || envAdmins.includes(userId));
  const permission = await env.DB.prepare("SELECT access_type,user_ids FROM command_permissions WHERE command_name=?").bind(name).first().catch(()=>null);
  const allowedIds = (()=>{try{return JSON.parse(permission?.user_ids||"[]")}catch{return []}})();
  const accessType = permission?.access_type || ((name === "tiket" || name === "historis") ? "everyone" : "admin");
  const allowed = isAdmin || accessType === "everyone" || (accessType === "specific" && allowedIds.includes(userId));
  if (!allowed) return json({type:4,data:{content:"Gagal. Kamu tidak memiliki izin untuk menggunakan command ini.",flags:64}});
  if (name === "createcode") {
    const getOption = key => options.find(option => option.name === key)?.value;
    const code = String(getOption("code") || "").trim().toUpperCase();
    const percent = Number(getOption("diskon"));
    const startRaw = String(getOption("mulai_berlaku") || "").trim();
    const endRaw = String(getOption("berakhir") || "").trim();
    const maxUsesRaw = getOption("batas_penggunaan");
    const maxUses = maxUsesRaw === undefined ? null : Number(maxUsesRaw);
    const parseDate = (value, endOfDay=false) => {
      if (!value) return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
      const date = new Date(value + (endOfDay ? "T23:59:59.999+07:00" : "T00:00:00.000+07:00"));
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value ? date.toISOString() : undefined;
    };
    const startsAt = parseDate(startRaw,false);
    const expiresAt = parseDate(endRaw,true);
    if (!/^[A-Z0-9_-]{3,32}$/.test(code) || !Number.isFinite(percent) || percent < 1 || percent > 90 || startsAt === undefined || expiresAt === undefined ||
        (startsAt && expiresAt && new Date(startsAt) >= new Date(expiresAt)) ||
        (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses < 1))) {
      return json({type:4,data:{content:"Data tidak valid. Diskon 1-90%, tanggal gunakan format YYYY-MM-DD dan tanggal mulai harus sebelum berakhir. Batas penggunaan minimal 1.",flags:64}});
    }
    try {
      await env.DB.prepare("INSERT INTO discount_codes(code,discount_percent,starts_at,expires_at,max_uses,active) VALUES(?,?,?,?,?,1)")
        .bind(code,percent,startsAt,expiresAt,maxUses).run();
    } catch (error) {
      const existing = await env.DB.prepare("SELECT id FROM discount_codes WHERE code=?").bind(code).first().catch(()=>null);
      if (existing) return json({type:4,data:{content:"Kode **"+code+"** sudah terdaftar. Gunakan nama kode lain.",flags:64}});
      console.error("Create discount code failed",error);
      return json({type:4,data:{content:"Gagal membuat kode diskon. Coba lagi atau hubungi owner.",flags:64}});
    }
    const dateLabel = value => value ? new Date(value).toLocaleString("id-ID",{timeZone:"Asia/Jakarta",dateStyle:"medium"}) : "Tidak dibatasi";
    const limitLabel = maxUses === null ? "Tidak dibatasi" : String(maxUses) + " kali";
    const content = [
      "Kode diskon berhasil dibuat.",
      "**Kode:** **" + code + "**",
      "**Diskon:** " + percent + "%",
      "**Mulai berlaku:** " + dateLabel(startsAt),
      "**Berakhir:** " + dateLabel(expiresAt),
      "**Batas penggunaan:** " + limitLabel,
      "Kode berlaku untuk semua produk. Pembeli dapat memasukkannya saat membuat tiket."
    ].join("\n");
    return json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
  }
  if (name === "dell") {
    const commands = await buildSlashCommands();
    const dynamicOptions = commands
      .filter(command => command.name !== "dell")
      .map(command => ({label:"/"+command.name,value:command.name,description:String(command.description||"").slice(0,100)}));
    dynamicOptions.push({label:"Kode diskon",value:"code",description:"Pilih dan nonaktifkan kode diskon aktif"});
    const uniqueOptions = dynamicOptions.slice(0,25);
    return json({type:4,data:{content:"Pilih satu atau beberapa command yang ingin diproses. Command tanpa aturan khusus akan bernilai null dan dilewati.",flags:64,components:[{type:1,components:[{type:3,custom_id:"dell_action_select",placeholder:"Pilih command",min_values:1,max_values:uniqueOptions.length,options:uniqueOptions}]}]}});
  }
  if (name === "dashboard") {
    await upsertDashboard(env, await buildDashboardEmbed(env));
    return json({type:4,data:{content:"Dashboard Discord diperbarui.",flags:64}});
  }
  if (name === "historis") {
    const rows = await env.DB.prepare("SELECT product_name,quantity,amount_idr,status,created_at FROM transactions WHERE buyer_id=? ORDER BY id DESC LIMIT 10").bind(userId).all();
    const total = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions WHERE buyer_id=?").bind(userId).first();
    const lines = rows.results.map(x=>`• ${x.product_name} × ${x.quantity} · ${rupiah(x.amount_idr)} · ${x.status} · ${x.created_at}`);
    const content = `Riwayat pembelian <@${userId}>. Total transaksi: ${total?.n||0}\n${lines.join("\n") || "Belum ada transaksi."}`;
    return json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
  }
  if (name === "log") {
    const rows = await env.DB.prepare("SELECT buyer_name,product_name,amount_idr,status,created_at FROM transactions ORDER BY id DESC LIMIT 15").all();
    const content = rows.results.map(x=>`• ${x.buyer_name} · ${x.product_name} · ${rupiah(x.amount_idr)} · ${x.status} · ${x.created_at}`).join("\n") || "Belum ada log transaksi.";
    return json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
  }
  if (name === "tiket") return json(purchaseModalResponse());
  return json({type:4,data:{content:"Command tidak dikenal.",flags:64}});
}

export default {
  async fetch(request, env, ctx) {
    try {
      env = await applyAccountRuntimeConfig(env);
      const url = new URL(request.url);
      const accountAuthResponse = await handleAccountAuth(request, env);
      if (accountAuthResponse) return accountAuthResponse;
      const productMedia=url.pathname.match(/^\/media\/products\/(\d+)$/);
      if(productMedia && request.method==="GET") {
        const row=await env.DB.prepare("SELECT icon_data FROM products WHERE id=? AND active=1").bind(Number(productMedia[1])).first();
        const value=String(row?.icon_data||"");
        const match=value.match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
        if(!match) return new Response("Not found",{status:404});
        const bytes=Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0));
        const mime=match[1]==="jpeg"?"image/jpeg":"image/"+match[1];
        return new Response(bytes,{headers:{"content-type":mime,"cache-control":"public, max-age=3600, s-maxage=3600","x-content-type-options":"nosniff"}});
      }
      if (url.pathname === "/discord/interactions" && request.method === "POST") return handleDiscord(request, env, ctx);
      if (url.pathname.startsWith("/api/")) return await adminApi(request, env, url);
      if (url.pathname === "/health") return json({ok:true,service:"Roblox Store Cloud System",version:"account-config-v2-20261227-1"});
      if (url.pathname === "/version") return json({ok:true,service:"Roblox Store Cloud System",version:"ui-refresh-20261224-1",branch:"main",ui:"store-control-panel-v2"});
      const assetResponse = await env.ASSETS.fetch(request);
      const contentType = assetResponse.headers.get("content-type") || "";
      if (url.pathname === "/" || url.pathname.endsWith(".html") || contentType.includes("text/html")) {
        const headers = new Headers(assetResponse.headers);
        headers.set("Cache-Control","no-store, no-cache, must-revalidate, max-age=0");
        headers.set("Pragma","no-cache");
        headers.set("Expires","0");
        headers.set("X-Store-UI-Version","ui-refresh-20261224-1");
        return new Response(assetResponse.body,{status:assetResponse.status,statusText:assetResponse.statusText,headers});
      }
      return assetResponse;
    } catch (error) {
      console.error("Worker request failed:", error);
      return json({error:"Worker internal error", code:"WORKER_EXCEPTION"},500);
    }
  },
  async scheduled(event, env, ctx) {
    env = await applyAccountRuntimeConfig(env);
    ctx.waitUntil((async()=>{
      if(event.cron==="0 17 * * 1") {
        try {
          await syncRobloxInventory(env,{force:true});
          await publishLimitedListing(env);
        } catch(error) {
          console.error("Weekly Roblox inventory listing automation failed:",error);
        }
        return;
      }
      // Retry inventory with provider cooldown respected, then publish the newest saved snapshot when Discord is behind.
      try {
        const [state,lastUpdated]=await Promise.all([
          env.DB.prepare("SELECT value FROM settings WHERE key='limited_inventory_sync_status'").first(),
          env.DB.prepare("SELECT value FROM settings WHERE key='limited_inventory_last_updated_at'").first()
        ]);
        const lastSyncAt=Date.parse(lastUpdated?.value||"");
        const inventoryIsStale=!Number.isFinite(lastSyncAt)||Date.now()-lastSyncAt>=15*60*1000;
        if(state?.value!=="success"||inventoryIsStale) {
          try { await syncRobloxInventory(env); }
          catch(error) { console.warn("Roblox inventory retry pending:",error.message); }
        }
        const [freshUpdated,published,channel]=await Promise.all([
          env.DB.prepare("SELECT value FROM settings WHERE key='limited_inventory_last_updated_at'").first(),
          env.DB.prepare("SELECT value FROM settings WHERE key='limited_listing_last_published_at'").first(),
          env.DB.prepare("SELECT value FROM settings WHERE key='limited_listing_channel_id'").first()
        ]);
        if(String(channel?.value||"").trim() && isLimitedListingStale(freshUpdated?.value,published?.value)) {
          await publishLimitedListing(env);
        }
      } catch(error) {
        console.warn("Roblox inventory retry or Discord listing publish pending:",error.message);
      }
      const payload = await buildDashboardEmbed(env);
      try {
        await upsertDashboard(env,payload);
      } catch(error) {
        console.warn("Dashboard channel update skipped; inventory listing sync remains independent:",error.message);
      }
    })());
  }
};