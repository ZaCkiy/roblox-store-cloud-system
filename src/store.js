async function syncMemberCount(env) {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_GUILD_ID) return;
  try {
    const lastSync = await env.DB.prepare("SELECT value FROM settings WHERE key='member_count_synced_at'").first();
    const syncedAt = Number(lastSync?.value || 0);
    if (Date.now() - syncedAt < 10 * 60 * 1000) return;

    const response = await fetch(`https://discord.com/api/v10/guilds/${env.DISCORD_GUILD_ID}?with_counts=true`, {
      headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }
    });
    if (!response.ok) {
      console.error("Discord member count sync failed", response.status, (await response.text()).slice(0, 500));
      return;
    }
    const guild = await response.json();
    if (!Number.isFinite(guild.approximate_member_count)) {
      console.error("Discord guild response did not include approximate_member_count");
      return;
    }
    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('member_count',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(String(guild.approximate_member_count)),
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('member_count_synced_at',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(String(Date.now()))
    ]);
  } catch (error) {
    console.error("Discord member count sync error:", error);
  }
}

export async function dashboardData(env) {
  await syncMemberCount(env);
  const [tx, revenue, sold, top, fields, settings] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM transactions WHERE status='completed'").first(),
    env.DB.prepare("SELECT COALESCE(SUM(amount_idr),0) AS n FROM transactions WHERE status='completed'").first(),
    env.DB.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM transactions WHERE status='completed'").first(),
    env.DB.prepare("SELECT buyer_id,buyer_name,SUM(amount_idr) AS total FROM transactions WHERE status='completed' GROUP BY buyer_id ORDER BY total DESC LIMIT 5").all(),
    env.DB.prepare("SELECT field_key,label,enabled FROM dashboard_fields WHERE enabled=1 ORDER BY sort_order").all(),
    env.DB.prepare("SELECT key,value FROM settings").all()
  ]);
  const settingMap = Object.fromEntries(settings.results.map(x => [x.key, x.value]));
  return { tx: tx.n, revenue: revenue.n, sold: sold.n, top: top.results, fields: fields.results, settings: settingMap };
}

export function rupiah(value) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(value || 0));
}

export async function buildDashboardEmbed(env) {
  const d = await dashboardData(env);
  const values = {
    members: d.settings.member_count || "Belum disinkronkan",
    transactions: String(d.tx),
    revenue: rupiah(d.revenue),
    products_sold: String(d.sold),
    top_buyer: d.top.length ? d.top.map((x,i) => `${i+1}. <@${x.buyer_id}> · ${rupiah(x.total)}`).join("\n") : "Belum ada transaksi",
    status: d.settings.operational_status || "OPEN"
  };
  const fields = d.fields.map(f => ({ name: f.label, value: values[f.field_key] ?? "-", inline: f.field_key !== "top_buyer" }));
  return { embeds: [{ title: d.settings.dashboard_title || "Roblox Store Dashboard", description: `**${d.settings.store_name || "Roblox Store"}**`, color: parseInt((d.settings.dashboard_color || "5865F2").replace("#",""), 16), fields, footer: { text: "Roblox Store Cloud System" }, timestamp: new Date().toISOString() }] };
}

export async function runCommandAction(env, action) {
  if (action === "sales_summary") {
    const d = await dashboardData(env);
    return `**Ringkasan Penjualan**\nTransaksi: ${d.tx}\nOmzet: ${rupiah(d.revenue)}\nProduk terjual: ${d.sold}`;
  }
  if (action === "top_buyers") {
    const d = await dashboardData(env);
    return d.top.length ? `**Top Buyer**\n${d.top.map((x,i)=>`${i+1}. <@${x.buyer_id}> · ${rupiah(x.total)}`).join("\n")}` : "Belum ada data pembelian.";
  }
  if (action === "stock_list") {
    const rows = await env.DB.prepare("SELECT name,stock,price_idr FROM products WHERE active=1 ORDER BY name").all();
    return rows.results.length ? `**Stok Produk**\n${rows.results.map(x=>`• ${x.name}: ${x.stock} · ${rupiah(x.price_idr)}`).join("\n")}` : "Belum ada produk aktif.";
  }
  return "Aksi belum tersedia.";
}
