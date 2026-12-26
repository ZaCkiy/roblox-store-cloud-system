import { discordApi } from "./discord.js";
import { rupiah } from "./store.js";

function template(text, values) {
  return String(text || "").replace(/\{(user|server|product|price|order_id|roblox_username)\}/g, (_, key) => String(values[key] ?? ""));
}
function calculateFinalPrice(basePrice, productDiscountPercent=0, codeDiscountPercent=0) {
  const base=Math.max(0,Number(basePrice)||0);
  const afterProduct=Math.round(base*(1-(Number(productDiscountPercent)||0)/100));
  const total=Math.max(0,Math.round(afterProduct*(1-(Number(codeDiscountPercent)||0)/100)));
  return {base,afterProduct,total,productDiscount:base-afterProduct,codeDiscount:afterProduct-total};
}
function orderPriceFields(order) {
  const fields=[{name:"Harga awal",value:rupiah(order.unit_price_idr),inline:true}];
  if(Number(order.product_discount_idr||0)>0) fields.push({name:"Diskon produk",value:"-"+rupiah(order.product_discount_idr)+" ("+Number(order.product_discount_percent||0)+"%)",inline:true});
  if(Number(order.code_discount_idr||0)>0) fields.push({name:"Diskon kode "+String(order.discount_code||""),value:"-"+rupiah(order.code_discount_idr)+" ("+Number(order.code_discount_percent||0)+"%)",inline:true});
  fields.push({name:"Total bayar",value:rupiah(order.total_idr),inline:true});
  return fields;
}
function orderPriceText(order) {
  return orderPriceFields(order).map(field=>field.name+": "+field.value).join("\\n");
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
async function validDiscountCode(env, rawCode) {
  const code=String(rawCode||"").trim().toUpperCase();
  if(!code) return {ok:true,code:"",percent:0};
  const row=await env.DB.prepare("SELECT * FROM discount_codes WHERE code=? COLLATE NOCASE AND active=1").bind(code).first();
  if(!row) return {ok:false,error:"Kode diskon tidak ditemukan atau sudah dinonaktifkan."};
  const now=Date.now();
  if(row.starts_at && new Date(row.starts_at).getTime()>now) return {ok:false,error:"Kode diskon belum memasuki masa berlaku."};
  if(row.expires_at && new Date(row.expires_at).getTime()<=now) return {ok:false,error:"Masa berlaku kode diskon sudah berakhir."};
  if(row.max_uses!==null && Number(row.used_count)>=Number(row.max_uses)) return {ok:false,error:"Batas penggunaan kode diskon sudah tercapai."};
  return {ok:true,code:row.code,percent:Number(row.discount_percent),id:Number(row.id)};
}
async function showProductPicker(env, channelId, session, notice="") {
  if (session.discount_code) {
    const currentCoupon = await validDiscountCode(env, session.discount_code);
    if (!currentCoupon.ok) {
      await env.DB.prepare("UPDATE purchase_sessions SET discount_code='',discount_percent=0 WHERE ticket_channel_id=? AND buyer_id=?")
        .bind(channelId, session.buyer_id).run();
      session = { ...session, discount_code:"", discount_percent:0 };
      notice = (notice ? notice + "\n\n" : "") + currentCoupon.error + " Promo dihapus dari sesi. Harga kembali normal.";
    } else {
      session = { ...session, discount_code:currentCoupon.code, discount_percent:currentCoupon.percent };
    }
  }
  const productQuery=session.discount_code
    ? "SELECT p.id,p.name,p.price_idr,p.stock,p.discount_percent FROM products p WHERE p.active=1 AND p.stock>0 AND (NOT EXISTS(SELECT 1 FROM discount_code_products d JOIN discount_codes c ON c.id=d.code_id WHERE c.code=? COLLATE NOCASE AND c.active=1) OR EXISTS(SELECT 1 FROM discount_code_products d JOIN discount_codes c ON c.id=d.code_id WHERE c.code=? COLLATE NOCASE AND c.active=1 AND d.product_id=p.id)) ORDER BY p.name LIMIT 25"
    : "SELECT id,name,price_idr,stock,discount_percent FROM products WHERE active=1 AND stock>0 ORDER BY name LIMIT 25";
  const products=session.discount_code
    ? await env.DB.prepare(productQuery).bind(session.discount_code,session.discount_code).all()
    : await env.DB.prepare(productQuery).all();
  if(!products.results.length) {
    await discordApi("/channels/"+channelId+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({content:"Tidak ada produk tersedia saat ini."})});
    return;
  }
  const productRows=products.results.map(p=>{
    const {total:finalPrice}=calculateFinalPrice(p.price_idr,p.discount_percent,session.discount_percent);
    const price=rupiah(finalPrice).replace(/[^0-9.,]/g,"");
    return {name:String(p.name||"Produk").replace(/[\r\n]/g," ").slice(0,28),price,stock:String(p.stock)};
  });
  const nameWidth=Math.max(7,...productRows.map(row=>row.name.length));
  const priceWidth=Math.max(5,...productRows.map(row=>row.price.length));
  const stockWidth=Math.max(4,...productRows.map(row=>row.stock.length));
  const lines=[
    "PRODUK".padEnd(nameWidth)+"   "+"HARGA".padStart(priceWidth)+"   "+"STOK".padStart(stockWidth),
    ...productRows.map(row=>row.name.padEnd(nameWidth)+"   "+row.price.padStart(priceWidth)+"   "+row.stock.padStart(stockWidth))
  ].join("\n");
  const intro=notice || (session.discount_code ? "Kode **"+session.discount_code+"** aktif. Diskon kode "+session.discount_percent+"% diterapkan setelah diskon produk.\n\n" : "Pilih produk yang ingin dibeli. Kode diskon tidak digunakan.\n\n");
  const options=products.results.map(p=>{
    const {total:finalPrice}=calculateFinalPrice(p.price_idr,p.discount_percent,session.discount_percent);
    return {label:p.name.slice(0,100),description:(rupiah(finalPrice)+" · Stok "+p.stock).slice(0,100),value:String(p.id)};
  });
  await discordApi("/channels/"+channelId+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({content:(intro+"\n```"+lines+"```").slice(0,1900),components:[{type:1,components:[{type:3,custom_id:"purchase_product_select",placeholder:"Pilih produk",min_values:1,max_values:1,options}]}]})});
}
async function processModal(env, interaction) {
  const values=(interaction.data?.components||[]).flatMap(row=>row.components||[]);
  const roblox=String(values.find(x=>x.custom_id==="roblox_username")?.value||"").trim();
  if(!/^[A-Za-z0-9_]{3,20}$/.test(roblox)) return followup(env,interaction,{content:"Username Roblox tidak valid. Gunakan 3-20 karakter huruf, angka, atau underscore."});
  const parent=await setting(env,"ticket_channel_id");
  if(!/^\d{15,22}$/.test(parent)) return followup(env,interaction,{content:"Channel tiket belum dikonfigurasi oleh admin."});
  const user=interaction.member?.user||interaction.user||{};
  const thread=await discordApi("/channels/"+parent+"/threads",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({name:"tiket-"+String(user.username||"buyer").slice(0,60),type:12,invitable:false,auto_archive_duration:1440})});
  await discordApi("/channels/"+thread.id+"/thread-members/"+user.id,env.DISCORD_BOT_TOKEN,{method:"PUT",body:"{}"});
  await env.DB.prepare("INSERT INTO purchase_sessions(ticket_channel_id,buyer_id,buyer_name,roblox_username) VALUES(?,?,?,?)").bind(thread.id,user.id,String(user.username||user.global_name||"Discord User").slice(0,100),roblox).run();
  const welcome=await env.DB.prepare("SELECT content FROM text_templates WHERE template_key='ticket_welcome'").first();
  const welcomeText=template(welcome?.content||"Halo {user}, selamat datang di tiket pembelian {server}.",{user:"<@"+user.id+">",server:interaction.guild_id||"",product:"",price:"",order_id:"",roblox_username:roblox});
  await discordApi("/channels/"+thread.id+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({content:(welcomeText+"\n\nSebelum memilih produk, masukkan kode diskon jika punya. Langkah ini opsional.").slice(0,1900),components:[{type:1,components:[{type:2,style:1,label:"Masukkan Kode Diskon",custom_id:"purchase_code_entry"},{type:2,style:2,label:"Lewati",custom_id:"purchase_code_skip"}]}]})});
  await followup(env,interaction,{content:"Tiket privat berhasil dibuat: <#"+thread.id+">. Masukkan kode diskon atau tekan Lewati di tiket."});
}
async function paymentEmoji(env,name) {
  const guildId=env.DISCORD_GUILD_ID;
  if(guildId&&env.DISCORD_BOT_TOKEN){
    try{
      const response=await fetch("https://discord.com/api/v10/guilds/"+guildId+"/emojis",{headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN}});
      if(response.ok){
        const emojis=await response.json();
        const match=(emojis||[]).find(item=>
          item.id &&
          String(item.name||"").toUpperCase()===name &&
          item.available!==false
        );
        if(match)return {id:match.id,name:match.name,animated:Boolean(match.animated)};
      }
    }catch(error){console.error("Could not resolve payment emoji",name,error);}
  }
  // Discord custom emoji are image assets. If the server emoji is unavailable,
  // use a Unicode text emoji instead of sending an invalid custom emoji object.
  return {name:name==="QRIS"?"💳":"🏦"};
}
async function processSelect(env, interaction) {
  const user=interaction.member?.user||interaction.user||{};
  const channelId=interaction.channel_id;
  const session=await env.DB.prepare("SELECT * FROM purchase_sessions WHERE ticket_channel_id=? AND buyer_id=?").bind(channelId,user.id).first();
  if(!session) return followup(env,interaction,{content:"Sesi tiket tidak ditemukan atau tiket ini bukan milikmu."});
  const productId=Number(interaction.data?.values?.[0]);
  if(!Number.isSafeInteger(productId)) return followup(env,interaction,{content:"Pilihan produk tidak valid."});
  const product=await env.DB.prepare("SELECT id,name,price_idr,stock,active,discount_percent FROM products WHERE id=?").bind(productId).first();
  if(!product||!product.active||product.stock<1) return followup(env,interaction,{content:"Produk tidak tersedia atau stok habis. Silakan pilih produk lain."});
  let coupon={ok:true,code:"",percent:0};
  if(session.discount_code) {
    coupon=await validDiscountCode(env,session.discount_code);
    if(!coupon.ok) {
      await env.DB.prepare("UPDATE purchase_sessions SET discount_code='',discount_percent=0 WHERE ticket_channel_id=? AND buyer_id=?")
        .bind(channelId, session.buyer_id).run();
      await showProductPicker(env,channelId,{...session,discount_code:"",discount_percent:0},coupon.error+" Promo sudah tidak berlaku. Harga diperbarui tanpa kode.");
      return followup(env,interaction,{content:coupon.error+" Promo dihapus dari sesi. Silakan pilih ulang produk dengan harga terbaru."});
    }
    const restricted=await env.DB.prepare("SELECT 1 FROM discount_code_products WHERE code_id=? LIMIT 1").bind(coupon.id).first();
    const allowed=await env.DB.prepare("SELECT 1 FROM discount_code_products WHERE code_id=? AND product_id=?").bind(coupon.id,productId).first();
    if(restricted&&!allowed) return followup(env,interaction,{content:"Kode diskon ini tidak berlaku untuk produk yang dipilih. Pilih produk lain."});
  }
  const {base,afterProduct,total,productDiscount,codeDiscount}=calculateFinalPrice(product.price_idr,product.discount_percent,coupon.percent);
  const orderId=crypto.randomUUID().replaceAll("-","").slice(0,16).toUpperCase();
  const args=[orderId,session.buyer_id,session.buyer_name,session.roblox_username,product.id,product.name,base,total,channelId,Number(product.discount_percent||0),coupon.code,coupon.percent,productDiscount,codeDiscount];
  const sql="INSERT INTO purchase_orders(id,buyer_id,buyer_name,roblox_username,product_id,product_name,quantity,unit_price_idr,total_idr,status,ticket_channel_id,product_discount_percent,discount_code,code_discount_percent,product_discount_idr,code_discount_idr) VALUES(?,?,?,?,?,?,1,?,?,'pending_payment',?,?,?,?,?,?)";
  if(coupon.id) {
    const result=await env.DB.batch([
      env.DB.prepare("UPDATE discount_codes SET used_count=used_count+1 WHERE id=? AND active=1 AND (max_uses IS NULL OR used_count<max_uses) AND (starts_at IS NULL OR datetime(starts_at)<=datetime('now')) AND (expires_at IS NULL OR datetime(expires_at)>datetime('now'))").bind(coupon.id),
      env.DB.prepare("INSERT INTO purchase_orders(id,buyer_id,buyer_name,roblox_username,product_id,product_name,quantity,unit_price_idr,total_idr,status,ticket_channel_id,product_discount_percent,discount_code,code_discount_percent,product_discount_idr,code_discount_idr) SELECT ?,?,?,?,?,?,?,?,?,'pending_payment',?,?,?,?,?,? WHERE changes()=1").bind(...args)
    ]);
    if(Number(result[0]?.meta?.changes||0)!==1||Number(result[1]?.meta?.changes||0)!==1) return followup(env,interaction,{content:"Kode diskon mencapai batas penggunaan atau masa berlakunya habis. Masukkan kode lain atau lanjut tanpa kode."});
  } else await env.DB.prepare(sql).bind(...args).run();
  await env.DB.prepare("DELETE FROM purchase_sessions WHERE ticket_channel_id=? AND buyer_id=?").bind(channelId,session.buyer_id).run();
  const instructions=await setting(env,"payment_instructions","Silakan lakukan pembayaran sesuai instruksi admin toko.");
  const tpl=await env.DB.prepare("SELECT content FROM text_templates WHERE template_key='payment_prompt'").first();
  const breakdown="Harga awal: "+rupiah(base)+(Number(product.discount_percent||0)>0?"\nDiskon produk: -"+rupiah(productDiscount)+" ("+Number(product.discount_percent)+"%)":"")+(coupon.percent>0&&codeDiscount>0?"\nDiskon kode "+coupon.code+": -"+rupiah(codeDiscount)+" ("+coupon.percent+"%)":"")+"\n**Total bayar: "+rupiah(total)+"**";
  const text=template(tpl?.content||"Hai {user}, silakan bayar {price} untuk {product}.",{user:"**<@"+session.buyer_id+">**",server:interaction.guild_id||"",product:product.name,price:rupiah(total),order_id:orderId,roblox_username:session.roblox_username});
  const methodsIntro=template(await setting(env,"payment_methods_intro","Instruksi pembayaran. Silakan pilih metode pembayaran di bawah ini."),{user:"<@"+session.buyer_id+">",server:interaction.guild_id||"",product:product.name,price:rupiah(total),order_id:orderId,roblox_username:session.roblox_username});
  const afterPayment=template(await setting(env,"payment_after_text","Setelah membayar, upload screenshot pembayaran di thread ini."),{user:"<@"+session.buyer_id+">",server:interaction.guild_id||"",product:product.name,price:rupiah(total),order_id:orderId,roblox_username:session.roblox_username});
  const methodsRaw=await setting(env,"payment_methods_json","[]");let configuredMethods=[];try{configuredMethods=JSON.parse(methodsRaw);if(!Array.isArray(configuredMethods))configuredMethods=[];}catch{}
  const paymentButtons=[];
  if(configuredMethods.length){for(const method of configuredMethods){const rawLabel=String(method.label||method.name||"Metode");const tokenEnd=rawLabel.startsWith("{:")?rawLabel.indexOf(":}"): -1;const iconName=tokenEnd>2?rawLabel.slice(2,tokenEnd):"";const match=tokenEnd>2&&/^[A-Za-z0-9_-]{1,32}$/.test(iconName)?[null,iconName,rawLabel.slice(tokenEnd+2).trim()]:null;const label=(match?(match[2]||method.name):method.label||method.name||"Metode").trim().slice(0,80)||String(method.name).slice(0,80);const button={type:2,style:1,label,custom_id:"payment_method_custom:"+method.id+":"+orderId};if(match){const emoji=await paymentEmoji(env,String(match[1]).toUpperCase());if(emoji?.id)button.emoji=emoji;}paymentButtons.push(button);}}

  const paymentRows=[];for(let i=0;i<paymentButtons.length;i+=5)paymentRows.push({type:1,components:paymentButtons.slice(i,i+5)});
  const storeImage=await setting(env,"payment_store_image","");
  const containerComponents=[];
  let imageUpload=null;
  if(/^data:image\/(png|jpeg|webp);base64,/.test(storeImage)){
    const mime=storeImage.slice(5,storeImage.indexOf(";")),filename=mime==="image/png"?"image-store.png":mime==="image/webp"?"image-store.webp":"image-store.jpg";
    const bytes=Uint8Array.from(atob(storeImage.slice(storeImage.indexOf(",")+1)),c=>c.charCodeAt(0));
    containerComponents.push({type:12,items:[{media:{url:"attachment://"+filename},description:"Image Store"}]});
    imageUpload={mime,filename,bytes};
  }
  containerComponents.push({type:10,content:(text+"\n"+breakdown).slice(0,4000)});
  containerComponents.push({type:14,divider:true,spacing:1});
  containerComponents.push({type:10,content:methodsIntro.slice(0,4000)});
  containerComponents.push(...paymentRows);
  containerComponents.push({type:14,divider:true,spacing:1});
  containerComponents.push({type:10,content:afterPayment.slice(0,4000)});
  containerComponents.push({type:1,components:[{type:2,style:3,label:"Kirim Bukti Pembayaran",custom_id:"purchase_proof:"+orderId}]});
  const paymentPayload={flags:32768,allowed_mentions:{parse:[]},components:[{type:17,accent_color:0xE53935,components:containerComponents}]};
  if(imageUpload){
    const form=new FormData();form.append("payload_json",JSON.stringify(paymentPayload));form.append("files[0]",new Blob([imageUpload.bytes],{type:imageUpload.mime}),imageUpload.filename);
    const response=await fetch("https://discord.com/api/v10/channels/"+channelId+"/messages",{method:"POST",headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},body:form});
    if(!response.ok)throw new Error("Discord payment container failed: HTTP "+response.status+" "+(await response.text()).slice(0,300));
  }else await discordApi("/channels/"+channelId+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify(paymentPayload)});
  await followup(env,interaction,{content:"Produk "+product.name+" dipilih. Total pembayaran "+rupiah(total)+". Silakan ikuti instruksi pembayaran di tiket."});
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
        ...orderPriceFields(order),
        {name:"Waktu",value:new Date().toISOString(),inline:true}
      ],image:{url:`attachment://${filename}`}}],
      components:[{type:1,components:[
        {type:2,style:3,label:"Pembayaran Berhasil",custom_id:`purchase_done:${orderId}`},
        {type:2,style:4,label:"Pembayaran Gagal",custom_id:`purchase_failed:${orderId}`}
      ]}],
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
  const ownerId = await setting(env,"owner_discord_id");
  if (!/^\\d{15,22}$/.test(ownerId)) return followup(env,interaction,{content:"Owner Discord ID belum dikonfigurasi di Control Panel. Pembayaran belum dapat diputuskan."});
  if (String(user.id) !== String(ownerId)) return followup(env,interaction,{content:"Akses ditolak. Hanya Owner yang terdaftar di Control Panel dapat mengonfirmasi pembayaran."});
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
    env.DB.prepare("INSERT INTO transactions(buyer_id,buyer_name,product_id,product_name,quantity,amount_idr,status,staff_id,note,roblox_username,proof_url,ticket_channel_id,completed_by,completed_at,order_id,product_discount_percent,discount_code,code_discount_percent,product_discount_idr,code_discount_idr) SELECT buyer_id,buyer_name,product_id,product_name,quantity,total_idr,'completed',?,?,roblox_username,proof_url,ticket_channel_id,?,CURRENT_TIMESTAMP,id,product_discount_percent,discount_code,code_discount_percent,product_discount_idr,code_discount_idr FROM purchase_orders WHERE id=? AND status='proof_submitted' AND changes()=1")
      .bind(user.id,`Order ${orderId}`,user.id,orderId),
    env.DB.prepare("UPDATE purchase_orders SET status='completed',completed_by=?,completed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP,transaction_id=(SELECT id FROM transactions WHERE order_id=?) WHERE id=? AND status='proof_submitted' AND EXISTS(SELECT 1 FROM transactions WHERE order_id=?)")
      .bind(user.id,orderId,orderId,orderId)
  ]);
  if (Number(result[0]?.meta?.changes || 0)!==1 || Number(result[1]?.meta?.changes || 0)!==1 || Number(result[2]?.meta?.changes || 0)!==1) return followup(env,interaction,{content:"Stok tidak cukup atau pesanan sudah diproses. Tidak ada stok yang dikurangi."});
  const doneTpl = await env.DB.prepare("SELECT content FROM text_templates WHERE template_key='order_done'").first();
  const doneText = template(doneTpl?.content || "Pembelian berhasil diproses. Username Roblox: {roblox_username}. Produk: {product}. Terima kasih, {user}.",{
    user:`<@${order.buyer_id}>`,server:interaction.guild_id||"",product:order.product_name,price:rupiah(order.total_idr),order_id:orderId,roblox_username:order.roblox_username
  });
  const doneMessage=(doneText+"\\n\\n"+orderPriceText(order)).slice(0,1900);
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
      body:JSON.stringify({content:doneMessage,allowed_mentions:{parse:[]}})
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
      body:JSON.stringify({content:doneMessage,allowed_mentions:{parse:[]}})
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
async function processPaymentFailed(env, interaction, orderId) {
  const user = interaction.member?.user || interaction.user || {};
  const ownerId = await setting(env,"owner_discord_id");
  if (!/^\\d{15,22}$/.test(ownerId)) return followup(env,interaction,{content:"Owner Discord ID belum dikonfigurasi di Control Panel. Pembayaran belum dapat diputuskan."});
  if (String(user.id) !== String(ownerId)) return followup(env,interaction,{content:"Akses ditolak. Hanya Owner yang terdaftar di Control Panel dapat memutuskan pembayaran."});
  const order = await env.DB.prepare("SELECT * FROM purchase_orders WHERE id=?").bind(orderId).first();
  if (!order) return followup(env,interaction,{content:"Pesanan tidak ditemukan."});
  const result = await env.DB.prepare("UPDATE purchase_orders SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted'").bind(orderId).run();
  if (Number(result.meta?.changes || 0) !== 1) return followup(env,interaction,{content:"Pesanan sudah diproses atau tidak memiliki bukti pembayaran yang menunggu verifikasi."});
  const notice = "Pembayaran untuk pesanan #"+orderId+" dinyatakan gagal oleh Owner. Silakan hubungi admin toko jika kamu merasa terjadi kesalahan.";
  let dmSent=false;
  try {
    const dm=await discordApi("/users/@me/channels",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({recipient_id:order.buyer_id})});
    await discordApi("/channels/"+dm.id+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({content:notice,allowed_mentions:{parse:[]}})});
    dmSent=true;
  } catch(error) {
    console.error("Payment failure recorded but buyer DM failed",{orderId,message:String(error?.message||error)});
  }
  await discordApi("/channels/"+order.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify({content:notice,allowed_mentions:{parse:[]}})}).catch(error=>console.error("Payment failure ticket notice failed",error));
  return followup(env,interaction,{content:"Pembayaran pesanan #"+orderId+" ditandai gagal. "+(dmSent?"Pembeli sudah menerima DM.":"DM pembeli gagal dikirim.")});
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
  if(type===3&&customId==="purchase_code_entry") {
    const user=interaction.member?.user||interaction.user||{};
    const session=await env.DB.prepare("SELECT 1 FROM purchase_sessions WHERE ticket_channel_id=? AND buyer_id=?").bind(interaction.channel_id,user.id).first();
    if(!session)return Response.json(componentResponse("Sesi tiket tidak ditemukan."));
    return Response.json({type:9,data:{custom_id:"purchase_code_modal",title:"Kode Diskon",components:[{type:1,components:[{type:4,custom_id:"discount_code",label:"Kode diskon",style:1,min_length:3,max_length:32,required:true,placeholder:"Contoh: XDGAMES"}]}]}});
  }
  if(type===3&&customId==="purchase_code_skip") {
    const user=interaction.member?.user||interaction.user||{};
    const session=await env.DB.prepare("SELECT * FROM purchase_sessions WHERE ticket_channel_id=? AND buyer_id=?").bind(interaction.channel_id,user.id).first();
    if(!session)return Response.json(componentResponse("Sesi tiket tidak ditemukan."));
    ctx.waitUntil(showProductPicker(env,interaction.channel_id,session).catch(e=>console.error("Product picker failed",e)));
    return Response.json(componentResponse("Kode diskon dilewati."));
  }
  if(type===5&&customId==="purchase_code_modal") {
    const user=interaction.member?.user||interaction.user||{};
    const session=await env.DB.prepare("SELECT * FROM purchase_sessions WHERE ticket_channel_id=? AND buyer_id=?").bind(interaction.channel_id,user.id).first();
    if(!session)return Response.json(componentResponse("Sesi tiket tidak ditemukan."));
    const raw=(interaction.data?.components||[]).flatMap(row=>row.components||[]).find(x=>x.custom_id==="discount_code")?.value||"";
    const coupon=await validDiscountCode(env,raw);
    if(!coupon.ok)return Response.json(componentResponse(coupon.error+" Coba lagi atau tekan Lewati."));
    if(coupon.id) await env.DB.prepare("UPDATE purchase_sessions SET discount_code=?,discount_percent=? WHERE ticket_channel_id=? AND buyer_id=?").bind(coupon.code,coupon.percent,interaction.channel_id,user.id).run();
    const updated={...session,discount_code:coupon.code,discount_percent:coupon.percent};
    const notice=coupon.id?"Kode "+coupon.code+" berhasil diterapkan. Diskon "+coupon.percent+"% dihitung setelah diskon produk.\n\n":"Tidak ada kode diskon. Lanjut memilih produk.\n\n";
    ctx.waitUntil(showProductPicker(env,interaction.channel_id,updated,notice).catch(e=>console.error("Product picker failed",e)));
    return Response.json(componentResponse(coupon.id?"Kode "+coupon.code+" aktif.":"Tidak ada kode diskon."));
  }
  if (type === 3 && customId === "purchase_product_select") {
    ctx.waitUntil(processSelect(env,interaction).catch(async e=>{console.error("Purchase selection failed",e);await followup(env,interaction,{content:"Gagal memproses pilihan produk. Coba ulangi atau hubungi admin."}).catch(()=>{});}));
    return Response.json({type:5,data:{flags:64}});
  }
  if(type===3&&customId.startsWith("payment_method_custom:")){
    const parts=customId.split(":");const methodId=parts[1];
    const raw=await setting(env,"payment_methods_json","[]");let methods=[];try{methods=JSON.parse(raw);if(!Array.isArray(methods))methods=[];}catch{}
    const method=methods.find(item=>item.id===methodId);if(!method)return Response.json(componentResponse("Metode pembayaran sudah tidak tersedia."));
    const payload={embeds:[{title:"Pembayaran "+String(method.name||"").slice(0,200),description:(method.instructions||"Silakan ikuti detail pembayaran pada gambar terlampir.").slice(0,4000),color:0xE53935}]};
    const image=String(method.image||"");
    if(/^data:image\/(png|jpeg|webp);base64,/.test(image)){const mime=image.slice(5,image.indexOf(";")),ext=mime==="image/png"?"png":mime==="image/webp"?"webp":"jpg",filename="payment-"+method.id+"."+ext;const bytes=Uint8Array.from(atob(image.slice(image.indexOf(",")+1)),ch=>ch.charCodeAt(0));payload.embeds[0].image={url:"attachment://"+filename};const form=new FormData();form.append("payload_json",JSON.stringify(payload));form.append("files[0]",new Blob([bytes],{type:mime}),filename);const response=await fetch("https://discord.com/api/v10/channels/"+interaction.channel_id+"/messages",{method:"POST",headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},body:form});if(!response.ok)throw new Error("Payment method image failed: HTTP "+response.status+" "+(await response.text()).slice(0,250));}
    else await discordApi("/channels/"+interaction.channel_id+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify(payload)});
    return Response.json(componentResponse("Metode pembayaran "+method.name+" ditampilkan."));
  }
  if(type===3&&(customId.startsWith("payment_method_criss:")||customId.startsWith("payment_method_bank:"))){
    const method=customId.startsWith("payment_method_criss:")?"qris":"bank";
    const image=method==="qris"
      ? (await setting(env,"payment_qris_image","") || await setting(env,"payment_criss_image",""))
      : await setting(env,"payment_bank_image","");
    const instructions=method==="qris"
      ? await setting(env,"payment_qris_text","")
      : await setting(env,"payment_bank_text","");
    const payload={embeds:[{title:method==="qris"?"Pembayaran QRIS":"Pembayaran Bank Jago",description:(instructions||"Silakan ikuti detail pembayaran pada gambar terlampir.").slice(0,4000),color:0xE53935}]};
    if(/^data:image\/(png|jpeg|webp);base64,/.test(image)){
      const mime=image.slice(5,image.indexOf(";")),filename=method+"-payment."+(mime==="image/png"?"png":mime==="image/webp"?"webp":"jpg");
      const bytes=Uint8Array.from(atob(image.slice(image.indexOf(",")+1)),c=>c.charCodeAt(0));
      payload.embeds[0].image={url:"attachment://"+filename};
      const form=new FormData();form.append("payload_json",JSON.stringify(payload));form.append("files[0]",new Blob([bytes],{type:mime}),filename);
      const response=await fetch("https://discord.com/api/v10/channels/"+interaction.channel_id+"/messages",{method:"POST",headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},body:form});
      if(!response.ok)throw new Error("Payment method image failed: HTTP "+response.status+" "+(await response.text()).slice(0,250));
    }else await discordApi("/channels/"+interaction.channel_id+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify(payload)});
    return Response.json(componentResponse("Metode pembayaran ditampilkan."));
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
  if (type === 3 && customId.startsWith("purchase_failed:")) {
    const id=customId.slice("purchase_failed:".length);
    ctx.waitUntil(processPaymentFailed(env,interaction,id).catch(async e=>{
      console.error("Payment failure decision failed",e);
      await followup(env,interaction,{content:"Gagal mencatat keputusan pembayaran. Hubungi owner."}).catch(()=>{});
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
