import { discordApi } from "./discord.js";
import { rupiah } from "./store.js";
import { applyButtonConfig, getUiConfig, renderText } from "./ui-config.js";

async function sendDiscord(env,path,token,options={}) {
  if(options.body && typeof options.body==="string") { const payload=JSON.parse(options.body); options={...options,body:JSON.stringify(await applyButtonConfig(env,payload))}; }
  return discordApi(path,token,options);
}

const reply = content => Response.json({type:4,data:{content,flags:64,allowed_mentions:{parse:[]}}});
const values = interaction => (interaction.data?.components || []).flatMap(row => row.components || []);
const getValue = (interaction, id) => String(values(interaction).find(item => item.custom_id === id)?.value || "").trim();

function findModalComponent(items, customId) {
  for (const item of items || []) {
    if (item.custom_id === customId) return item;
    const nested = findModalComponent(item.components, customId);
    if (nested) return nested;
    const child = findModalComponent(item.component ? [item.component] : [], customId);
    if (child) return child;
  }
  return null;
}

function modal(customId, title, fields) {
  return Response.json({
    type:9,
    data:{
      custom_id:customId,
      title,
      components:fields.map(field=>({
        type:1,
        components:[{
          type:4,
          custom_id:field.id,
          label:field.label,
          style:field.paragraph ? 2 : 1,
          min_length:field.min ?? (field.required === false ? 0 : 1),
          max_length:field.max || 100,
          required:field.required !== false,
          placeholder:field.placeholder || ""
        }]
      }))
    }
  });
}

async function setting(env, key, fallback="") {
  const row=await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  return row?.value ?? fallback;
}

async function isAdmin(env, userId) {
  const row=await env.DB.prepare("SELECT 1 FROM store_admins WHERE discord_id=?").bind(userId).first();
  const envIds=(env.ADMIN_DISCORD_IDS || "").split(",").map(value=>value.trim()).filter(Boolean);
  return Boolean(row || envIds.includes(userId));
}

async function isOwner(env, userId) {
  const ownerId=await setting(env,"owner_discord_id");
  return Boolean(ownerId && userId===ownerId && /^[0-9]{15,22}$/.test(userId));
}

async function coupon(env, rawCode) {
  const code=String(rawCode || "").trim().toUpperCase();
  if (!code) return {ok:true,code:"",percent:0,id:null};
  const row=await env.DB.prepare("SELECT * FROM discount_codes WHERE code=? COLLATE NOCASE AND active=1").bind(code).first();
  if (!row) return {ok:false,error:"Kode diskon tidak ditemukan atau sudah dinonaktifkan."};
  const now=Date.now();
  if (row.starts_at && new Date(row.starts_at).getTime()>now) return {ok:false,error:"Kode diskon belum berlaku."};
  if (row.expires_at && new Date(row.expires_at).getTime()<=now) return {ok:false,error:"Kode diskon sudah kedaluwarsa."};
  if (row.max_uses!==null && Number(row.used_count)>=Number(row.max_uses)) return {ok:false,error:"Kuota kode diskon sudah habis."};
  return {ok:true,code:row.code,percent:Number(row.discount_percent),id:Number(row.id)};
}

function ticketId() {
  return crypto.randomUUID().replaceAll("-","").slice(0,16).toUpperCase();
}

async function adminThreadMembers(env) {
  const rows=await env.DB.prepare("SELECT discord_id FROM store_admins").all();
  const ids=new Set((rows.results || []).map(row=>String(row.discord_id)));
  for (const id of (env.ADMIN_DISCORD_IDS || "").split(",").map(value=>value.trim())) if (id) ids.add(id);
  const ownerId=await setting(env,"owner_discord_id");
  if (ownerId) ids.add(ownerId);
  return [...ids].filter(id=>/^[0-9]{15,22}$/.test(id));
}

async function createAdminTicketPanel(env,ticket,interaction) {
  const parent=await setting(env,"admin_claim_channel_id");
  if(!/^[0-9]{15,22}$/.test(parent)) throw new Error("Admin Claim Channel ID belum dikonfigurasi.");
  const admins=await adminThreadMembers(env);
  if(!admins.length) throw new Error("Tidak ada Admin atau Owner untuk ditambahkan ke panel tiket.");
  const thread=await sendDiscord(env,"/channels/"+parent+"/threads",env.DISCORD_BOT_TOKEN,{
    method:"POST",body:JSON.stringify({name:("admin-"+ticket.id).slice(0,100),type:12,invitable:false,auto_archive_duration:1440})
  });
  try {
    for(const adminId of admins) await sendDiscord(env,"/channels/"+thread.id+"/thread-members/"+adminId,env.DISCORD_BOT_TOKEN,{method:"PUT",body:"{}"});
    const detail=ticket.ticket_type==="robux"?Number(ticket.robux_amount).toLocaleString("id-ID")+" Robux":String(ticket.item_name||"Limited Item")+" × "+Number(ticket.quantity||1);
    const message=await sendDiscord(env,"/channels/"+thread.id+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",body:JSON.stringify({
        content:"**Panel Admin · Tiket #"+ticket.id+"**\nPembeli: <@"+ticket.buyer_id+">\nPesanan: "+detail+"\nAdmin Claim: <@"+String(ticket.claimed_by||"")+">\n\nPanel ini berada di private thread khusus Admin.",
        components:[{type:1,components:[
          {type:2,style:5,label:"Buka Thread Tiket",url:"https://discord.com/channels/"+interaction.guild_id+"/"+ticket.ticket_channel_id},
          {type:2,style:1,label:"Tetapkan Harga "+(ticket.ticket_type==="robux"?"Robux":"Limited Item"),custom_id:"storefront_set_price:"+ticket.id},
          {type:2,style:4,label:"Close Tiket",custom_id:"storefront_close:"+ticket.id}
        ]}],allowed_mentions:{parse:[]}
      })
    });
    await env.DB.batch([
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind("admin_ticket_panel_thread:"+ticket.id,thread.id),
      env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind("admin_ticket_panel_message:"+ticket.id,message.id)
    ]);
    return {thread,message};
  } catch(error) {
    await sendDiscord(env,"/channels/"+thread.id,env.DISCORD_BOT_TOKEN,{method:"DELETE"}).catch(()=>{});
    throw error;
  }
}

