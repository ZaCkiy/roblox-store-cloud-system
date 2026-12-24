import { discordApi } from "./discord.js";
import { rupiah } from "./store.js";

function template(text, values) {
  return String(text || "").replace(/\{(user|server|product|price|order_id|roblox_username)\}/g, (_, key) => String(values[key] ?? ""));
}
function componentResponse(content) {
  return { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } };
}
async function followup(env, interaction, payload) {
  const app = env.DISCORD_APPLICATION_ID || interaction.application_id;
  const response = await fetch(`https://discord.com/api/v10/webhooks/${app}/${interaction.token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(`Discord interaction follow-up failed: HTTP ${response.status} ${(await response.text()).slice(0,300)}`);
}
async function setting(env, key, fallback = "") {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  return row?.value ?? fallback;
}
async function processModal(env, interaction) {
  const values = (interaction.data?.components || []).flatMap(row => row.components || []);
  const roblox = String(values.find(x => x.custom_id === "roblox_username")?.value || "").trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(roblox)) return followup(env, interaction, { content: "Username Roblox tidak valid. Gunakan 3-20 karakter huruf, angka, atau underscore." });
  const parent = await setting(env, "ticket_channel_id");
  if (!/^\d{15,22}$/.test(parent)) return followup(env, interaction, { content: "Channel tiket belum dikonfigurasi oleh admin." });
  const products = await env.DB.prepare("SELECT id,name,price_idr,stock FROM products WHERE active=1 AND stock>0 ORDER BY name LIMIT 25").all();
  if (!products.results.length) return followup(env, interaction, { content: "Tidak ada produk tersedia" });
  const user = interaction.member?.user || interaction.user || {};
  const thread = await discordApi(`/channels/${parent}/threads`, env.DISCORD_BOT_TOKEN, {
    method: "POST", body: JSON.stringify({ name: `tiket-${String(user.username || "buyer").slice(0,60)}`, type: 12, invitable: false, auto_archive_duration: 1440 })
  });
  await discordApi(`/channels/${thread.id}/thread-members/${user.id}`, env.DISCORD_BOT_TOKEN, { method: "PUT", body: "{}" });
  await env.DB.prepare("INSERT INTO purchase_sessions(ticket_channel_id,buyer_id,buyer_name,roblox_username) VALUES(?,?,?,?)")
    .bind(thread.id,user.id,String(user.username || user.global_name || "Discord User").slice(0,100),roblox).run();
  const welcome = await env.DB.prepare("SELECT content FROM text_templates WHERE template_key='ticket_welcome'").first();
  const welcomeText = template(welcome?.content || "Halo {user}, selamat datang di tiket pembelian {server}.", {user:`<@${user.id}>`,server:interaction.guild_id||"",product:"",price:"",order_id:"",roblox_username:roblox});
  await discordApi(`/channels/${thread.id}/messages`, env.DISCORD_BOT_TOKEN, {
    method: "POST",
    body: JSON.stringify({
      content: `${welcomeText}\nPilih produk yang ingin dibeli.`.slice(0,1900),
      components: [{ type: 1, components: [{ type: 3, custom_id: "purchase_product_select", placeholder: "Pilih produk", min_values: 1, max_values: 1, options: products.results.map(p => ({ label: p.name.slice(0,100), description: `${rupiah(p.price_idr)} · Stok ${p.stock}`.slice(0,100), value: String(p.id) })) }] }]
    })
  });
  await followup(env, interaction, { content: `Tiket privat berhasil dibuat: <#${thread.id}>. Lanjutkan pemilihan produk di sana.` });
}
async function processSelect(env, interaction) {
  const user = interaction.member?.user || interaction.user || {};
  const channelId = interaction.channel_id;
  const session = await env.DB.prepare("SELECT * FROM purchase_sessions WHERE ticket_channel_id=? AND buyer_id=?").bind(channelId,user.id).first();
  if (!session) return followup(env, interaction, { content: "Sesi tiket tidak ditemukan atau tiket ini bukan milikmu." });
  const productId = Number(interaction.data?.values?.[0]);
  if (!Number.isSafeInteger(productId)) return followup(env, interaction, { content: "Pilihan produk tidak valid." });
  const product = await env.DB.prepare("SELECT id,name,price_idr,stock,active FROM products WHERE id=?").bind(productId).first();
  if (!product || !product.active || product.stock < 1) return followup(env, interaction, { content: "Produk tidak tersedia atau stok habis. Silakan pilih produk lain." });
  const orderId = crypto.randomUUID().replaceAll("-","").slice(0,16).toUpperCase();
  await env.DB.prepare("INSERT INTO purchase_orders(id,buyer_id,buyer_name,roblox_username,product_id,product_name,quantity,unit_price_idr,total_idr,status,ticket_channel_id) VALUES(?,?,?,?,?,?,1,?,?, 'pending_payment',?)")
    .bind(orderId,session.buyer_id,session.buyer_name,session.roblox_username,product.id,product.name,product.price_idr,product.price_idr,channelId).run();
  const instructions = await setting(env,"payment_instructions","Silakan lakukan pembayaran sesuai instruksi admin toko.");
  const tpl = await env.DB.prepare("SELECT content FROM text_templates WHERE template_key='payment_prompt'").first();
  const text = template(tpl?.content || "Hai {user}, silakan bayar {price} untuk {product}. Upload bukti pembayaran di thread ini lalu tekan tombol Kirim Bukti.", {
    user: `<@${session.buyer_id}>`, server: interaction.guild_id || "", product: product.name, price: rupiah(product.price_idr), order_id: orderId, roblox_username: session.roblox_username
  });
  await discordApi(`/channels/${channelId}/messages`,env.DISCORD_BOT_TOKEN,{
    method:"POST",
    body:JSON.stringify({content:("Pesanan #"+orderId+" dibuat.\n"+text+"\n\nInstruksi pembayaran:\n"+instructions).slice(0,1900),components:[{type:1,components:[{type:2,style:3,label:"Kirim Bukti Pembayaran",custom_id:"purchase_proof:"+orderId}]}]})
  });
  await followup(env,interaction,{content:`Produk ${product.name} dipilih. Silakan ikuti instruksi pembayaran di tiket.`});
}
async function processProof(env, interaction, orderId) {
  const user = interaction.member?.user || interaction.user || {};
  const order = await env.DB.prepare("SELECT * FROM purchase_orders WHERE id=? AND buyer_id=?").bind(orderId,user.id).first();
  if (!order) return followup(env,interaction,{content:"Pesanan tidak ditemukan atau bukan milikmu."});
  if (order.status !== "pending_payment") return followup(env,interaction,{content:"Pesanan ini sudah mengirim bukti atau sudah diproses."});
  const messages = await discordApi(`/channels/${order.ticket_channel_id}/messages?limit=100`,env.DISCORD_BOT_TOKEN);
  const isImageAttachment = a => {
    const type = String(a.content_type || "").toLowerCase().split(";")[0].trim();
    const filename = String(a.filename || "").toLowerCase();
    const urls = [a.url, a.proxy_url].filter(Boolean).join(" ");
    return type.startsWith("image/") ||
      /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(filename) ||
      /\.(png|jpe?g|webp|gif|bmp|heic|heif)(?:[?#\s]|$)/i.test(urls);
  };
  // A private purchase thread is already bound to this buyer's order. Do not rely
  // on author matching here: Discord may return partial member data for thread messages.
  const imageFromMessage = m => {
    const direct = (m.attachments || []).find(isImageAttachment);
    if (direct) return direct;
    // Discord may expose pasted image links as embed image/thumbnail instead of attachments.
    const embedded = (m.embeds || []).flatMap(e => [e.image?.url, e.thumbnail?.url]).filter(Boolean)
      .find(url => /\.(png|jpe?g|webp|gif|bmp|heic|heif)(?:[?#]|$)/i.test(url));
    if (embedded) return { url: embedded, filename: "embedded-image", content_type: "image/*" };
    const linked = String(m.content || "").match(/https?:\/\/[^\s<>]+\.(?:png|jpe?g|webp|gif|bmp|heic|heif)(?:\?[^\s<>]*)?/i)?.[0];
    if (linked) return { url: linked, filename: "linked-image", content_type: "image/*" };
    return null;
  };
  const proofMessages = (Array.isArray(messages) ? messages : []).filter(m => imageFromMessage(m));
  const proofMessage = proofMessages.find(m => String(m.author?.id || "") === String(order.buyer_id)) || proofMessages[0];
  const attachment = proofMessage ? imageFromMessage(proofMessage) : null;
  if (!attachment) {
    console.warn("Payment proof attachment not found", {
      orderId,
      channelId: order.ticket_channel_id,
      messageCount: Array.isArray(messages) ? messages.length : -1,
      buyerId: String(order.buyer_id),
      messagesWithAttachments: (Array.isArray(messages) ? messages : []).filter(m => (m.attachments || []).length).map(m => ({
        authorId: String(m.author?.id || ""),
        attachmentCount: m.attachments.length,
        embedCount: (m.embeds || []).length,
        contentLength: String(m.content || "").length,
        embeds: (m.embeds || []).map(e => ({ hasImage: Boolean(e.image?.url), hasThumbnail: Boolean(e.thumbnail?.url), type: String(e.type || "") })),
        attachments: m.attachments.map(a => ({
          filename: String(a.filename || "").slice(0,120),
          contentType: String(a.content_type || "").slice(0,80)
        }))
      }))
    });
    return followup(env,interaction,{content:"Bukti gambar belum terbaca oleh bot. Pastikan gambar dikirim sebagai lampiran langsung di thread tiket ini, bukan sebagai link. Jika sudah, coba tekan tombol sekali lagi."});
  }
  const buyerChannel = await setting(env,"buyer_list_channel_id");
  if (!/^\d{15,22}$/.test(buyerChannel)) return followup(env,interaction,{content:"Buyer List Channel belum dikonfigurasi admin. Hubungi admin toko."});
  const submitted = await env.DB.prepare("UPDATE purchase_orders SET status='proof_submitted',proof_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending_payment'").bind(attachment.url,orderId).run();
  if (Number(submitted.meta?.changes || 0)!==1) return followup(env,interaction,{content:"Bukti pesanan ini sudah dikirim sebelumnya."});
  const payload = {
    embeds:[{title:`Bukti Pembayaran #${orderId}`,color:0x5865F2,fields:[
      {name:"Pembeli",value:`${order.buyer_name} (<@${order.buyer_id}>)`,inline:true},
      {name:"Username Roblox",value:order.roblox_username,inline:true},
      {name:"Produk",value:order.product_name,inline:true},
      {name:"Total",value:rupiah(order.total_idr),inline:true},
      {name:"Waktu",value:new Date().toISOString(),inline:true}
    ],image:{url:attachment.url}}],
    components:[{type:1,components:[{type:2,style:3,label:"Done · Pesanan selesai",custom_id:`purchase_done:${orderId}`}]}],
    allowed_mentions:{parse:[]}
  };
  await discordApi(`/channels/${buyerChannel}/messages`,env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify(payload)});
  const received = await env.DB.prepare("SELECT content FROM text_templates WHERE template_key='order_received'").first();
  const receivedText = template(received?.content || "Pesanan {order_id} dari {user} sudah diterima.",{user:`<@${order.buyer_id}>`,server:interaction.guild_id||"",product:order.product_name,price:rupiah(order.total_idr),order_id:orderId,roblox_username:order.roblox_username});
  await discordApi(`/channels/${order.ticket_channel_id}/messages`,env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({content:receivedText,allowed_mentions:{parse:[]}})});
  await followup(env,interaction,{content:"Bukti pembayaran berhasil dikirim ke admin. Tunggu verifikasi."});
}
async function processDone(env, interaction, orderId) {
  const user = interaction.member?.user || interaction.user || {};
  const admin = await env.DB.prepare("SELECT discord_id FROM store_admins WHERE discord_id=?").bind(user.id).first();
  const envAdmins = (env.ADMIN_DISCORD_IDS || "").split(",").map(x=>x.trim()).filter(Boolean);
  if (!admin && !envAdmins.includes(user.id)) return followup(env,interaction,{content:"Gagal. Kamu tidak memiliki izin untuk menggunakan tombol ini."});
  const order = await env.DB.prepare("SELECT * FROM purchase_orders WHERE id=?").bind(orderId).first();
  if (!order) return followup(env,interaction,{content:"Pesanan tidak ditemukan."});
  if (order.status !== "proof_submitted") return followup(env,interaction,{content:"Pesanan ini sudah diproses atau belum memiliki bukti pembayaran."});
  const result = await env.DB.batch([
    env.DB.prepare("UPDATE products SET stock=stock-1 WHERE id=? AND active=1 AND stock>=1 AND EXISTS(SELECT 1 FROM purchase_orders WHERE id=? AND status='proof_submitted') AND NOT EXISTS(SELECT 1 FROM transactions WHERE order_id=?)").bind(order.product_id,orderId,orderId),
    env.DB.prepare("INSERT INTO transactions(buyer_id,buyer_name,product_id,product_name,quantity,amount_idr,status,staff_id,note,roblox_username,proof_url,ticket_channel_id,completed_by,completed_at,order_id) SELECT buyer_id,buyer_name,product_id,product_name,quantity,total_idr,'completed',?,?,roblox_username,proof_url,ticket_channel_id,?,CURRENT_TIMESTAMP,id FROM purchase_orders WHERE id=? AND status='proof_submitted' AND changes()=1")
      .bind(user.id,`Order ${orderId}`,user.id,orderId),
    env.DB.prepare("UPDATE purchase_orders SET status='completed',completed_by=?,completed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP,transaction_id=(SELECT id FROM transactions WHERE order_id=?) WHERE id=? AND status='proof_submitted' AND EXISTS(SELECT 1 FROM transactions WHERE order_id=?)")
      .bind(user.id,orderId,orderId,orderId)
  ]);
  if (Number(result[0]?.meta?.changes || 0)!==1 || Number(result[1]?.meta?.changes || 0)!==1 || Number(result[2]?.meta?.changes || 0)!==1) return followup(env,interaction,{content:"Stok tidak cukup atau pesanan sudah diproses. Tidak ada stok yang dikurangi."});
  const doneTpl = await env.DB.prepare("SELECT content FROM text_templates WHERE template_key='order_done'").first();
  const doneText = template(doneTpl?.content || "Pembelian berhasil diproses. Username Roblox: {roblox_username}. Produk: {product}. Terima kasih, {user}.",{
    user:`<@${order.buyer_id}>`,server:interaction.guild_id||"",product:order.product_name,price:rupiah(order.total_idr),order_id:orderId,roblox_username:order.roblox_username
  });
  await discordApi(`/channels/${order.ticket_channel_id}/messages`,env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({content:doneText.slice(0,1900),allowed_mentions:{parse:[]}})});
  await followup(env,interaction,{content:`Pesanan #${orderId} selesai. Stok berkurang dan transaksi tercatat.`});
}
export function purchaseModalResponse() {
  return {type:9,data:{custom_id:"purchase_roblox_modal",title:"Data Pembelian",components:[{type:1,components:[{type:4,custom_id:"roblox_username",label:"Username Roblox",style:1,min_length:3,max_length:20,required:true,placeholder:"Masukkan username Roblox"}]}]}};
}
export function handlePurchaseInteraction(env, interaction, ctx) {
  const type = interaction.type;
  const customId = interaction.data?.custom_id || "";
  if (type === 5 && customId === "purchase_roblox_modal") {
    ctx.waitUntil(processModal(env,interaction).catch(async e=>{console.error("Purchase modal failed",e);await followup(env,interaction,{content:"Gagal membuat tiket. Pastikan konfigurasi channel dan izin bot sudah benar."}).catch(()=>{});}));
    return Response.json({type:5,data:{flags:64}});
  }
  if (type === 3 && customId === "purchase_product_select") {
    ctx.waitUntil(processSelect(env,interaction).catch(async e=>{console.error("Purchase selection failed",e);await followup(env,interaction,{content:"Gagal memproses pilihan produk. Coba ulangi atau hubungi admin."}).catch(()=>{});}));
    return Response.json({type:5,data:{flags:64}});
  }
  if (type === 3 && customId.startsWith("purchase_proof:")) {
    const id=customId.split(":")[1];
    ctx.waitUntil(processProof(env,interaction,id).catch(async e=>{console.error("Purchase proof failed",e);await followup(env,interaction,{content:"Gagal mengirim bukti pembayaran. Hubungi admin."}).catch(()=>{});}));
    return Response.json({type:5,data:{flags:64}});
  }
  if (type === 3 && customId.startsWith("purchase_done:")) {
    const id=customId.split(":")[1];
    ctx.waitUntil(processDone(env,interaction,id).catch(async e=>{console.error("Purchase completion failed",e);await followup(env,interaction,{content:"Gagal menyelesaikan pesanan. Hubungi owner."}).catch(()=>{});}));
    return Response.json({type:5,data:{flags:64}});
  }
  return null;
}
