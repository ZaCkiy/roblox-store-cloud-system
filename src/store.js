export async function syncMemberCount(env, force = false) {
  const missing = [];
  if (!env.DISCORD_BOT_TOKEN) missing.push("DISCORD_BOT_TOKEN");
  if (!env.DISCORD_GUILD_ID) missing.push("DISCORD_GUILD_ID");
  if (missing.length) {
    const message = "Member count sync skipped. Missing Worker variables: " + missing.join(", ");
    console.error(message);
    return { ok:false, error:message };
  }

  try {
    if (!force) {
      const lastSync = await env.DB.prepare("SELECT value FROM settings WHERE key='member_count_synced_at'").first();
      const syncedAt = Number(lastSync?.value || 0);
      if (Date.now() - syncedAt < 10 * 60 * 1000) {
        const cached = await env.DB.prepare("SELECT value FROM settings WHERE key='member_count'").first();
        if (cached?.value != null) return { ok:true, count:Number(cached.value), cached:true };
      }
    }

    const response = await fetch(`https://discord.com/api/v10/guilds/${env.DISCORD_GUILD_ID}?with_counts=true`, {
      headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }
    });
    const body = await response.text();
    if (!response.ok) {
      const message = `Discord member count API failed: HTTP ${response.status} ${body.slice(0, 700)}`;
      console.error(message);
      return { ok:false, error:message, status:response.status };
    }

    const guild = JSON.parse(body);
    const count = Number(guild.approximate_member_count);
    if (!Number.isFinite(count)) {
      const message = "Discord API response missing approximate_member_count. Check guild ID and bot access.";
      console.error(message, body.slice(0, 700));
      return { ok:false, error:message };
    }

    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('member_count',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(String(count)),
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('member_count_synced_at',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(String(Date.now()))
    ]);
    console.log("Discord member count synced", { guild_id:env.DISCORD_GUILD_ID, count });
    return { ok:true, count, cached:false };
  } catch (error) {
    console.error("Discord member count sync error:", error);
    return { ok:false, error:String(error?.message || error) };
  }
}

export async function dashboardData(env) {
  await syncMemberCount(env);
  const settings = await env.DB.prepare("SELECT key,value FROM settings").all();
  const settingMap = Object.fromEntries(settings.results.map(x => [x.key, x.value]));
  const resetAt = settingMap.dashboard_reset_at || "";
  const completedFilter = "status='completed'" + (resetAt ? " AND created_at > ?" : "");
  const bindSince = query => resetAt ? query.bind(resetAt) : query;
  const [tx, revenue, sold, top, fields] = await Promise.all([
    bindSince(env.DB.prepare("SELECT COUNT(*) AS n FROM transactions WHERE " + completedFilter)).first(),
    bindSince(env.DB.prepare("SELECT COALESCE(SUM(amount_idr),0) AS n FROM transactions WHERE " + completedFilter)).first(),
    bindSince(env.DB.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM transactions WHERE " + completedFilter)).first(),
    bindSince(env.DB.prepare("SELECT buyer_id,buyer_name,SUM(amount_idr) AS total FROM transactions WHERE " + completedFilter + " GROUP BY buyer_id ORDER BY total DESC LIMIT 25")).all(),
    env.DB.prepare("SELECT field_key,label,enabled FROM dashboard_fields WHERE enabled=1 ORDER BY sort_order").all()
  ]);
  const topLimit = Math.min(25, Math.max(1, Number(settingMap.top_buyer_limit || 5)));
  return { tx: tx.n, revenue: revenue.n, sold: sold.n, top: top.results.slice(0, topLimit), fields: fields.results, settings: settingMap };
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
    const rows = await env.DB.prepare("SELECT name,stock,price_idr,discount_percent FROM products WHERE active=1 ORDER BY name").all();
    return rows.results.length ? `**Stok Produk**\\n${rows.results.map(x=>{
      const base = Number(x.price_idr);
      const percent = Number(x.discount_percent || 0);
      const finalPrice = Math.round(base * (1 - percent / 100));
      return percent > 0
        ? `• ${x.name}: ${x.stock} · ~~${rupiah(base)}~~ → ${rupiah(finalPrice)} (diskon produk ${percent}%)`
        : `• ${x.name}: ${x.stock} · ${rupiah(base)}`;
    }).join("\\n")}` : "Belum ada produk aktif.";
  }
  return "Aksi belum tersedia.";
}