async function refreshClaimPanel(env) {
  const channelId=await setting(env,"admin_claim_channel_id");
  if(!/^[0-9]{15,22}$/.test(channelId)) return;
  const result=await env.DB.prepare("SELECT id,buyer_name,ticket_type,item_name,quantity,robux_amount FROM storefront_tickets WHERE status='awaiting_claim' ORDER BY created_at ASC").all();
  const tickets=result.results||[];
  const ui=await getUiConfig(env);
  const activeKeys=new Set();
  const label=ui.buttons.claim_button?.label||"Claim Tiket";
  const nl=String.fromCharCode(10);

  for(const ticket of tickets) {
    const key="claim_ticket_message:"+ticket.id;
    activeKeys.add(key);
    const detail=ticket.ticket_type==="robux"
      ? Number(ticket.robux_amount).toLocaleString("id-ID")+" Robux"
      : String(ticket.item_name||"Limited Item")+" × "+Number(ticket.quantity||1);
    const content=[
      "## Tiket Menunggu Admin",
      "**Ticket ID:** #"+ticket.id,
      "**Pembeli:** "+(ticket.buyer_name||"Buyer"),
      "**Pesanan:** "+detail,
      "",
      "Tekan tombol di bawah untuk mengambil tiket ini."
    ].join(nl);
    const payload={
      content:content.slice(0,1900),
      components:[{type:1,components:[{type:2,style:3,label:label.slice(0,80),custom_id:"storefront_claim:"+ticket.id}]}],
      allowed_mentions:{parse:[]}
    };
    const oldId=await setting(env,key,"");
    let message;
    if(oldId) {
      try { message=await sendDiscord(env,"/channels/"+channelId+"/messages/"+oldId,env.DISCORD_BOT_TOKEN,{method:"PATCH",body:JSON.stringify(payload)}); }
      catch(error) { if(error.status!==404) throw error; }
    }
    if(!message) {
      message=await sendDiscord(env,"/channels/"+channelId+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify(payload)});
      await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(key,message.id).run();
    }
  }

  const saved=await env.DB.prepare("SELECT key,value FROM settings WHERE key LIKE 'claim_ticket_message:%'").all();
  for(const row of saved.results||[]) {
    if(activeKeys.has(row.key)) continue;
    await sendDiscord(env,"/channels/"+channelId+"/messages/"+row.value,env.DISCORD_BOT_TOKEN,{method:"DELETE"}).catch(error=>{if(error.status!==404)console.error("Stale claim message cleanup failed",error)});
    await env.DB.prepare("DELETE FROM settings WHERE key=?").bind(row.key).run();
  }

  const oldId=await setting(env,"claim_panel_message_id","");
  const oldChannel=await setting(env,"claim_panel_channel_id",await setting(env,"ticket_channel_id"));
  if(oldId && oldChannel) {
    await sendDiscord(env,"/channels/"+oldChannel+"/messages/"+oldId,env.DISCORD_BOT_TOKEN,{method:"DELETE"}).catch(error=>{if(error.status!==404)console.error("Legacy claim panel cleanup failed",error)});
    await env.DB.prepare("DELETE FROM settings WHERE key IN ('claim_panel_message_id','claim_panel_channel_id')").run();
  }
  return {channel_id:channelId,count:tickets.length};
}
export async function syncClaimPanel(env) {
  const channelId=await setting(env,"admin_claim_channel_id");
  if(!/^[0-9]{15,22}$/.test(channelId)) throw new Error("Admin Claim Channel ID belum dikonfigurasi.");
  return refreshClaimPanel(env);
}

async function createTicket(env, interaction, type, data) {
  const user=interaction.member?.user || interaction.user || {};
  if (!/^[0-9]{15,22}$/.test(String(user.id || ""))) throw new Error("Discord User ID pembeli tidak valid.");
  const parent=await setting(env,"ticket_channel_id");
  if (!/^[0-9]{15,22}$/.test(parent)) throw new Error("Ticket Channel ID belum dikonfigurasi.");
  const admins=await adminThreadMembers(env);
  if (!admins.length) throw new Error("Belum ada Admin atau Owner yang terdaftar untuk menerima tiket.");

  const prefix=type==="robux" ? "robux-" : "limited-";
  const suffix=String(user.username || "buyer").toLowerCase().replace(/[^a-z0-9-]/g,"-").replace(/-+/g,"-").slice(0,55) || "buyer";
  const thread=await sendDiscord(env,"/channels/"+parent+"/threads",env.DISCORD_BOT_TOKEN,{
    method:"POST",
    body:JSON.stringify({name:(prefix+suffix).slice(0,100),type:12,invitable:false,auto_archive_duration:1440})
  });
  const id=ticketId();
  try {
    await sendDiscord(env,"/channels/"+thread.id+"/thread-members/"+user.id,env.DISCORD_BOT_TOKEN,{method:"PUT",body:"{}"});
    for (const adminId of admins) {
      await sendDiscord(env,"/channels/"+thread.id+"/thread-members/"+adminId,env.DISCORD_BOT_TOKEN,{method:"PUT",body:"{}"});
    }

    const item=type==="limited_item" ? data.item_name : "Robux";
    await env.DB.prepare(
      "INSERT INTO storefront_tickets(id,buyer_id,buyer_name,ticket_channel_id,ticket_type,roblox_username,item_name,quantity,robux_amount,discount_code,status) VALUES(?,?,?,?,?,?,?,?,?,?, 'awaiting_claim')"
    ).bind(
      id,user.id,String(user.global_name || user.username || "Buyer").slice(0,100),thread.id,type,
      data.roblox_username,item,data.quantity || 1,data.robux_amount || 0,data.discount_code || ""
    ).run();

    const summary=type==="robux"
      ? "Jumlah: **"+data.robux_amount.toLocaleString("id-ID")+" Robux**\nEstimasi harga: **"+rupiah(data.robux_amount*13)+"**"
      : "Item: **"+item+"**\nJumlah: **"+data.quantity+"**\nHarga satuan akan ditentukan Admin.";
    await sendDiscord(env,"/channels/"+thread.id+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",
      body:JSON.stringify({content:"<@"+user.id+"> tiket **#"+id+"** berhasil dibuat.\nUsername Roblox: **"+data.roblox_username+"**\n"+summary+"\nKode diskon: **"+(data.discount_code || "Tidak ada")+"**\n\nAdmin akan mengambil tiket melalui Claim Panel.",allowed_mentions:{parse:[]}})
    });
    await refreshClaimPanel(env);
    return {id,channel:thread.id};
  } catch (error) {
    await env.DB.prepare("DELETE FROM storefront_tickets WHERE id=?").bind(id).run().catch(()=>{});
    await sendDiscord(env,"/channels/"+thread.id,env.DISCORD_BOT_TOKEN,{method:"DELETE"}).catch(()=>{});
    throw error;
  }
}

function priceQuoteLines(ticket,total,discountPercent,discountAmount) {
  const detail=ticket.ticket_type==="robux"
    ? "Produk: **Robux**\nJumlah Robux: **"+Number(ticket.robux_amount).toLocaleString("id-ID")+"**\nHarga per Robux: "+rupiah(ticket.unit_price_idr)
    : "Produk: **Limited Item**\nNama Item: **"+ticket.item_name+"**\nJumlah: **"+Number(ticket.quantity)+"**\nHarga per item: "+rupiah(ticket.unit_price_idr);
  return [
    "**Penetapan Harga "+(ticket.ticket_type==="robux"?"Robux":"Limited Item")+" · #"+ticket.id+"**",
    detail,
    "Subtotal: "+rupiah(ticket.subtotal_idr),
    "Kode diskon: "+(ticket.discount_code||"Tidak ada")+" ("+discountPercent+"%)",
    "Diskon: -"+rupiah(discountAmount),
    "Total bayar: **"+rupiah(total)+"**"
  ];
}
async function sendBuyerPriceConfirmation(env,ticket,total,discountPercent,discountAmount) {
  const lines=priceQuoteLines(ticket,total,discountPercent,discountAmount);
  await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
    method:"POST",
    body:JSON.stringify({
      content:"<@"+ticket.buyer_id+">\n"+lines.join("\n")+"\n\nPeriksa rincian harga. Tekan konfirmasi jika setuju.",
      components:[{type:1,components:[{type:2,style:3,label:"Konfirmasi Harga",custom_id:"storefront_confirm:"+ticket.id}]}],
      allowed_mentions:{parse:[]}
    })
  });
}

