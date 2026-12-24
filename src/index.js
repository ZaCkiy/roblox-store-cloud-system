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

  if (url.pathname === "/api/members/sync" && request.method === "POST") {\n    const result = await syncMemberCount(env, true);\n    return json(result, result.ok ? 200 : 502);\n  }\n  if (url.pathname === "/api/overview" && request.method === "GET") {
    const d = await dashboardData(env);
    const products = await env.DB.prepare("SELECT * FROM products ORDER BY id DESC").all();
    const commands = await env.DB.prepare("SELECT * FROM command_configs ORDER BY id DESC").all();
    const fields = await env.DB.prepare("SELECT * FROM dashboard_fields ORDER BY sort_order").all();
    return json({ data:d, products:products.results, commands:commands.results, fields:fields.results });
  }
  if (url.pathname === "/api/settings" && request.method === "POST") {
    const b = await request.json();
    const allowed = ["store_name","dashboard_channel_id","dashboard_title","dashboard_color","operational_status","top_buyer_limit"];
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
  if (url.pathname === "/api/products" && request.method === "POST") {
    const b = await request.json();
    if (!b.name || !Number.isFinite(Number(b.price_idr)) || !Number.isFinite(Number(b.stock))) return json({error:"Nama, harga, dan stok wajib valid."},400);
    await env.DB.prepare("INSERT INTO products(name,category,price_idr,stock,active) VALUES(?,?,?,?,1) ON CONFLICT(name) DO UPDATE SET category=excluded.category,price_idr=excluded.price_idr,stock=excluded.stock,active=1")
      .bind(String(b.name).slice(0,80),String(b.category||"Robux").slice(0,40),Math.max(0,Math.floor(b.price_idr)),Math.max(0,Math.floor(b.stock))).run();
    return json({ok:true});
  }
  if (url.pathname === "/api/commands" && request.method === "POST") {
    const b = await request.json();
    const name = String(b.name||"").toLowerCase();
    const actions = ["sales_summary","top_buyers","stock_list","dashboard_refresh"];
    if (!/^[a-z0-9_-]{1,32}$/.test(name) || !b.description || !actions.includes(b.action)) return json({error:"Nama/aksi command tidak valid."},400);
    await env.DB.prepare("INSERT INTO command_configs(name,description,action,enabled,staff_only) VALUES(?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET description=excluded.description,action=excluded.action,enabled=excluded.enabled,staff_only=excluded.staff_only,updated_at=CURRENT_TIMESTAMP")
      .bind(name,String(b.description).slice(0,100),b.action,b.enabled===false?0:1,b.staff_only?1:0).run();
    return json({ok:true});
  }
  if (url.pathname === "/api/commands/sync" && request.method === "POST") {
    const commands = await buildSlashCommands(env);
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

async function buildSlashCommands(env) {
  const rows = await env.DB.prepare("SELECT name,description,enabled FROM command_configs WHERE enabled=1").all();
  const commands = rows.results.map(x=>({type:1,name:x.name,description:x.description,dm_permission:false}));
  commands.push({type:1,name:"trx",description:"Kelola transaksi toko",options:[
    {type:1,name:"add",description:"Catat transaksi selesai",options:[
      {type:6,name:"buyer",description:"Pembeli",required:true},
      {type:3,name:"product",description:"Nama produk",required:true},
      {type:4,name:"amount",description:"Total pembayaran dalam rupiah",required:true},
      {type:4,name:"quantity",description:"Jumlah produk",required:false}
    ]},
    {type:1,name:"refund",description:"Batalkan transaksi terakhir pembeli",options:[
      {type:6,name:"buyer",description:"Pembeli",required:true}
    ]}
  ]});
  return commands;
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
  const adminIds = (env.ADMIN_DISCORD_IDS || "").split(",").map(x=>x.trim()).filter(Boolean);
  const isAdmin = adminIds.includes(userId);
  const configs = await env.DB.prepare("SELECT name,action,staff_only FROM command_configs WHERE name=? AND enabled=1").bind(name).first();

  if (name === "trx") {
    if (!isAdmin) return json({type:4,data:{content:"Khusus admin/staff yang diizinkan.",flags:64}});
    const sub = options[0];
    if (sub?.name === "add") {
      const o = Object.fromEntries((sub.options||[]).map(x=>[x.name,x]));
      const buyer = o.buyer?.value;
      const product = o.product?.value;
      const amount = Number(o.amount?.value);
      const quantity = Number(o.quantity?.value || 1);
      if (!buyer || !product || !Number.isSafeInteger(amount) || amount < 0) return json({type:4,data:{content:"Input transaksi tidak valid.",flags:64}});
      const buyerUser = interaction.data?.resolved?.users?.[buyer] || {};
      await env.DB.prepare("INSERT INTO transactions(buyer_id,buyer_name,product_name,quantity,amount_idr,staff_id) VALUES(?,?,?,?,?,?)")
        .bind(buyer,buyerUser.global_name||buyerUser.username||buyer,product,quantity,amount,userId).run();
      await upsertDashboard(env, await buildDashboardEmbed(env)).catch(()=>{});
      return json({type:4,data:{content:`Transaksi tercatat. ${product} × ${quantity}, ${rupiah(amount)}.`,flags:64}});
    }
    return json({type:4,data:{content:"Subcommand belum didukung.",flags:64}});
  }
  if (!configs) return json({type:4,data:{content:"Command tidak aktif atau belum terdaftar.",flags:64}});
  if (configs.staff_only && !isAdmin) return json({type:4,data:{content:"Command ini khusus staff.",flags:64}});
  if (configs.action === "dashboard_refresh") {
    if (!isAdmin) return json({type:4,data:{content:"Khusus admin.",flags:64}});
    await upsertDashboard(env, await buildDashboardEmbed(env));
    return json({type:4,data:{content:"Dashboard Discord diperbarui.",flags:64}});
  }
  const content = await runCommandAction(env, configs.action);
  return json({type:4,data:{content,allowed_mentions:{parse:[]}}});
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/discord/interactions" && request.method === "POST") return handleDiscord(request, env);
      if (url.pathname.startsWith("/api/")) return await adminApi(request, env, url);
      if (url.pathname === "/health") return json({ok:true,service:"Roblox Store Cloud System"});
      return await env.ASSETS.fetch(request);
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
