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
function proofUploadModal(orderId) {
  return {
    type: 9,
    data: {
      custom_id: `purchase_proof_modal:${orderId}`,
      title: "Upload Bukti Pembayaran",
      components: [{
        type: 18,
        label: "Pilih gambar bukti pembayaran",
        description: "Pilih gambar dari galeri HP atau file di komputer. Format gambar seperti PNG, JPG, atau WEBP.",
        component: {
          type: 19,
          custom_id: "payment_proof_file",
          min_values: 1,
          max_values: 1,
          required: true,
          file_types: ["image"]
        }
      }]
    }
  };
}
async function processProofUpload(env, interaction, orderId) {
  const user = interaction.member?.user || interaction.user || {};
  const order = await env.DB.prepare("SELECT * FROM purchase_orders WHERE id=? AND buyer_id=?").bind(orderId,user.id).first();
  if (!order) return followup(env,interaction,{content:"Pesanan tidak ditemukan atau bukan milikmu."});
  if (order.status !== "pending_payment") return followup(env,interaction,{content:"Pesanan ini sudah mengirim bukti atau sudah diproses."});

  const rows = interaction.data?.components || [];
  const upload = rows.flatMap(row => row.component ? [row.component] : (row.components || []))
    .find(component => component.custom_id === "payment_proof_file");
  const attachmentIds = Array.isArray(upload?.values) ? upload.values : [];
  const attachment = attachmentIds.map(id => interaction.data?.resolved?.attachments?.[id]).find(Boolean);
  const contentType = String(attachment?.content_type || "").toLowerCase().split(";")[0].trim();
  const filename = String(attachment?.filename || "payment-proof").replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,100);
  if (!attachment?.url || !contentType.startsWith("image/")) {
    return followup(env,interaction,{content:"File tidak terbaca sebagai gambar. Buka tombol upload lalu pilih gambar PNG, JPG, atau WEBP."});
  }
  if (Number(attachment.size || 0) > 10 * 1024 * 1024) {
    return followup(env,interaction,{content:"Ukuran gambar terlalu besar untuk diproses. Gunakan gambar maksimal 10 MB."});
  }

  const buyerChannel = await setting(env,"buyer_list_channel_id");
  if (!/^\d{15,22}$/.test(buyerChannel)) return followup(env,interaction,{content:"Buyer List Channel belum dikonfigurasi admin. Hubungi admin toko."});

  const reserved = await env.DB.prepare("UPDATE purchase_orders SET status='proof_submitted',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending_payment'").bind(orderId).run();
  if (Number(reserved.meta?.changes || 0)!==1) return followup(env,interaction,{content:"Bukti pesanan ini sudah dikirim atau sedang diproses."});

  let buyerMessagePosted = false;
  let proofUrlSaved = false;
  try {
    const source = await fetch(attachment.url);
    if (!source.ok) throw new Error(`Discord upload download failed: HTTP ${source.status}`);
    const bytes = await source.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > 10 * 1024 * 1024) throw new Error("Uploaded image is empty or exceeds 10 MB.");
    const imageBlob = new Blob([bytes],{type:contentType});
    const payload = {
      embeds:[{title:`Bukti Pembayaran #${orderId}`,color:0x5865F2,fields:[
        {name:"Pembeli",value:`${order.buyer_name} (<@${order.buyer_id}>)`,inline:true},
        {name:"Username Roblox",value:order.roblox_username,inline:true},
        {name:"Produk",value:order.product_name,inline:true},
        {name:"Total",value:rupiah(order.total_idr),inline:true},
        {name:"Waktu",value:new Date().toISOString(),inline:true}
      ],image:{url:`attachment://${filename}`}}],
      components:[{type:1,components:[{type:2,style:3,label:"Done · Pesanan selesai",custom_id:`purchase_done:${orderId}`}]}],
      allowed_mentions:{parse:[]}
    };
    const form = new FormData();
    form.append("payload_json",JSON.stringify(payload));
    form.append("files[0]",imageBlob,filename);
    const response = await fetch(`https://discord.com/api/v10/channels/${buyerChannel}/messages`,{
      method:"POST",
      headers:{Authorization:`Bot ${env.DISCORD_BOT_TOKEN}`},
      body:form
    });
    const responseText = await response.text();
    if (!response.ok) throw new Error(`Discord Buyer List upload failed: HTTP ${response.status} ${responseText.slice(0,300)}`);
    const posted = JSON.parse(responseText);
    buyerMessagePosted = true;

    let uploadedImage = posted.attachments?.find(file => file && (file.url || file.proxy_url));
    let proofUrl = uploadedImage?.url || uploadedImage?.proxy_url ||
      posted.embeds?.find(embed => embed.title === `Bukti Pembayaran #${orderId}`)?.image?.url;

    // Discord may omit attachment details from the initial response. Fetch the
    // created message directly before treating URL persistence as a failure.
    if (!proofUrl && posted.id) {
      const confirmed = await discordApi(`/channels/${buyerChannel}/messages/${posted.id}`,env.DISCORD_BOT_TOKEN);
      uploadedImage = confirmed.attachments?.find(file => file && (file.url || file.proxy_url));
      proofUrl = uploadedImage?.url || uploadedImage?.proxy_url ||
        confirmed.embeds?.find(embed => embed.title === `Bukti Pembayaran #${orderId}`)?.image?.url;
    }

    if (proofUrl && /^https?:\/\//i.test(proofUrl)) {
      const saved = await env.DB.prepare("UPDATE purchase_orders SET proof_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted'")
        .bind(proofUrl,orderId).run();
      if (Number(saved.meta?.changes || 0) === 1) {
        proofUrlSaved = true;
      } else {
        const latest = await env.DB.prepare("SELECT proof_url FROM purchase_orders WHERE id=?").bind(orderId).first();
        proofUrlSaved = Boolean(latest?.proof_url);
      }
    }
    if (!proofUrlSaved) {
      // Recover by the exact order embed if the first attachment response was incomplete.
      await recoverProofUrl(env,{...order, id:orderId, proof_url:""});
      proofUrlSaved = true;
    }
    if (!proofUrlSaved) throw new Error("Bukti sudah masuk Buyer List, tetapi URL belum tersimpan.");
  } catch (error) {
    if (!buyerMessagePosted) {
      await env.DB.prepare("UPDATE purchase_orders SET status='pending_payment',proof_url=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted'").bind(orderId).run().catch(()=>{});
      throw error;
    }
    // Once Discord accepted the proof message, never roll the order back or tell
    // the buyer to upload again. Keep proof_submitted so an admin can recover it.
    console.error("Proof delivered to Buyer List; URL persistence needs recovery",{orderId,message:String(error?.message||error)});
    await recoverProofUrl(env,{...order,id:orderId,proof_url:""}).then(()=>{proofUrlSaved=true;}).catch(recoveryError=>{
      console.error("Proof URL recovery deferred",{orderId,message:String(recoveryError?.message||recoveryError)});
    });
  }

  // Upload and persistence have succeeded. Notifications are best-effort:
  // a closed/archived ticket must not roll back an already delivered proof.
  try {
    const received = await env.DB.prepare("SELECT content FROM text_templates WHERE template_key='order_received'").first();
    const receivedText = template(received?.content || "Pesanan {order_id} dari {user} sudah diterima.",{
      user:`<@${order.buyer_id}>`,server:interaction.guild_id||"",product:order.product_name,price:rupiah(order.total_idr),order_id:orderId,roblox_username:order.roblox_username
    });
    await discordApi(`/channels/${order.ticket_channel_id}/messages`,env.DISCORD_BOT_TOKEN,{
      method:"POST",body:JSON.stringify({content:receivedText,allowed_mentions:{parse:[]}})
    });
  } catch (notificationError) {
    console.error("Proof uploaded but ticket notification failed",{orderId,message:String(notificationError?.message||notificationError)});
  }
  await followup(env,interaction,{content:"Bukti pembayaran berhasil diunggah dan dikirim ke Buyer List. Tunggu verifikasi admin."}).catch(error=>{
    console.error("Proof uploaded but interaction follow-up failed",{orderId,message:String(error?.message||error)});
  });
}
async function recoverProofUrl(env, order) {
  if (order.proof_url) return order.proof_url;
  const buyerChannel = await setting(env,"buyer_list_channel_id");
  if (!/^\d{15,22}$/.test(buyerChannel)) throw new Error("Buyer List Channel belum dikonfigurasi.");
  const messages = await discordApi(`/channels/${buyerChannel}/messages?limit=100`,env.DISCORD_BOT_TOKEN);
  const title = `Bukti Pembayaran #${order.id}`;
  const message = (messages || []).find(item => (item.embeds || []).some(embed => embed.title === title));
  if (!message) throw new Error("Bukti pembayaran tidak ditemukan di Buyer List. Transaksi belum diselesaikan.");
  const attachment = (message.attachments || []).find(file => file.url || file.proxy_url);
  const proofUrl = attachment?.url || attachment?.proxy_url ||
    (message.embeds || []).find(embed => embed.title === title)?.image?.url;
  if (!proofUrl || !/^https?:\/\//i.test(proofUrl)) throw new Error("URL gambar bukti tidak ditemukan pada pesan Buyer List.");
  const saved = await env.DB.prepare("UPDATE purchase_orders SET proof_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted' AND (proof_url IS NULL OR proof_url='')")
    .bind(proofUrl,order.id).run();
  if (Number(saved.meta?.changes || 0) !== 1) {
    const latest = await env.DB.prepare("SELECT proof_url FROM purchase_orders WHERE id=?").bind(order.id).first();
    if (!latest?.proof_url) throw new Error("Gagal menyimpan URL bukti pembayaran ke database.");
    return latest.proof_url;
  }
  return proofUrl;
}
async function processDone(env, interaction, orderId) {
  const user = interaction.member?.user || interaction.user || {};
  const admin = await env.DB.prepare("SELECT discord_id FROM store_admins WHERE discord_id=?").bind(user.id).first();
  const envAdmins = (env.ADMIN_DISCORD_IDS || "").split(",").map(x=>x.trim()).filter(Boolean);
  if (!admin && !envAdmins.includes(user.id)) return followup(env,interaction,{content:"Gagal. Kamu tidak memiliki izin untuk menggunakan tombol ini."});
  const order = await env.DB.prepare("SELECT * FROM purchase_orders WHERE id=?").bind(orderId).first();
  if (!order) return followup(env,interaction,{content:"Pesanan tidak ditemukan."});
  if (order.status !== "proof_submitted") return followup(env,interaction,{content:"Pesanan ini sudah diproses atau belum memiliki bukti pembayaran."});
  try {
    order.proof_url = await recoverProofUrl(env,order);
  } catch (proofError) {
    console.error("Cannot complete order without a persisted proof URL",{orderId,message:String(proofError?.message||proofError)});
    return followup(env,interaction,{content:"Transaksi belum diselesaikan karena URL bukti pembayaran belum tersimpan. Bukti tetap ada di Buyer List. Hubungi owner untuk sinkronisasi."});
  }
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
  let dmSent = false;
  let threadMessageSent = false;
  let ticketDeleted = false;

  // Send the completion notice to the buyer's personal Discord DM.
  try {
    const dm = await discordApi("/users/@me/channels",env.DISCORD_BOT_TOKEN,{
      method:"POST",
      body:JSON.stringify({recipient_id:order.buyer_id})
    });
    await discordApi(`/channels/${dm.id}/messages`,env.DISCORD_BOT_TOKEN,{
      method:"POST",
      body:JSON.stringify({content:doneText.slice(0,1900),allowed_mentions:{parse:[]}})
    });
    dmSent = true;
  } catch (dmError) {
    console.error("Order completed but buyer DM could not be delivered",{
      orderId,
      buyerId:order.buyer_id,
      message:String(dmError?.message||dmError)
    });
  }

  // Keep the same completion notice in the private ticket before removing it.
  try {
    await discordApi(`/channels/${order.ticket_channel_id}/messages`,env.DISCORD_BOT_TOKEN,{
      method:"POST",
      body:JSON.stringify({content:doneText.slice(0,1900),allowed_mentions:{parse:[]}})
    });
    threadMessageSent = true;
  } catch (threadError) {
    console.error("Order completed but ticket completion message failed",{
      orderId,
      ticketChannelId:order.ticket_channel_id,
      message:String(threadError?.message||threadError)
    });
  }

  // A completed private ticket must not remain accessible after the notice is sent.
  try {
    await discordApi(`/channels/${order.ticket_channel_id}`,env.DISCORD_BOT_TOKEN,{method:"DELETE"});
    ticketDeleted = true;
  } catch (deleteError) {
    console.error("Order completed but private ticket deletion failed",{
      orderId,
      ticketChannelId:order.ticket_channel_id,
      message:String(deleteError?.message||deleteError)
    });
  }

  const deliveryStatus = [
    dmSent ? "DM terkirim" : "DM gagal dikirim (kemungkinan DM pembeli tertutup)",
    threadMessageSent ? "pesan tiket terkirim" : "pesan tiket gagal dikirim",
    ticketDeleted ? "tiket privat dihapus" : "tiket privat gagal dihapus"
  ].join(". ");
  await followup(env,interaction,{
    content:`Pesanan #${orderId} selesai. Stok berkurang dan transaksi tercatat. ${deliveryStatus}.`
  });
}
export function purchaseModalResponse() {
  return {type:9,data:{custom_id:"purchase_roblox_modal",title:"Data Pembelian",components:[{type:1,components:[{type:4,custom_id:"roblox_username",label:"Username Roblox",style:1,min_length:3,max_length:20,required:true,placeholder:"Masukkan username Roblox"}]}]}};
}
export async function handlePurchaseInteraction(env, interaction, ctx) {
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
    const user = interaction.member?.user || interaction.user || {};
    const order = await env.DB.prepare("SELECT id,buyer_id,status FROM purchase_orders WHERE id=?").bind(id).first();
    if (!order || String(order.buyer_id)!==String(user.id)) return Response.json(componentResponse("Pesanan tidak ditemukan atau bukan milikmu."));
    if (order.status !== "pending_payment") return Response.json(componentResponse("Pesanan ini sudah mengirim bukti atau sudah diproses."));
    return Response.json(proofUploadModal(id));
  }
  if (type === 5 && customId.startsWith("purchase_proof_modal:")) {
    const id=customId.slice("purchase_proof_modal:".length);
    ctx.waitUntil(processProofUpload(env,interaction,id).catch(async e=>{
      console.error("Purchase proof modal upload failed",{orderId:id,message:String(e?.message||e)});
      await followup(env,interaction,{content:"Gagal mengunggah bukti pembayaran. Coba ulangi sekali lagi atau hubungi admin."}).catch(()=>{});
    }));
    return Response.json({type:5,data:{flags:64}});
  }
  if (type === 3 && customId.startsWith("purchase_done:")) {
    const id=customId.split(":")[1];
    ctx.waitUntil(processDone(env,interaction,id).catch(async e=>{console.error("Purchase completion failed",e);await followup(env,interaction,{content:"Gagal menyelesaikan pesanan. Hubungi owner."}).catch(()=>{});}));
    return Response.json({type:5,data:{flags:64}});
  }
  return null;
}