function paymentPanelV2(title, body, ticketId, actions, imageUrl="", storeImageUrl="") {
  const children=[];
  if(storeImageUrl) children.push({type:12,items:[{media:{url:storeImageUrl},description:"IMAGE STORE"}]});
  children.push(
    {type:10,content:"## "+String(title||"Pembayaran").slice(0,200)},
    {type:14,divider:true,spacing:1},
    {type:10,content:String(body||"").slice(0,4000)}
  );
  if(imageUrl) children.push({type:12,items:[{media:{url:imageUrl},description:"Gambar metode pembayaran"}]});
  const actionRows=actions?.length
    ? (actions[0]?.type===1 ? actions : [{type:1,components:actions}])
    : [];
  return [{type:17,accent_color:0x5865F2,components:children},...actionRows];
}

async function sendPaymentPanel(env,path,payload,method="POST") {
  const configured=await applyButtonConfig(env,payload);
  const assets=[];
  const imageKeys=["payment_store_image","payment_method_image"];
  for(const key of imageKeys) {
    const value=key==="payment_store_image" ? await setting(env,key,"") : "";
    if(!value) continue;
    const match=String(value).match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if(!match) continue;
    const mime=match[1],ext=mime==="image/jpeg"?"jpg":mime.split("/")[1];
    const filename=key==="payment_store_image" ? "image-store."+ext : "payment-method."+ext;
    assets.push({key,mime,filename,bytes:Uint8Array.from(atob(match[2]),char=>char.charCodeAt(0))});
  }
  if(!assets.length) {
    return discordApi(path,env.DISCORD_BOT_TOKEN,{method,body:JSON.stringify(configured)});
  }
  const store=assets.find(asset=>asset.key==="payment_store_image");
  if(store) {
    const container=configured.components?.find(component=>component.type===17);
    const media=container?.components?.find(component=>component.type===12 && component.items?.[0]?.description==="IMAGE STORE");
    if(media) media.items[0].media.url="attachment://"+store.filename;
  }
  const form=new FormData();
  form.append("payload_json",JSON.stringify({...configured,attachments:assets.map((asset,index)=>({id:index,filename:asset.filename}))}));
  assets.forEach((asset,index)=>form.append("files["+index+"]",new Blob([asset.bytes],{type:asset.mime}),asset.filename));
  const response=await fetch("https://discord.com/api/v10"+path,{
    method,headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},body:form
  });
  const raw=await response.text();
  if(!response.ok) throw new Error("Discord payment panel upload failed: HTTP "+response.status+" "+raw.slice(0,400));
  return raw ? JSON.parse(raw) : null;
}

function paymentMethodActions(ticketId) {
  return [
    {type:2,style:2,label:"Kembali ke Metode Pembayaran",custom_id:"storefront_payment_back:"+ticketId},
    {type:2,style:3,label:"Kirim Bukti Pembayaran",custom_id:"storefront_proof:"+ticketId}
  ];
}

function paymentMethodRows(methods,ticketId) {
  const rows=[];
  for(let index=0;index<methods.length && index<25;index+=5) {
    rows.push({type:1,components:methods.slice(index,index+5).map(method=>({
      type:2,style:1,label:(String(method.icon||"").trim()+" "+String(method.label||method.name||"Metode")).trim().slice(0,80),
      custom_id:"storefront_payment:"+String(method.id||"")+":"+ticketId
    }))});
  }
  rows.push({type:1,components:[{type:2,style:3,label:"Kirim Bukti Pembayaran",custom_id:"storefront_proof:"+ticketId}]});
  return rows;
}

