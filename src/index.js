import { verifyDiscordRequest, signSession, verifySessionCookie } from "./security.js";
import { registerCommands, upsertDashboard } from "./discord.js";
import { buildDashboardEmbed, dashboardData, runCommandAction, rupiah, syncMemberCount } from "./store.js";
import { verifyUserPassword } from "./users.js";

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
  return session && ["owner", "admin", "staff"].includes(session.role) ? session : null;
}
function cookieHeader(value, maxAge=43200) {
  return `rscs_session=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
async function adminApi(request, env, url) {
  if (url.pathname === "/api/login" && request.method === "POST") {
    const body = await request.json().catch(()=>({}));
    if (!env.ADMIN_SESSION_SECRET) return json({ error: "Konfigurasi sesi server belum lengkap." }, 500);
    const user = await verifyUserPassword(body.username, body.password);
    if (!user) return json({ error: "Username atau password salah." }, 401);
    const payload = btoa(JSON.stringify({ username:user.username, role:user.role, exp: Math.floor(Date.now()/1000)+43200 }))
      .replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
    const cookie = `${payload}.${await signSession(payload, env.ADMIN_SESSION_SECRET)}`;
    return json({ ok:true }, 200, { "Set-Cookie": cookieHeader(cookie) });
  }
  if (url.pathname === "/api/logout" && request.method === "POST") {
    return json({ ok:true }, 200, { "Set-Cookie": cookieHeader("",0) });
  }
  if (!await adminAuth(request, env)) return json({ error:"Sesi admin tidak valid." }, 401);

  if (url.pathname === "/api/members/sync" && request.method === "POST") {
    const result = await syncMemberCount(env, true);
    return json(result, result.ok ? 200 : 502);
  }
  if (url.pathname === "/api/overview" && request.method === "GET") {
    const d = await dashboardData(env);
    const products = await env.DB.prepare("SELECT * FROM products ORDER BY id DESC").all();
    const admins = await env.DB.prepare("SELECT discord_id,label,created_at FROM store_admins ORDER BY created_at DESC").all();
    const permissions = await env.DB.prepare("SELECT * FROM command_permissions ORDER BY command_name").all();
    const templates = await env.DB.prepare("SELECT * FROM text_templates ORDER BY template_key").all();
    const transactions = await env.DB.prepare("SELECT * FROM transactions ORDER BY id DESC LIMIT 100").all();
    const fields = await env.DB.prepare("SELECT * FROM dashboard_fields ORDER BY sort_order").all();
    const commands = await buildSlashCommands();
    return json({ data:d, products:products.results, commands, admins:admins.results, permissions:permissions.results, templates:templates.results, transactions:transactions.results, fields:fields.results });
  }
  if (url.pathname === "/api/settings" && request.method === "POST") {
    const b = await request.json();
    const allowed = ["store_name","dashboard_channel_id","ticket_channel_id","buyer_list_channel_id","payment_instructions","dashboard_title","dashboard_color","operational_status","top_buyer_limit"];
    const stmt = allowed.filter(k=>b[k] !== undefined).map(k=>env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(k,String(b[k])));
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
    await env.DB.prepare("DELETE FROM products WHERE id=?").bind(id).run();
    return json({ok:true});
  }
  if (url.pathname === "/api/products" && request.method === "POST") {
    const b = await request.json();
    if (!b.name || !Number.isFinite(Number(b.price_idr)) || !Number.isFinite(Number(b.stock))) return json({error:"Nama, harga, dan stok wajib valid."},400);
    const icon = String(b.icon_data || "");
    if (icon && (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(icon) || icon.length > 180000)) return json({error:"Icon harus berupa PNG/JPG/WEBP/GIF dan maksimal sekitar 130 KB."},400);
    if (b.id) {
      await env.DB.prepare("UPDATE products SET name=?,category=?,price_idr=?,stock=?,active=?,icon_data=? WHERE id=?")
        .bind(String(b.name).slice(0,80),String(b.category||"Robux").slice(0,40),Math.max(0,Math.floor(b.price_idr)),Math.max(0,Math.floor(b.stock)),b.active===false?0:1,icon,Number(b.id)).run();
    } else {
      await env.DB.prepare("INSERT INTO products(name,category,price_idr,stock,active,icon_data) VALUES(?,?,?,?,1,?) ON CONFLICT(name) DO UPDATE SET category=excluded.category,price_idr=excluded.price_idr,stock=excluded.stock,active=1,icon_data=excluded.icon_data")
        .bind(String(b.name).slice(0,80),String(b.category||"Robux").slice(0,40),Math.max(0,Math.floor(b.price_idr)),Math.max(0,Math.floor(b.stock)),icon).run();
    }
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
    if (!["sales","dashboard","tiket","historis","log"].includes(b.command_name) || !["everyone","admin","specific"].includes(b.access_type)) return json({error:"Permission tidak valid."},400);
    const ids=Array.isArray(b.user_ids)?b.user_ids.filter(x=>/^\d{15,22}$/.test(String(x))):[];
    await env.DB.prepare("INSERT INTO command_permissions(command_name,access_type,user_ids) VALUES(?,?,?) ON CONFLICT(command_name) DO UPDATE SET access_type=excluded.access_type,user_ids=excluded.user_ids,updated_at=CURRENT_TIMESTAMP").bind(b.command_name,b.access_type,JSON.stringify(ids)).run();
    return json({ok:true});
  }
  if (url.pathname === "/api/templates" && request.method === "POST") {
    const b=await request.json();
    if (!["ticket_welcome","payment_prompt","order_received","order_done"].includes(b.template_key) || typeof b.content!=="string" || b.content.length>2000) return json({error:"Template tidak valid."},400);
    await env.DB.prepare("INSERT INTO text_templates(template_key,content) VALUES(?,?) ON CONFLICT(template_key) DO UPDATE SET content=excluded.content,updated_at=CURRENT_TIMESTAMP").bind(b.template_key,b.content).run();
    return json({ok:true});
  }
  if (url.pathname === "/api/commands/sync" && request.method === "POST") {
    const commands = await buildSlashCommands();
    const result = await registerCommands(env, commands);
    return json({ok:true, count:result.length});
  }
  if (url.pathname === "/api/dashboard/refresh" && request.method === "POST") {
    const result = await upsertDashboard(env, await buildDashboardEmbed(env));
    return json({ok:true,message_id:result.id});
  }
  if (url.pathname === "/api/transactions" && request.method === "POST") {
    const b = await request.json();
    if (!b.buyer_id || !b.buyer_name || !b.product_name || !Number.isFinite(Number(b.amount_idr))) return json({error:"Data transaksi tidak lengkap."},400);
    await env.DB.prepare("INSERT INTO transactions(buyer_id,buyer_name,product_name,quantity,amount_idr,staff_id,note) VALUES(?,?,?,?,?,?,?)")
      .bind(String(b.buyer_id),String(b.buyer_name).slice(0,100),String(b.product_name).slice(0,100),Math.max(1,Math.floor(b.quantity||1)),Math.max(0,Math.floor(b.amount_idr)),String(b.staff_id||"admin"),String(b.note||"").slice(0,300)).run();
    await upsertDashboard(env, await buildDashboardEmbed(env)).catch(()=>{});
    return json({ok:true});
  }
  return json({error:"Endpoint tidak ditemukan."},404);
}

async function buildSlashCommands() {
  return [
    {type:1,name:"sales",description:"Ringkasan penjualan"},
    {type:1,name:"dashboard",description:"Perbarui dashboard toko"},
    {type:1,name:"tiket",description:"Buat tiket pembelian"},
    {type:1,name:"historis",description:"Lihat riwayat pembelianmu"},
    {type:1,name:"log",description:"Lihat log transaksi toko"}
  ];
}

async function handleDiscord(request, env) {
  const raw = await request.text();
  if (!await verifyDiscordRequest(request, raw, env.DISCORD_PUBLIC_KEY)) return new Response("Invalid signature",{status:401});
  const interaction = JSON.parse(raw);
  if (interaction.type === 1) return json({type:1});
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
  const allowed = (accessType === "everyone") ||
    (accessType === "admin" && isAdmin) ||
    (accessType === "specific" && (isAdmin || allowedIds.includes(userId))) ||
    (!permission && (name === "sales" ? isAdmin : name === "dashboard" || name === "log" ? isAdmin : false));
  if (!allowed) return json({type:4,data:{content:"Gagal. Kamu tidak memiliki izin untuk menggunakan command ini.",flags:64}});
  if (name === "dashboard") {
    await upsertDashboard(env, await buildDashboardEmbed(env));
    return json({type:4,data:{content:"Dashboard Discord diperbarui.",flags:64}});
  }
  if (name === "sales") {
    const content = await runCommandAction(env,"sales_summary");
    return json({type:4,data:{content,allowed_mentions:{parse:[]}}});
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
  if (name === "tiket") {
    return json({type:4,data:{content:"Sistem tiket sedang disiapkan. Silakan coba kembali setelah konfigurasi pembelian di Control Panel selesai.",flags:64}});
  }
  return json({type:4,data:{content:"Command tidak dikenal.",flags:64}});
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/discord/interactions" && request.method === "POST") return handleDiscord(request, env);
      if (url.pathname.startsWith("/api/")) return await adminApi(request, env, url);
      if (url.pathname === "/health") return json({ok:true,service:"Roblox Store Cloud System",version:"ui-refresh-20261224-1"});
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
    ctx.waitUntil((async()=>{
      const payload = await buildDashboardEmbed(env);
      await upsertDashboard(env,payload);
    })());
  }
};