async function updatePaymentMethodPanel(env,interaction,method,ticketId) {
  const image=String(method.image||"");
  const storeImage=await setting(env,"payment_store_image","");
  const name=String(method.name||method.label||"Metode pembayaran").slice(0,100);
  const instructions=String(method.instructions||"Ikuti instruksi pembayaran dari Admin.")
    .replace(/\\\\r\\\\n/g,"\n").replace(/\\\\n/g,"\n").replace(/\\\\r/g,"\n");
  const body="Ticket ID: #"+ticketId+"\n\n"+instructions.slice(0,3500);
  const dataUri=image.match(/^data:(image\\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  const imageUrl=dataUri
    ? "attachment://payment-method-"+String(method.id||"method").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,40)+"."+(dataUri[1]==="image/jpeg"?"jpg":dataUri[1].split("/")[1])
    : (/^https:\\/\\//i.test(image)?image:"");
  const storeMatch=storeImage.match(/^data:(image\\/(?:png|jpeg|webp));base64,/);
  const storeUrl=storeMatch
    ? "attachment://image-store."+(storeMatch[1]==="image/jpeg"?"jpg":storeMatch[1].split("/")[1])
    : (/^https:\\/\\//i.test(storeImage)?storeImage:"");
  const payload={
    flags:32768,content:null,
    components:paymentPanelV2(name,body,ticketId,paymentMethodActions(ticketId),imageUrl,storeUrl),
    allowed_mentions:{parse:[]}
  };
  const path="/channels/"+interaction.channel_id+"/messages/"+interaction.message.id;
  if(dataUri) {
    const filename="payment-method-"+String(method.id||"method").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,40)+"."+(dataUri[1]==="image/jpeg"?"jpg":dataUri[1].split("/")[1]);
    const assets=[];
    if(storeMatch) {
      const match=storeImage.match(/^data:(image\\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
      assets.push({filename:"image-store."+(match[1]==="image/jpeg"?"jpg":match[1].split("/")[1]),mime:match[1],data:match[2]});
    }
    assets.push({filename,mime:dataUri[1],data:dataUri[2]});
    const configured=await applyButtonConfig(env,payload);
    const form=new FormData();
    form.append("payload_json",JSON.stringify({...configured,attachments:assets.map((asset,index)=>({id:index,filename:asset.filename}))}));
    assets.forEach((asset,index)=>{
      const binary=atob(asset.data),bytes=new Uint8Array(binary.length);
      for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
      form.append("files["+index+"]",new Blob([bytes],{type:asset.mime}),asset.filename);
    });
    const response=await fetch("https://discord.com/api/v10"+path,{method:"PATCH",headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},body:form});
    const raw=await response.text();
    if(!response.ok) throw new Error("Discord payment panel update failed: HTTP "+response.status+" "+raw.slice(0,400));
    return raw?JSON.parse(raw):null;
  }
  return sendPaymentPanel(env,path,payload,"PATCH");
}

async function restorePaymentMethodsPanel(env,interaction,ticket) {
  const raw=await setting(env,"payment_methods_json","[]");
  let methods=[];
  try { methods=JSON.parse(raw); if(!Array.isArray(methods)) methods=[]; } catch {}
  const intro=await setting(env,"payment_methods_intro","Silakan pilih metode pembayaran di bawah ini.");
  const after=await setting(env,"payment_after_text","Setelah membayar, kirim bukti pembayaran melalui tombol di bawah.");
  const ui=await getUiConfig(env);
  const body="Ticket ID: #"+ticket.id+"\\nTotal pembayaran: **"+rupiah(ticket.total_idr)+"**\\n\\n"+intro+"\\n"+after;
  const payload={
    flags:32768,content:null,
    components:paymentPanelV2(renderText(ui.texts.payment_panel_title,{order_id:ticket.id}),body,ticket.id,paymentMethodRows(methods,ticket.id),"",await setting(env,"payment_store_image","")),
    allowed_mentions:{parse:[]}
  };
  return sendPaymentPanel(env,"/channels/"+interaction.channel_id+"/messages/"+interaction.message.id,payload,"PATCH");
}

async function showPaymentInstructions(env,interaction,ticket) {
  const ui=await getUiConfig(env);
  const intro=await setting(env,"payment_methods_intro","Silakan pilih metode pembayaran di bawah ini.");
  const after=await setting(env,"payment_after_text","Setelah membayar, kirim bukti pembayaran melalui tombol di bawah.");
  const raw=await setting(env,"payment_methods_json","[]");
  let methods=[];
  try { methods=JSON.parse(raw); if(!Array.isArray(methods)) methods=[]; } catch {}
  const body="Pembeli: <@"+ticket.buyer_id+">\\nTicket ID: #"+ticket.id+"\\nHarga disetujui. Total pembayaran: **"+rupiah(ticket.total_idr)+"**\\n\\n"+intro+"\\n"+after;
  const payload={
    flags:32768,
    components:paymentPanelV2(renderText(ui.texts.payment_panel_title,{order_id:ticket.id}),body,ticket.id,paymentMethodRows(methods,ticket.id)),
    allowed_mentions:{parse:[]}
  };
  await sendPaymentPanel(env,"/channels/"+interaction.channel_id+"/messages",payload,"POST");
}

async function rollbackBuyerConfirmation(env,ticket) {
  const reverted=await env.DB.prepare(
    "UPDATE storefront_tickets SET status='awaiting_buyer_confirmation',updated_at=CURRENT_TIMESTAMP WHERE id=? AND buyer_id=? AND status='pending_payment'"
  ).bind(ticket.id,ticket.buyer_id).run();
  if(Number(reverted.meta?.changes || 0)!==1) return false;
  if(ticket.discount_code) {
    const code=await env.DB.prepare("SELECT id FROM discount_codes WHERE code=? COLLATE NOCASE").bind(ticket.discount_code).first();
    if(code) await env.DB.prepare("UPDATE discount_codes SET used_count=MAX(used_count-1,0) WHERE id=? AND used_count>0").bind(code.id).run();
  }
  return true;
}

async function consumeCouponAndConfirm(env, ticket) {
  const current=await coupon(env,ticket.discount_code);
  if (!current.ok) return {ok:false,error:current.error};
  if (current.id) {
    const results=await env.DB.batch([
      env.DB.prepare(
        "UPDATE discount_codes SET used_count=used_count+1 WHERE id=? AND active=1 AND (max_uses IS NULL OR used_count<max_uses) AND (starts_at IS NULL OR datetime(starts_at)<=datetime('now')) AND (expires_at IS NULL OR datetime(expires_at)>datetime('now')) AND EXISTS(SELECT 1 FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='awaiting_buyer_confirmation')"
      ).bind(current.id,ticket.id,ticket.buyer_id),
      env.DB.prepare(
        "UPDATE storefront_tickets SET status='pending_payment',updated_at=CURRENT_TIMESTAMP WHERE id=? AND buyer_id=? AND status='awaiting_buyer_confirmation' AND changes()=1"
      ).bind(ticket.id,ticket.buyer_id)
    ]);
    if (Number(results[0]?.meta?.changes || 0)!==1 || Number(results[1]?.meta?.changes || 0)!==1) {
      return {ok:false,error:"Kode diskon mencapai batas penggunaan atau tiket sudah diproses. Hubungi Admin."};
    }
    return {ok:true};
  }
  const result=await env.DB.prepare(
    "UPDATE storefront_tickets SET status='pending_payment',updated_at=CURRENT_TIMESTAMP WHERE id=? AND buyer_id=? AND status='awaiting_buyer_confirmation'"
  ).bind(ticket.id,ticket.buyer_id).run();
  return Number(result.meta?.changes || 0)===1 ? {ok:true} : {ok:false,error:"Tiket sudah diproses atau tidak lagi menunggu konfirmasi."};
}

async function sendProofToOwner(env, ticket, attachment, bytes) {
  const channel=await setting(env,"buyer_list_channel_id");
  if (!/^[0-9]{15,22}$/.test(channel)) throw new Error("Buyer List Channel ID belum dikonfigurasi.");
  const filename=String(attachment.filename || "payment-proof.png").replace(/[^A-Za-z0-9._-]/g,"_").slice(0,100);
  const contentType=String(attachment.content_type || "image/png");
  const payload={
    embeds:[{
      title:"Bukti Pembayaran #"+ticket.id,
      color:0x5865F2,
      fields:[
        {name:"Pembeli",value:"<@"+ticket.buyer_id+">",inline:true},
        {name:"Jenis",value:ticket.ticket_type==="robux" ? "Robux" : "Limited Item",inline:true},
        {name:"Detail",value:ticket.ticket_type==="robux" ? Number(ticket.robux_amount).toLocaleString("id-ID")+" Robux" : ticket.item_name+" × "+ticket.quantity},
        {name:"Username Roblox",value:ticket.roblox_username,inline:true},
        {name:"Total",value:rupiah(ticket.total_idr),inline:true}
      ],
      image:{url:"attachment://"+filename}
    }],
    components:[{type:1,components:[
      {type:2,style:3,label:"Pembayaran Berhasil",custom_id:"storefront_paid:"+ticket.id},
      {type:2,style:4,label:"Pembayaran Gagal",custom_id:"storefront_failed:"+ticket.id}
    ]}],
    allowed_mentions:{parse:[]}
  };
  const configured=await applyButtonConfig(env,payload);
  const form=new FormData();
  form.append("payload_json",JSON.stringify(configured));
  form.append("files[0]",new Blob([bytes],{type:contentType}),filename);
  const response=await fetch("https://discord.com/api/v10/channels/"+channel+"/messages",{
    method:"POST",
    headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},
    body:form
  });
  const raw=await response.text();
  if (!response.ok) throw new Error("Discord proof upload failed: HTTP "+response.status+" "+raw.slice(0,300));
  return raw ? JSON.parse(raw) : null;
}

function ratingComponents(ticketId,ui) {
  return [{type:1,components:[1,2,3,4,5].map(stars=>({
    type:2,style:stars>=4?3:stars===3?1:4,
    label:ui.buttons["star_"+stars]?.label||("★ "+stars),
    custom_id:"storefront_rate:"+stars+":"+ticketId
  }))}];
}

async function closePanelPayload(env,ticket,decision) {
  const ui=await getUiConfig(env);
  return {
    content:"**"+renderText(ui.texts.close_panel_title,{order_id:ticket.id})+"**\n"+renderText(ui.texts.close_panel_body,{order_id:ticket.id,decision}),
    flags:64,
    components:[{type:1,components:[{type:2,style:4,label:ui.buttons.close_ticket?.label||"Close Tiket",custom_id:"storefront_close:"+ticket.id}]}],
    allowed_mentions:{parse:[]}
  };
}

async function notifyBuyerForReview(env, ticket) {
  const ui=await getUiConfig(env);
  await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
    method:"POST",
    body:JSON.stringify({
      content:"<@"+ticket.buyer_id+">\n**"+renderText(ui.texts.rating_title,{order_id:ticket.id})+"**\n"+renderText(ui.texts.rating_label,{user:ticket.buyer_name,order_id:ticket.id}),
      components:ratingComponents(ticket.id,ui),
      allowed_mentions:{parse:[]}
    })
  });
}

export async function syncStorefrontMenu(env) {
  const channel=await setting(env,"ticket_channel_id");
  if (!/^[0-9]{15,22}$/.test(channel)) throw new Error("Ticket Channel ID belum dikonfigurasi.");
  const title=await setting(env,"storefront_menu_title","Pilih layanan yang ingin dibeli");
  const description=await setting(env,"storefront_menu_description","Pilih layanan Robux atau Limited Item.");
  const banner=await setting(env,"storefront_menu_banner","");
  const old=await setting(env,"storefront_menu_message_id","");
  const components=[];
  if (banner.toLowerCase().startsWith("https://")) components.push({type:12,items:[{media:{url:banner},description:"Store banner"}]});
  components.push({type:10,content:("## "+title+"\n"+description).slice(0,4000)});
  components.push({type:1,components:[
    {type:2,style:1,label:"Robux",custom_id:"storefront_buy_robux"},
    {type:2,style:2,label:"Limited Item",custom_id:"storefront_buy_limited"}
  ]});
  const payload={flags:32768,allowed_mentions:{parse:[]},components:[{type:17,accent_color:0x5865F2,components}]};
  let message;
  if (old) {
    try {
      message=await sendDiscord(env,"/channels/"+channel+"/messages/"+old,env.DISCORD_BOT_TOKEN,{method:"PATCH",body:JSON.stringify(payload)});
    } catch (error) {
      if (error.status!==404) throw error;
    }
  }
  if (!message) message=await sendDiscord(env,"/channels/"+channel+"/messages",env.DISCORD_BOT_TOKEN,{method:"POST",body:JSON.stringify(payload)});
  await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('storefront_menu_message_id',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(message.id).run();
  return message;
}

export async function handleStorefrontInteraction(env, interaction, ctx) {
  const type=interaction.type;
  const customId=String(interaction.data?.custom_id || "");
  const user=interaction.member?.user || interaction.user || {};
  const userId=String(user.id || "");

  if (type===2 && interaction.data?.name==="storefront_menu_sync") {
    try {
      await syncStorefrontMenu(env);
      return reply("Main Menu berhasil disinkronkan. Pesan lama diperbarui jika masih tersedia.");
    } catch (error) {
      return reply(error.message || "Gagal menyinkronkan Main Menu.");
    }
  }

  if (type===3 && customId==="storefront_buy_robux") {
    return modal("storefront_robux_modal","Pembelian Robux",[
      {id:"roblox_username",label:"Username Roblox",min:3,max:20},
      {id:"robux_amount",label:"Jumlah Robux",min:1,max:9,placeholder:"Contoh: 1000"},
      {id:"discount_code",label:"Kode diskon (opsional)",required:false,max:32}
    ]);
  }

  if (type===3 && customId==="storefront_buy_limited") {
    return modal("storefront_limited_modal","Pembelian Limited Item",[
      {id:"roblox_username",label:"Username Roblox",min:3,max:20},
      {id:"item_name",label:"Nama Limited Item",min:2,max:100},
      {id:"quantity",label:"Jumlah",min:1,max:4,placeholder:"1"},
      {id:"discount_code",label:"Kode diskon (opsional)",required:false,max:32}
    ]);
  }

  if (type===5 && (customId==="storefront_robux_modal" || customId==="storefront_limited_modal")) {
    const roblox=getValue(interaction,"roblox_username");
    const code=getValue(interaction,"discount_code");
    if (!/^[A-Za-z0-9_]{3,20}$/.test(roblox)) return reply("Username Roblox tidak valid. Gunakan 3-20 karakter huruf, angka, atau underscore.");
    const check=await coupon(env,code);
    if (!check.ok) return reply(check.error);

    let data;
    let ticketType;
    if (customId==="storefront_robux_modal") {
      const amount=Number(getValue(interaction,"robux_amount"));
      if (!Number.isSafeInteger(amount) || amount<1 || amount>100000000) return reply("Jumlah Robux harus bilangan bulat 1 sampai 100.000.000.");
      data={roblox_username:roblox,robux_amount:amount,discount_code:check.code};
      ticketType="robux";
    } else {
      const itemName=getValue(interaction,"item_name");
      const quantity=Number(getValue(interaction,"quantity") || 1);
      if (itemName.length<2 || itemName.length>100) return reply("Nama Limited Item wajib diisi, maksimal 100 karakter.");
      if (!Number.isSafeInteger(quantity) || quantity<1 || quantity>1000) return reply("Jumlah item harus bilangan bulat 1 sampai 1.000.");
      data={roblox_username:roblox,item_name:itemName,quantity,discount_code:check.code};
      ticketType="limited_item";
    }

    ctx.waitUntil(
      createTicket(env,interaction,ticketType,data)
        .then(ticket=>followup(env,interaction,{content:"Tiket berhasil dibuat: <#"+ticket.channel+">. ID #"+ticket.id}))
        .catch(error=>{
          console.error("Storefront ticket creation failed",error);
          return followup(env,interaction,{content:"Gagal membuat tiket: "+String(error.message || "Kesalahan server").slice(0,300)}).catch(()=>{});
        })
    );
    return Response.json({type:5,data:{flags:64}});
  }

  if (type===3 && customId.startsWith("storefront_claim:")) {
    const id=customId.slice("storefront_claim:".length);
    if (!await isAdmin(env,userId)) return reply("Hanya Admin terdaftar yang dapat Claim tiket.");

    // Acknowledge the interaction immediately. Claim processing performs several
    // Discord API calls and can exceed Discord's 3-second initial response limit.
    ctx.waitUntil((async()=>{
      try {
        const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND status='awaiting_claim'").bind(id).first();
        if (!ticket) {
          await followup(env,interaction,{content:"Tiket tidak ditemukan atau sudah di-Claim Admin lain.",flags:64});
          return;
        }
        const check=await coupon(env,ticket.discount_code);
        if (!check.ok) {
          await followup(env,interaction,{content:check.error+" Minta pembeli membuat tiket baru tanpa kode tersebut.",flags:64});
          return;
        }
        const nextStatus="awaiting_price";
        const claimed=await env.DB.prepare(
          "UPDATE storefront_tickets SET claimed_by=?,claimed_at=CURRENT_TIMESTAMP,status=?,subtotal_idr=0,code_discount_percent=?,code_discount_idr=0,total_idr=0,updated_at=CURRENT_TIMESTAMP WHERE id=? AND claimed_by IS NULL AND status='awaiting_claim'"
        ).bind(userId,nextStatus,check.percent,id).run();
        if (Number(claimed.meta?.changes || 0)!==1) {
          await followup(env,interaction,{content:"Tiket sudah di-Claim Admin lain atau sudah diproses.",flags:64});
          return;
        }

        if(interaction.message?.id && interaction.channel_id) {
          await sendDiscord(env,"/channels/"+interaction.channel_id+"/messages/"+interaction.message.id,env.DISCORD_BOT_TOKEN,{method:"DELETE"})
            .catch(error=>{if(error.status!==404)console.error("Claim message deletion failed",error)});
        }
        await env.DB.prepare("DELETE FROM settings WHERE key=?").bind("claim_ticket_message:"+id).run();
        await refreshClaimPanel(env).catch(error=>console.error("Claim panel refresh failed",error));

        const ui=await getUiConfig(env);
        await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
          method:"POST",
          body:JSON.stringify({
            content:renderText(ui.texts.welcome_thread_body,{
              buyer:"<@"+ticket.buyer_id+">",
              admin:"<@"+userId+">",
              order_id:id,
              service:ticket.ticket_type==="robux"?"Robux":"Limited Item",
              roblox_username:ticket.roblox_username
            }),
            allowed_mentions:{parse:[]}
          })
        });

        const adminPanel=await createAdminTicketPanel(env,{...ticket,claimed_by:userId},interaction);
        await followup(env,interaction,{
          content:"Tiket #"+id+" berhasil di-Claim. Panel Admin tersedia di private thread pada Admin Claim Channel: <#"+adminPanel.thread.id+">.",
          flags:64,allowed_mentions:{parse:[]}
        });
      } catch(error) {
        console.error("Storefront claim processing failed",error);
        await followup(env,interaction,{
          content:"Tiket #"+id+" berhasil di-Claim, tetapi private thread Admin gagal dibuat. Kontrol sementara hanya terlihat oleh kamu. Periksa izin Create Private Threads, Manage Threads, dan akses Admin.",
          flags:64,
          components:[{type:1,components:[
            {type:2,style:1,label:"Tetapkan Harga",custom_id:"storefront_set_price:"+id},
            {type:2,style:5,label:"Buka Thread Tiket",url:"https://discord.com/channels/"+interaction.guild_id+"/"+(await env.DB.prepare("SELECT ticket_channel_id FROM storefront_tickets WHERE id=?").bind(id).first())?.ticket_channel_id},
            {type:2,style:4,label:"Close Tiket",custom_id:"storefront_close:"+id}
          ]}],
          allowed_mentions:{parse:[]}
        }).catch(followupError=>console.error("Claim error follow-up failed",followupError));
      }
    })());

    return Response.json({type:5,data:{flags:64}});
  }

  if (type===3 && customId.startsWith("storefront_set_price:")) {
    const id=customId.slice("storefront_set_price:".length);
    if (!await isAdmin(env,userId)) return reply("Akses ditolak. Hanya Admin terdaftar yang dapat menentukan harga.");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND claimed_by=? AND status='awaiting_price'").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak ditemukan atau bukan hasil Claim kamu.");
    const isRobux=ticket.ticket_type==="robux";
    return modal("storefront_price_modal:"+id,isRobux?"Tetapkan Harga Robux":"Tetapkan Harga Limited Item",[
      {id:"unit_price",label:isRobux?"Harga per 1 Robux (Rupiah)":"Harga per item (Rupiah)",min:1,max:12,placeholder:isRobux?"Contoh: 13":"Contoh: 150000"}
    ]);
  }

  if (type===5 && customId.startsWith("storefront_price_modal:")) {
    const id=customId.slice("storefront_price_modal:".length);
    if (!await isAdmin(env,userId)) return reply("Akses ditolak.");
    const price=Number(getValue(interaction,"unit_price"));
    if (!Number.isSafeInteger(price) || price<1 || price>100000000000) return reply("Harga satuan harus bilangan bulat positif.");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND claimed_by=? AND status='awaiting_price'").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak valid atau sudah diproses.");
    const check=await coupon(env,ticket.discount_code);
    if (!check.ok) return reply(check.error+" Minta pembeli membuat tiket baru tanpa kode tersebut.");
    const billableQuantity=ticket.ticket_type==="robux"?Number(ticket.robux_amount):Number(ticket.quantity);
    const subtotal=price*billableQuantity;
    if (!Number.isSafeInteger(subtotal) || subtotal<1) return reply("Total harga pesanan terlalu besar atau tidak valid.");
    const discount=Math.round(subtotal*check.percent/100);
    const total=subtotal-discount;
    const update=await env.DB.prepare(
      "UPDATE storefront_tickets SET unit_price_idr=?,subtotal_idr=?,code_discount_percent=?,code_discount_idr=?,total_idr=?,status='awaiting_buyer_confirmation',updated_at=CURRENT_TIMESTAMP WHERE id=? AND claimed_by=? AND status='awaiting_price'"
    ).bind(price,subtotal,check.percent,discount,total,id,userId).run();
    if (Number(update.meta?.changes || 0)!==1) return reply("Harga gagal disimpan. Tiket mungkin sudah diproses.");
    const updatedTicket={...ticket,unit_price_idr:price,subtotal_idr:subtotal};
    try {
      await sendBuyerPriceConfirmation(env,updatedTicket,total,check.percent,discount);
    } catch(error) {
      console.error("Thread price confirmation failed",error);
      await env.DB.prepare("UPDATE storefront_tickets SET status='awaiting_price',updated_at=CURRENT_TIMESTAMP WHERE id=? AND claimed_by=? AND status='awaiting_buyer_confirmation'").bind(id,userId).run();
      return reply("Harga tersimpan, tetapi pesan konfirmasi gagal dikirim ke thread. Coba tetapkan harga lagi.");
    }
    return Response.json({type:4,data:{
      content:"**Penetapan harga berhasil disimpan.**\nAdmin penanggung jawab: <@"+userId+">\nTicket ID: #"+id+"\n"+priceQuoteLines(updatedTicket,total,check.percent,discount).join("\n")+"\n\nRincian harga sudah dikirim ke thread tiket. Panel ini hanya terlihat oleh Admin yang melakukan Claim.",
      flags:64,
      allowed_mentions:{parse:[]}
    }});
  }

  if (type===3 && customId.startsWith("storefront_confirm:")) {
    const id=customId.slice("storefront_confirm:".length);
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='awaiting_buyer_confirmation'").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak ditemukan atau bukan milikmu.");
    const consumed=await consumeCouponAndConfirm(env,ticket);
    if (!consumed.ok) return reply(consumed.error);
    const paymentTicket={...ticket,status:"pending_payment"};
    try {
      await showPaymentInstructions(env,{...interaction,channel_id:ticket.ticket_channel_id},paymentTicket);
      if(interaction.message?.id && interaction.channel_id) {
        await sendDiscord(env,"/channels/"+interaction.channel_id+"/messages/"+interaction.message.id,env.DISCORD_BOT_TOKEN,{method:"DELETE"})
          .catch(error=>console.error("Price confirmation message cleanup failed",error));
      }
    } catch(error) {
      console.error("Payment instructions delivery failed",error);
      const reverted=await rollbackBuyerConfirmation(env,ticket).catch(rollbackError=>{
        console.error("Buyer confirmation rollback failed",rollbackError);
        return false;
      });
      return reply(reverted
        ? "Harga belum dapat diproses karena instruksi pembayaran gagal dikirim. Status dikembalikan. Tekan Konfirmasi Harga lagi beberapa saat."
        : "Instruksi pembayaran gagal dikirim dan status tiket perlu diperiksa Admin. Hubungi Admin sebelum melakukan pembayaran.");
    }
    return reply("Harga berhasil dikonfirmasi. Metode pembayaran dan tombol upload bukti sudah tersedia di thread <#"+ticket.ticket_channel_id+">.");
  }

  if (type===3 && customId.startsWith("storefront_payment:")) {
    const parts=customId.split(":");
    const methodId=parts[1];
    const id=parts[2];
    const ticket=await env.DB.prepare("SELECT id FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='pending_payment'").bind(id,userId).first();
    if (!ticket) return reply("Metode pembayaran hanya dapat dibuka oleh pemilik tiket.");
    const raw=await setting(env,"payment_methods_json","[]");
    let methods=[];
    try { methods=JSON.parse(raw); if (!Array.isArray(methods)) methods=[]; } catch {}
    const method=methods.find(item=>String(item.id)===methodId);
    if (!method) return reply("Metode pembayaran tidak tersedia.");
    if(!interaction.message?.id) return reply("Panel pembayaran tidak ditemukan. Muat ulang pesan pembayaran.");
    ctx.waitUntil(updatePaymentMethodPanel(env,interaction,method,id).catch(error=>console.error("Payment method panel update failed",error)));
    return Response.json({type:6});
  }

  if (type===3 && customId.startsWith("storefront_payment_back:")) {
    const id=customId.slice("storefront_payment_back:".length);
    const ticket=await env.DB.prepare("SELECT id,total_idr FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='pending_payment'").bind(id,userId).first();
    if(!ticket) return reply("Panel pembayaran hanya dapat digunakan oleh pemilik tiket.");
    if(!interaction.message?.id) return reply("Panel pembayaran tidak ditemukan. Muat ulang pesan pembayaran.");
    ctx.waitUntil(restorePaymentMethodsPanel(env,interaction,ticket).catch(error=>console.error("Payment methods panel restore failed",error)));
    return Response.json({type:6});
  }

  if (type===3 && customId.startsWith("storefront_proof:")) {
    const id=customId.slice("storefront_proof:".length);
    const ticket=await env.DB.prepare("SELECT id FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='pending_payment'").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak ditemukan atau sudah diproses.");
    return Response.json({
      type:9,
      data:{
        custom_id:"storefront_proof_modal:"+id,
        title:"Kirim Bukti Pembayaran",
        components:[{
          type:18,
          label:"Screenshot bukti pembayaran",
          description:"Unggah satu gambar bukti pembayaran. Format gambar didukung.",
          component:{type:19,custom_id:"proof_file",min_values:1,max_values:1,required:true,file_types:["image"]}
        }]
      }
    });
  }

  if (type===5 && customId.startsWith("storefront_proof_modal:")) {
    const id=customId.slice("storefront_proof_modal:".length);
    const upload=findModalComponent(interaction.data?.components,"proof_file");
    const attachmentId=upload?.values?.[0];
    const attachment=attachmentId ? interaction.data?.resolved?.attachments?.[attachmentId] : null;
    if (!attachment || !String(attachment.content_type || "").startsWith("image/")) return reply("Bukti harus berupa file gambar.");
    const maxSize=Math.min(8*1024*1024,Number(interaction.attachment_size_limit || 8*1024*1024));
    if (!Number.isFinite(Number(attachment.size)) || Number(attachment.size)<1 || Number(attachment.size)>maxSize) return reply("Ukuran gambar terlalu besar. Batas upload sistem 8 MB atau mengikuti batas Discord yang lebih rendah.");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='pending_payment'").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak valid atau sudah diproses.");
    const buyerChannel=await setting(env,"buyer_list_channel_id");
    if (!/^[0-9]{15,22}$/.test(buyerChannel)) return reply("Buyer List Channel belum dikonfigurasi. Hubungi Admin.");
    let bytes;
    try {
      const download=await fetch(attachment.url);
      if (!download.ok) throw new Error("Gagal mengambil file upload dari Discord.");
      bytes=await download.arrayBuffer();
      if (bytes.byteLength<1 || bytes.byteLength>maxSize) throw new Error("Ukuran file upload tidak valid.");
    } catch (error) {
      console.error("Storefront proof download failed",error);
      return reply("File bukti tidak dapat dibaca. Coba unggah ulang gambar.");
    }
    const changed=await env.DB.prepare(
      "UPDATE storefront_tickets SET proof_url=?,status='proof_submitted',updated_at=CURRENT_TIMESTAMP WHERE id=? AND buyer_id=? AND status='pending_payment'"
    ).bind(String(attachment.url || ""),id,userId).run();
    if (Number(changed.meta?.changes || 0)!==1) return reply("Bukti gagal disimpan. Tiket mungkin sudah diproses.");
    try {
      const posted=await sendProofToOwner(env,ticket,attachment,bytes);
      const permanentUrl=posted?.attachments?.[0]?.url || attachment.url;
      await env.DB.prepare("UPDATE storefront_tickets SET proof_url=?,proof_message_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted'").bind(String(permanentUrl),String(posted?.id||""),id).run();
    } catch (error) {
      await env.DB.prepare("UPDATE storefront_tickets SET proof_url='',status='pending_payment',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted'").bind(id).run().catch(()=>{});
      console.error("Storefront proof forwarding failed",error);
      return reply("Bukti belum berhasil diteruskan ke Owner. Coba kirim ulang beberapa saat lagi.");
    }
    return reply("Bukti pembayaran berhasil diunggah ke Buyer List dan menunggu pemeriksaan Owner.");
  }

  if (type===3 && (customId.startsWith("storefront_paid:") || customId.startsWith("storefront_failed:"))) {
    const id=customId.split(":")[1];
    if (!await isOwner(env,userId) && !await isAdmin(env,userId)) return reply("Hanya Admin atau Owner yang dapat memutuskan pembayaran.");
    const success=customId.startsWith("storefront_paid:");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND status='proof_submitted'").bind(id).first();
    if (!ticket) return reply("Tiket sudah diproses atau tidak ditemukan.");
    const nextStatus=success ? "completed" : "cancelled";
    const decision=await env.DB.prepare(
      "UPDATE storefront_tickets SET status=?,owner_decision_by=?,owner_decision_at=CURRENT_TIMESTAMP,completed_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE completed_at END,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted'"
    ).bind(nextStatus,userId,nextStatus,id).run();
    if (Number(decision.meta?.changes || 0)!==1) return reply("Tiket sudah diputuskan sebelumnya.");
    const notice=success
      ? "Pembayaran diterima. Pesanan #"+id+" selesai. Terima kasih!"
      : "Pembayaran untuk pesanan #"+id+" ditolak Owner. Hubungi Admin jika ada kesalahan.";
    const proofChannel=await setting(env,"buyer_list_channel_id");
    if(ticket.proof_message_id && /^[0-9]{15,22}$/.test(proofChannel)) {
      await sendDiscord(env,"/channels/"+proofChannel+"/messages/"+ticket.proof_message_id,env.DISCORD_BOT_TOKEN,{
        method:"PATCH",body:JSON.stringify({components:[]})
      }).catch(error=>console.error("Could not remove payment decision buttons",error));
    }
    await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",body:JSON.stringify({content:notice,allowed_mentions:{parse:[]}})
    }).catch(error=>console.error("Could not notify storefront thread",error));
    if (success) {
      try {
        await notifyBuyerForReview(env,ticket);
      } catch (error) {
        console.error("Storefront thread rating prompt failed",error);
        await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
          method:"POST",body:JSON.stringify({content:"Pembayaran telah diterima. Bot gagal mengirim tombol rating. Hubungi Admin untuk bantuan."})
        }).catch(()=>{});
      }
    }
    return Response.json({type:4,data:{
      content:"Keputusan pembayaran tersimpan untuk tiket #"+id+". Gunakan tombol Close Tiket pada Panel Admin di private thread Admin Claim Channel untuk menutup Thread pembeli.",
      flags:64,
      allowed_mentions:{parse:[]}
    }});
  }

  if (type===3 && customId.startsWith("storefront_rate:")) {
    const [,rawStars,id]=customId.split(":");
    const stars=Number(rawStars);
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='completed'").bind(id,userId).first();
    if(!ticket) return reply("Pesanan selesai tidak ditemukan atau bukan milikmu.");
    const existing=await env.DB.prepare("SELECT 1 FROM storefront_reviews WHERE ticket_id=?").bind(id).first();
    if(existing) return reply("Rating untuk pesanan ini sudah pernah dikirim.");
    const ui=await getUiConfig(env);
    const title=renderText(ui.texts.feedback_modal_title,{stars,order_id:id}).slice(0,45);
    return modal("storefront_feedback_modal:"+id+":"+stars,title,[
      {id:"feedback",label:ui.texts.feedback_field_label,required:false,max:500,placeholder:ui.texts.feedback_placeholder,paragraph:true}
    ]);
  }

  if (type===3 && customId.startsWith("storefront_close_panel:")) {
    const id=customId.slice("storefront_close_panel:".length);
    if(!await isAdmin(env,userId) && !await isOwner(env,userId)) return reply("Panel Close Tiket hanya dapat dibuka oleh Admin atau Owner.");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=?").bind(id).first();
    if(!ticket) return reply("Tiket tidak ditemukan.");
    const closePayload=await closePanelPayload(env,ticket,ticket.status==="completed"?"Pembayaran diterima":"Pembayaran ditolak");
    return Response.json({type:4,data:closePayload});
  }

  if (type===3 && customId.startsWith("storefront_close:")) {
    const id=customId.slice("storefront_close:".length);
    if(!await isAdmin(env,userId) && !await isOwner(env,userId)) return reply("Hanya Admin atau Owner yang dapat menutup tiket.");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=?").bind(id).first();
    if(!ticket) return reply("Tiket tidak ditemukan.");
    if(!["completed","cancelled"].includes(ticket.status)) {
      const closed=await env.DB.prepare("UPDATE storefront_tickets SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status NOT IN ('completed','cancelled')").bind(id).run();
      if(Number(closed.meta?.changes||0)!==1) return reply("Status tiket berubah. Coba ulangi.");
    }
    const channelId=ticket.ticket_channel_id;
    ctx.waitUntil((async()=>{
      try {
        await sendDiscord(env,"/channels/"+channelId,env.DISCORD_BOT_TOKEN,{method:"DELETE"});
        const adminPanelThread=await setting(env,"admin_ticket_panel_thread:"+id,"");
        if(adminPanelThread) await sendDiscord(env,"/channels/"+adminPanelThread,env.DISCORD_BOT_TOKEN,{method:"DELETE"}).catch(error=>console.error("Admin panel thread cleanup failed",error));
        await env.DB.batch([
          env.DB.prepare("DELETE FROM settings WHERE key=?").bind("admin_ticket_panel_thread:"+id),
          env.DB.prepare("DELETE FROM settings WHERE key=?").bind("admin_ticket_panel_message:"+id)
        ]);
        await followup(env,interaction,{content:"Tiket #"+id+" berhasil ditutup. Thread pembeli dan private thread panel Admin telah dihapus."});
      } catch(error) {
        console.error("Storefront thread deletion failed",error);
        await followup(env,interaction,{content:"Status tiket sudah ditutup, tetapi thread gagal dihapus. Periksa izin Manage Threads bot. Detail: "+String(error.message||"Discord API error").slice(0,180)});
      }
    })());
    return Response.json({type:5,data:{flags:64}});
  }

  if (type===3 && customId.startsWith("storefront_review:")) {
    const id=customId.slice("storefront_review:".length);
    const ticket=await env.DB.prepare("SELECT id FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='completed'").bind(id,userId).first();
    if (!ticket) return reply("Tiket selesai tidak ditemukan atau bukan milikmu.");
    return modal("storefront_review_modal:"+id,"Rating Pembelian",[
      {id:"rating",label:"Rating 1 sampai 5",min:1,max:1,placeholder:"5"},
      {id:"comment",label:"Komentar (opsional)",required:false,max:500,paragraph:true}
    ]);
  }

  if (type===5 && (customId.startsWith("storefront_review_modal:") || customId.startsWith("storefront_feedback_modal:"))) {
    const feedbackFlow=customId.startsWith("storefront_feedback_modal:");
    const parts=customId.split(":");
    const id=feedbackFlow?parts[1]:customId.slice("storefront_review_modal:".length);
    const rating=feedbackFlow?Number(parts[2]):Number(getValue(interaction,"rating"));
    const comment=(feedbackFlow?getValue(interaction,"feedback"):getValue(interaction,"comment")).slice(0,500);
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='completed'").bind(id,userId).first();
    if (!ticket || !Number.isInteger(rating) || rating<1 || rating>5) return reply("Rating tidak valid atau tiket bukan milikmu.");
    const saved=await env.DB.prepare(
      "INSERT INTO storefront_reviews(ticket_id,buyer_id,buyer_name,rating,comment) VALUES(?,?,?,?,?) ON CONFLICT(ticket_id) DO NOTHING"
    ).bind(id,userId,ticket.buyer_name,rating,comment).run();
    if (Number(saved.meta?.changes || 0)!==1) return reply("Rating untuk tiket ini sudah pernah dikirim.");
    const reviewChannel=await setting(env,"review_channel_id");
    if (/^[0-9]{15,22}$/.test(reviewChannel)) {
      const message=await sendDiscord(env,"/channels/"+reviewChannel+"/messages",env.DISCORD_BOT_TOKEN,{
        method:"POST",
        body:JSON.stringify({
          embeds:[{
            title:"Review Pembelian",
            color:0x5865F2,
            description:"⭐".repeat(rating)+"\n"+(comment || "Tanpa komentar"),
            fields:[
              {name:"Pembeli",value:ticket.buyer_name || "Buyer",inline:true},
              {name:"Produk",value:ticket.ticket_type==="robux" ? Number(ticket.robux_amount).toLocaleString("id-ID")+" Robux" : ticket.item_name+" × "+ticket.quantity,inline:true}
            ],
            footer:{text:"Ticket #"+id}
          }],
          allowed_mentions:{parse:[]}
        })
      });
      await env.DB.prepare("UPDATE storefront_reviews SET published_message_id=? WHERE ticket_id=?").bind(message.id,id).run();
    }
    return reply("Terima kasih! Rating kamu tersimpan.");
  }

  return null;
}

async function followup(env, interaction, payload) {
  const applicationId=env.DISCORD_APPLICATION_ID || interaction.application_id;
  const response=await fetch("https://discord.com/api/v10/webhooks/"+applicationId+"/"+interaction.token,{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify(payload)
  });
  if (!response.ok) throw new Error("Discord follow-up failed: HTTP "+response.status);
}
