import { discordApi } from "./discord.js";
import { rupiah } from "./store.js";
import { canBuyerSubmitRating, canOwnerDecidePayment, needsPublishedReviewBeforeClose, canCloseTicket } from "./rating-flow.js";
import { applyButtonConfig, getUiConfig, renderText } from "./ui-config.js";
import {
  listCategories,
  getCategoryBySlug,
  buildModalRowsForStep,
  validateFieldAnswers,
  calculateServicePrice,
  buildMainMenuButtonRows,
  listPaymentMethods,
  saveTicketSnapshotAndFields,
  getTicketSnapshot,
  resolveTicketPricingMode,
  logPriceOffer,
  logTicketActivity,
  buildTicketProofSummary
} from "./services-v2.js";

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
  const onlyClaimerAndOwner=(await setting(env,"ticket_admin_only_claimer_and_owner","1"))!=="0";
  let admins;
  if(onlyClaimerAndOwner) {
    const ownerId=await setting(env,"owner_discord_id","");
    admins=[...new Set([String(ticket.claimed_by||""),String(ownerId||"")].filter(id=>/^[0-9]{15,22}$/.test(id)))];
  } else {
    admins=await adminThreadMembers(env);
  }
  if(!admins.length) throw new Error("Tidak ada Admin atau Owner untuk ditambahkan ke panel tiket.");
  const thread=await sendDiscord(env,"/channels/"+parent+"/threads",env.DISCORD_BOT_TOKEN,{
    method:"POST",body:JSON.stringify({name:("admin-"+ticket.id).slice(0,100),type:12,invitable:false,auto_archive_duration:1440})
  });
  try {
    for(const adminId of admins) await sendDiscord(env,"/channels/"+thread.id+"/thread-members/"+adminId,env.DISCORD_BOT_TOKEN,{method:"PUT",body:"{}"});
    const serviceLabel=ticket.service_name_snapshot||(ticket.ticket_type==="robux"?"Robux Visend":"Limited Item");
    const detail=ticket.ticket_type==="robux"
      ? Number(ticket.robux_amount).toLocaleString("id-ID")+" Robux"
      : (ticket.item_name||serviceLabel)+" × "+Number(ticket.quantity||1);
    const pricingMode=ticket.pricing_mode||"admin_per_unit";
    const actionButtons=[
      {type:2,style:5,label:"Buka Thread Tiket",url:"https://discord.com/channels/"+interaction.guild_id+"/"+ticket.ticket_channel_id}
    ];
    if(pricingMode==="buyer_proposal" && Number(ticket.proposed_price_idr||0)>0) {
      actionButtons.push({type:2,style:3,label:"Terima Pengajuan",custom_id:"storefront_accept_proposal:"+ticket.id});
      actionButtons.push({type:2,style:1,label:"Counteroffer Harga",custom_id:"storefront_set_price:"+ticket.id});
    } else if(pricingMode==="manual_fee") {
      actionButtons.push({type:2,style:1,label:"Tetapkan Fee Rekber",custom_id:"storefront_set_price:"+ticket.id});
    } else {
      actionButtons.push({type:2,style:1,label:ticket.ticket_type==="robux"?"Tetapkan/Ubah Harga":"Tetapkan Harga",custom_id:"storefront_set_price:"+ticket.id});
    }
    actionButtons.push({type:2,style:4,label:"Close Tiket",custom_id:"storefront_close:"+ticket.id});
    const proposalLine=pricingMode==="buyer_proposal" && Number(ticket.proposed_price_idr||0)>0
      ? "\nPengajuan Buyer: **"+rupiah(ticket.proposed_price_idr)+"**"
      : "";
    const message=await sendDiscord(env,"/channels/"+thread.id+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",body:JSON.stringify({
        content:"**Panel Admin · Tiket #"+ticket.id+"**\nLayanan: **"+serviceLabel+"**\nPembeli: <@"+ticket.buyer_id+">\nPesanan: "+detail+proposalLine+"\nAdmin Claim: <@"+String(ticket.claimed_by||"")+">\n\nPanel ini berada di private thread khusus Admin Claim & Owner.",
        components:[{type:1,components:actionButtons.slice(0,5)}],allowed_mentions:{parse:[]}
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
  const result=await env.DB.prepare("SELECT id,buyer_name,ticket_type,service_slug,service_name_snapshot,item_name,quantity,robux_amount FROM storefront_tickets WHERE status='awaiting_claim' ORDER BY created_at ASC").all();
  const tickets=result.results||[];
  const ui=await getUiConfig(env);
  const activeKeys=new Set();
  const label=ui.buttons.claim_button?.label||"Claim Tiket";
  const nl=String.fromCharCode(10);

  for(const ticket of tickets) {
    const key="claim_ticket_message:"+ticket.id;
    activeKeys.add(key);
    const serviceLabel=ticket.service_name_snapshot||(ticket.ticket_type==="robux"?"Robux Visend":"Limited Item");
    const detail=ticket.ticket_type==="robux"
      ? serviceLabel+" · "+Number(ticket.robux_amount).toLocaleString("id-ID")+" Robux"
      : serviceLabel+" · "+String(ticket.item_name||serviceLabel)+" × "+Number(ticket.quantity||1);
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

async function createTicket(env, interaction, category, answers, discountCheck = { code: "", percent: 0 }) {
  const user=interaction.member?.user || interaction.user || {};
  if (!/^[0-9]{15,22}$/.test(String(user.id || ""))) throw new Error("Discord User ID pembeli tidak valid.");
  const parent=await setting(env,"ticket_channel_id");
  if (!/^[0-9]{15,22}$/.test(parent)) throw new Error("Ticket Channel ID belum dikonfigurasi.");
  const admins=await adminThreadMembers(env);
  if (!admins.length) throw new Error("Belum ada Admin atau Owner yang terdaftar untuk menerima tiket.");

  const legacyType=category.legacy_ticket_type==="robux"?"robux":"limited_item";
  const slug=String(category.slug||legacyType);
  const serviceName=String(category.name||slug);
  const pricingMode=category.pricing_mode||"admin_per_unit";
  const prefix=slug.replace(/[^a-z0-9]/g,"-").slice(0,16)+"-";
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

    const roblox=String(answers.roblox_username||"");
    const robuxAmount=legacyType==="robux"?Math.max(0,Number(answers.robux_amount||0)):0;
    const quantity=legacyType==="robux"?1:Math.max(1,Number(answers.quantity||1));
    const itemName=legacyType==="robux"
      ? serviceName
      : String(answers.item_name||answers.ugc_service_type||serviceName).slice(0,100);
    const proposedPrice=pricingMode==="buyer_proposal"?Math.max(0,Number(answers.proposed_price_idr||0)):0;
    const discountCode=category.pricing?.allow_discount_code?String(discountCheck.code||""):"";

    await env.DB.prepare(
      `INSERT INTO storefront_tickets
       (id,buyer_id,buyer_name,ticket_channel_id,ticket_type,service_slug,service_name_snapshot,pricing_mode,roblox_username,item_name,quantity,robux_amount,proposed_price_idr,discount_code,status)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'awaiting_claim')`
    ).bind(
      id,user.id,String(user.global_name || user.username || "Buyer").slice(0,100),thread.id,
      legacyType,slug,serviceName,pricingMode,
      roblox,itemName,quantity,robuxAmount,proposedPrice,discountCode
    ).run();

    await saveTicketSnapshotAndFields(env,id,category,answers);
    if(pricingMode==="buyer_proposal" && proposedPrice>0) {
      await logPriceOffer(env,{
        ticketId:id,actorId:user.id,actorRole:"buyer",action:"proposal",
        unitPriceIdr:proposedPrice,quantity:1,subtotalIdr:proposedPrice,totalIdr:proposedPrice,
        note:String(answers.notes||""),status:"pending"
      });
    }
    await logTicketActivity(env,id,user.id,"buyer","ticket_created",{service_slug:slug,pricing_mode:pricingMode});

    const fieldLines=(category.fields||[])
      .filter(f=>answers[f.field_key] && f.field_key!=="discount_code")
      .map(f=>"**"+(f.label||f.field_key)+":** "+String(answers[f.field_key]).slice(0,300));
    let estimateLine="";
    if(pricingMode==="auto_per_unit") {
      const unitRate=Number(category.pricing?.default_unit_price_idr||13);
      const calc=calculateServicePrice({
        pricingMode:"auto_per_unit",
        unitPriceIdr:unitRate,
        quantity:robuxAmount,
        discountPercent:discountCheck.percent||0,
        allowDiscountCode:Boolean(category.pricing?.allow_discount_code)
      });
      if(calc.ok) estimateLine="\nEstimasi harga ("+rupiah(unitRate)+"/Robux): **"+rupiah(calc.total_idr)+"**";
    } else if(pricingMode==="buyer_proposal" && proposedPrice>0) {
      estimateLine="\nPengajuan harga Buyer: **"+rupiah(proposedPrice)+"** (menunggu keputusan Admin)";
    } else if(pricingMode==="manual_fee") {
      estimateLine="\nFee rekber akan ditentukan manual oleh Admin setelah Claim.";
    } else if(pricingMode==="admin_fixed") {
      estimateLine="\nHarga total akan ditentukan Admin setelah memeriksa permintaan.";
    } else {
      estimateLine="\nHarga satuan akan ditentukan Admin setelah Claim.";
    }
    const discountLine=category.pricing?.allow_discount_code
      ? "\nKode diskon: **"+(discountCode||"Tidak ada")+"**"
      : "";
    const welcomeText=renderText(category.messages?.welcome||"{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat.",{
      buyer:"<@"+user.id+">",
      service:serviceName,
      order_id:id,
      roblox_username:roblox
    });
    await sendDiscord(env,"/channels/"+thread.id+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",
      body:JSON.stringify({
        content:(welcomeText+"\n\n"+fieldLines.join("\n")+estimateLine+discountLine+"\n\nAdmin akan mengambil tiket melalui Claim Panel.").slice(0,1950),
        allowed_mentions:{parse:[]}
      })
    });
    try {
      await refreshClaimPanel(env);
    } catch (error) {
      // A temporary Claim Channel outage must not delete a valid buyer order.
      // The saved ticket can be surfaced by the Admin's manual panel sync.
      console.error("Claim panel refresh failed; ticket remains saved",error);
      await sendDiscord(env,"/channels/"+thread.id+"/messages",env.DISCORD_BOT_TOKEN,{
        method:"POST",
        body:JSON.stringify({
          content:"Pesanan sudah tersimpan. Panel antrean Admin sedang mengalami kendala sinkronisasi. Admin akan memperbaruinya melalui Control Panel.",
          allowed_mentions:{parse:[]}
        })
      }).catch(notifyError=>console.error("Claim panel fallback notice failed",notifyError));
    }
    return {id,channel:thread.id};
  } catch (error) {
    await env.DB.prepare("DELETE FROM storefront_tickets WHERE id=?").bind(id).run().catch(()=>{});
    await sendDiscord(env,"/channels/"+thread.id,env.DISCORD_BOT_TOKEN,{method:"DELETE"}).catch(()=>{});
    throw error;
  }
}

function priceQuoteLines(ticket,total,discountPercent,discountAmount) {
  const serviceLabel=ticket.service_name_snapshot||(ticket.ticket_type==="robux"?"Robux Visend":"Limited Item");
  const mode=ticket.pricing_mode||"admin_per_unit";
  let detail;
  if(mode==="manual_fee") {
    detail="Layanan: **"+serviceLabel+"**\nFee Rekber (Manual): **"+rupiah(ticket.unit_price_idr)+"**";
  } else if(mode==="buyer_proposal" || mode==="admin_fixed") {
    detail="Layanan: **"+serviceLabel+"**\nHarga ditetapkan: **"+rupiah(ticket.unit_price_idr)+"**";
  } else if(ticket.ticket_type==="robux") {
    detail="Layanan: **"+serviceLabel+"**\nJumlah Robux: **"+Number(ticket.robux_amount).toLocaleString("id-ID")+"**\nHarga per Robux: "+rupiah(ticket.unit_price_idr);
  } else {
    detail="Layanan: **"+serviceLabel+"**\nNama Item: **"+ticket.item_name+"**\nJumlah: **"+Number(ticket.quantity)+"**\nHarga per item: "+rupiah(ticket.unit_price_idr);
  }
  const lines=["**Penetapan Harga "+serviceLabel+" · #"+ticket.id+"**",detail,"Subtotal: "+rupiah(ticket.subtotal_idr)];
  if(Number(discountPercent||0)>0 || ticket.discount_code) {
    lines.push("Kode diskon: "+(ticket.discount_code||"Tidak ada")+" ("+discountPercent+"%)");
    lines.push("Diskon: -"+rupiah(discountAmount));
  }
  lines.push("Total bayar: **"+rupiah(total)+"**");
  return lines;
}
async function sendBuyerPriceConfirmation(env,ticket,total,discountPercent,discountAmount) {
  const lines=priceQuoteLines(ticket,total,discountPercent,discountAmount);
  const buttons=[{type:2,style:3,label:"Konfirmasi Harga",custom_id:"storefront_confirm:"+ticket.id}];
  if(["buyer_proposal","admin_fixed","manual_fee"].includes(ticket.pricing_mode)) {
    buttons.push({type:2,style:4,label:"Tolak Penawaran",custom_id:"storefront_reject:"+ticket.id});
  }
  await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
    method:"POST",
    body:JSON.stringify({
      content:"<@"+ticket.buyer_id+">\n"+lines.join("\n")+"\n\nPeriksa rincian harga. Tekan konfirmasi jika setuju.",
      components:[{type:1,components:buttons}],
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

async function sendPaymentPanel(env,path,payload,method="POST",methodImage="") {
  const configured=await applyButtonConfig(env,payload);
  const candidates=[
    {key:"store",value:await setting(env,"payment_store_image","")},
    {key:"method",value:String(methodImage||"")}
  ];
  const assets=[];
  for(const candidate of candidates) {
    const match=candidate.value.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if(!match) continue;
    const mime=match[1],ext=mime==="image/jpeg"?"jpg":mime.split("/")[1];
    const filename=(candidate.key==="store"?"image-store":"payment-method")+"."+ext;
    assets.push({key:candidate.key,mime,filename,data:match[2]});
  }
  if(!assets.length) {
    return discordApi(path,env.DISCORD_BOT_TOKEN,{method,body:JSON.stringify(configured)});
  }
  const container=configured.components?.find(component=>component.type===17);
  for(const asset of assets) {
    const description=asset.key==="store"?"IMAGE STORE":"Gambar metode pembayaran";
    const media=container?.components?.find(component=>component.type===12 && component.items?.[0]?.description===description);
    if(media) media.items[0].media.url="attachment://"+asset.filename;
  }
  const form=new FormData();
  form.append("payload_json",JSON.stringify({...configured,attachments:assets.map((asset,index)=>({id:index,filename:asset.filename}))}));
  assets.forEach((asset,index)=>{
    const binary=atob(asset.data),bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
    form.append("files["+index+"]",new Blob([bytes],{type:asset.mime}),asset.filename);
  });
  const response=await fetch("https://discord.com/api/v10"+path,{
    method,headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN},body:form
  });
  const raw=await response.text();
  if(!response.ok) throw new Error("Discord payment panel upload failed: HTTP "+response.status+" "+raw.slice(0,400));
  return raw?JSON.parse(raw):null;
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
    .replace(/\\r\\n/g,"\n").replace(/\\n/g,"\n").replace(/\\r/g,"\n");
  const body="Ticket ID: #"+ticketId+"\n\n"+instructions.slice(0,3500);
  const imageMatch=image.match(/^data:(image\/(?:png|jpeg|webp));base64,/);
  const imageUrl=imageMatch
    ? "attachment://payment-method."+(imageMatch[1]==="image/jpeg"?"jpg":imageMatch[1].split("/")[1])
    : (/^https:\/\//i.test(image)?image:"");
  const storeMatch=storeImage.match(/^data:(image\/(?:png|jpeg|webp));base64,/);
  const storeUrl=storeMatch
    ? "attachment://image-store."+(storeMatch[1]==="image/jpeg"?"jpg":storeMatch[1].split("/")[1])
    : (/^https:\/\//i.test(storeImage)?storeImage:"");
  const payload={
    flags:32768,content:null,
    components:paymentPanelV2(name,body,ticketId,paymentMethodActions(ticketId),imageUrl,storeUrl),
    allowed_mentions:{parse:[]}
  };
  const path="/channels/"+interaction.channel_id+"/messages/"+interaction.message.id;
  return sendPaymentPanel(env,path,payload,"PATCH",image);
}

async function restorePaymentMethodsPanel(env,interaction,ticket) {
  const methods=await listPaymentMethods(env,{enabledOnly:true});
  const intro=await setting(env,"payment_methods_intro","Silakan pilih metode pembayaran di bawah ini.");
  const after=await setting(env,"payment_after_text","Setelah membayar, kirim bukti pembayaran melalui tombol di bawah.");
  const ui=await getUiConfig(env);
  const storeImage=await setting(env,"payment_store_image","");
  const storeMatch=storeImage.match(/^data:(image\/(?:png|jpeg|webp));base64,/);
  const storeUrl=storeMatch
    ? "attachment://image-store."+(storeMatch[1]==="image/jpeg"?"jpg":storeMatch[1].split("/")[1])
    : (/^https:\/\//i.test(storeImage)?storeImage:"");
  const body="Ticket ID: #"+ticket.id+"\nTotal pembayaran: **"+rupiah(ticket.total_idr)+"**\n\n"+intro+"\n"+after;
  const payload={
    flags:32768,content:null,
    components:paymentPanelV2(renderText(ui.texts.payment_panel_title,{order_id:ticket.id}),body,ticket.id,paymentMethodRows(methods,ticket.id),"",storeUrl),
    allowed_mentions:{parse:[]}
  };
  return sendPaymentPanel(env,"/channels/"+interaction.channel_id+"/messages/"+interaction.message.id,payload,"PATCH");
}

async function showPaymentInstructions(env,interaction,ticket) {
  const ui=await getUiConfig(env);
  const intro=await setting(env,"payment_methods_intro","Silakan pilih metode pembayaran di bawah ini.");
  const after=await setting(env,"payment_after_text","Setelah membayar, kirim bukti pembayaran melalui tombol di bawah.");
  const methods=await listPaymentMethods(env,{enabledOnly:true});
  const storeImage=await setting(env,"payment_store_image","");
  const storeMatch=storeImage.match(/^data:(image\/(?:png|jpeg|webp));base64,/);
  const storeUrl=storeMatch
    ? "attachment://image-store."+(storeMatch[1]==="image/jpeg"?"jpg":storeMatch[1].split("/")[1])
    : (/^https:\/\//i.test(storeImage)?storeImage:"");
  const body="Pembeli: <@"+ticket.buyer_id+">\nTicket ID: #"+ticket.id+"\nHarga disetujui. Total pembayaran: **"+rupiah(ticket.total_idr)+"**\n\n"+intro+"\n"+after;
  const payload={
    flags:32768,content:null,
    components:paymentPanelV2(renderText(ui.texts.payment_panel_title,{order_id:ticket.id}),body,ticket.id,paymentMethodRows(methods,ticket.id),"",storeUrl),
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
  const savedFields=await env.DB.prepare(
    "SELECT label_snapshot,value_text FROM ticket_field_values WHERE ticket_id=? ORDER BY id ASC"
  ).bind(ticket.id).all().catch(()=>({results:[]}));
  const {serviceLabel,detail}=buildTicketProofSummary(ticket,savedFields.results||[]);
  const fields=[
    {name:"Pembeli",value:"<@"+ticket.buyer_id+">",inline:true},
    {name:"Layanan",value:serviceLabel,inline:true},
    {name:"Rincian pesanan",value:detail||"Tidak ada rincian tambahan."},
    {name:"Total",value:rupiah(ticket.total_idr),inline:true}
  ];
  if(ticket.roblox_username) fields.push({name:"Username Roblox",value:String(ticket.roblox_username).slice(0,100),inline:true});
  const payload={
    embeds:[{
      title:"Bukti Pembayaran #"+ticket.id,
      color:0x5865F2,
      fields,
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

async function sendRatingPromptToBuyerThread(env,ticket) {
  const key="ticket_rating_message:"+ticket.id;
  const saved=await env.DB.prepare("SELECT value,updated_at FROM settings WHERE key=?").bind(key).first();
  if(String(saved?.value||"").startsWith("sent:")) return String(saved.value).slice(5);
  const reservation=await env.DB.prepare(
    "INSERT INTO settings(key,value,updated_at) VALUES(?,'sending',CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='sending',updated_at=CURRENT_TIMESTAMP WHERE settings.value='failed' OR (settings.value='sending' AND datetime(settings.updated_at)<=datetime('now','-2 minutes'))"
  ).bind(key).run();
  if(Number(reservation.meta?.changes||0)!==1) {
    const latest=await setting(env,key,"");
    if(latest.startsWith("sent:")) return latest.slice(5);
    throw new Error("Pesan Rating sedang diproses. Coba lagi sebentar.");
  }
  try {
    const ui=await getUiConfig(env);
    const message=await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",
      body:JSON.stringify({
        nonce:"rating-"+ticket.id,
        enforce_nonce:true,
        content:"<@"+ticket.buyer_id+">\n**"+renderText(ui.texts.rating_title,{order_id:ticket.id})+"**\n"+renderText(ui.texts.rating_label,{user:ticket.buyer_name,order_id:ticket.id})+"\n\nSambil menunggu verifikasi Owner, silakan berikan penilaian untuk transaksi ini.",
        components:ratingComponents(ticket.id,ui),
        allowed_mentions:{parse:[]}
      })
    });
    await env.DB.prepare("UPDATE settings SET value=?,updated_at=CURRENT_TIMESTAMP WHERE key=?").bind("sent:"+message.id,key).run();
    return message.id;
  } catch(error) {
    await env.DB.prepare("UPDATE settings SET value='failed',updated_at=CURRENT_TIMESTAMP WHERE key=? AND value='sending'").bind(key).run().catch(()=>{});
    throw error;
  }
}

async function sendBuyerDecisionDM(env,ticket,success) {
  const content=success
    ? "Pembayaran untuk pesanan #"+ticket.id+" telah diterima Owner. Terima kasih telah berbelanja di DC STORE."
    : "Pembayaran untuk pesanan #"+ticket.id+" ditolak Owner. Silakan hubungi Admin DC STORE untuk tindak lanjut.";
  const dm=await sendDiscord(env,"/users/@me/channels",env.DISCORD_BOT_TOKEN,{
    method:"POST",body:JSON.stringify({recipient_id:ticket.buyer_id})
  });
  return sendDiscord(env,"/channels/"+dm.id+"/messages",env.DISCORD_BOT_TOKEN,{
    method:"POST",body:JSON.stringify({content,allowed_mentions:{parse:[]}})
  });
}

async function publishStorefrontReview(env,ticketId) {
  const review=await env.DB.prepare(
    "SELECT r.*,t.status AS ticket_status,t.payment_confirmation_status,t.ticket_type,t.robux_amount,t.item_name,t.quantity FROM storefront_reviews r JOIN storefront_tickets t ON t.id=r.ticket_id WHERE r.ticket_id=?"
  ).bind(ticketId).first();
  if(!review) throw new Error("Rating belum ditemukan di database.");
  if(review.ticket_status!=="completed" || review.payment_confirmation_status!=="accepted") return false;
  if(review.review_status==="published" && review.published_message_id) return true;

  const channel=await setting(env,"review_channel_id");
  if(!/^[0-9]{15,22}$/.test(channel)) throw new Error("Review Channel belum dikonfigurasi.");
  const reservation=await env.DB.prepare(
    "UPDATE storefront_reviews SET review_status='publishing',review_status_updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND published_message_id='' AND (review_status IN ('ready_to_publish','failed') OR (review_status='publishing' AND datetime(review_status_updated_at)<=datetime('now','-2 minutes')))"
  ).bind(ticketId).run();
  if(Number(reservation.meta?.changes||0)!==1) {
    const latest=await env.DB.prepare("SELECT review_status,published_message_id FROM storefront_reviews WHERE ticket_id=?").bind(ticketId).first();
    if(latest?.review_status==="published" && latest.published_message_id) return true;
    throw new Error("Publikasi Review sedang diproses atau belum siap. Coba ulangi Close beberapa saat lagi.");
  }

  try {
    const message=await sendDiscord(env,"/channels/"+channel+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",
      body:JSON.stringify({
        nonce:"review-"+ticketId,
        enforce_nonce:true,
        embeds:[{
          title:"Review Pembelian",
          color:0x5865F2,
          description:"⭐".repeat(Number(review.rating))+"\n"+(review.comment||"Tanpa komentar"),
          fields:[
            {name:"Pembeli",value:String(review.buyer_name||"Buyer").slice(0,256),inline:true},
            {name:"Produk",value:review.ticket_type==="robux"?Number(review.robux_amount).toLocaleString("id-ID")+" Robux":String(review.item_name||"Layanan")+" × "+Number(review.quantity||1),inline:true}
          ],
          footer:{text:"Ticket #"+ticketId}
        }],
        allowed_mentions:{parse:[]}
      })
    });
    await env.DB.prepare("UPDATE storefront_reviews SET published_message_id=?,review_status='published',review_status_updated_at=CURRENT_TIMESTAMP WHERE ticket_id=?").bind(message.id,ticketId).run();
    return true;
  } catch(error) {
    await env.DB.prepare("UPDATE storefront_reviews SET review_status='failed',review_status_updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND review_status='publishing'").bind(ticketId).run().catch(()=>{});
    throw error;
  }
}

export async function syncStorefrontMenu(env) {
  const channel=await setting(env,"ticket_channel_id");
  if (!/^[0-9]{15,22}$/.test(channel)) throw new Error("Ticket Channel ID belum dikonfigurasi.");
  const title=await setting(env,"storefront_menu_title","Pilih layanan yang ingin dibeli");
  const description=await setting(env,"storefront_menu_description","Pilih layanan di bawah ini untuk membuat tiket pesanan.");
  const banner=await setting(env,"storefront_menu_banner","");
  const old=await setting(env,"storefront_menu_message_id","");
  const categories=await listCategories(env,{enabledOnly:true});
  const buttonRows=buildMainMenuButtonRows(categories);
  const components=[];
  if (banner.toLowerCase().startsWith("https://")) components.push({type:12,items:[{media:{url:banner},description:"Store banner"}]});
  components.push({type:10,content:("## "+title+"\n"+description).slice(0,4000)});
  if(buttonRows.length) components.push(...buttonRows);
  else components.push({type:10,content:"Belum ada layanan aktif saat ini."});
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
    if (!await isAdmin(env,userId) && !await isOwner(env,userId)) return reply("Hanya Admin atau Owner yang dapat menyinkronkan Main Menu.");
    try {
      await syncStorefrontMenu(env);
      return reply("Main Menu berhasil disinkronkan. Pesan lama diperbarui jika masih tersedia.");
    } catch (error) {
      return reply(error.message || "Gagal menyinkronkan Main Menu.");
    }
  }

  if(type===3 && customId.startsWith("limited_order:")) {
    const [,kind,rawId]=customId.split(":");
    const product=kind==="manual"
      ? await env.DB.prepare("SELECT id,name,stock,price_idr FROM products WHERE id=? AND active=1").bind(Number(rawId)).first()
      : await env.DB.prepare("SELECT item_id AS id,name,stock,price_idr FROM limited_inventory_items WHERE item_id=?").bind(String(rawId)).first();
    if(!product) return reply("Produk tidak ditemukan atau sudah tidak tersedia.");
    if(Number(product.stock||0)<1) return reply("Stok produk sedang kosong.");
    if(Number(product.price_idr||0)<1) return reply("Harga produk belum ditetapkan Admin. Silakan hubungi Admin.");
    const category=await getCategoryBySlug(env,"limited_item");
    if(!category || Number(category.enabled)===0) return reply("Layanan Limited Item sedang tidak tersedia.");
    const draftId=crypto.randomUUID().replaceAll("-","").slice(0,16);
    const seed={item_name:String(product.name),listing_product_kind:kind,listing_product_id:String(product.id)};
    await env.DB.prepare("INSERT INTO ticket_form_drafts(id,buyer_id,category_slug,answers_json,step,expires_at) VALUES(?,?,?,?,0,?)")
      .bind(draftId,userId,"limited_item",JSON.stringify(seed),Math.floor(Date.now()/1000)+900).run();
    const {rows}=buildModalRowsForStep(category.fields,1);
    for(const row of rows) for(const input of row.components||[]) {
      if(input.custom_id==="item_name") input.value=String(product.name).slice(0,100);
      if(input.custom_id==="quantity") input.value="1";
    }
    return Response.json({type:9,data:{custom_id:"storefront_svc_modal:limited_item:1:"+draftId,title:"Order "+String(product.name).slice(0,28),components:rows}});
  }

  const isMenuClick = type===3 && (customId==="storefront_buy_robux" || customId==="storefront_buy_limited" || customId.startsWith("storefront_svc:"));
  if (isMenuClick) {
    const enabled=await setting(env,"main_menu_enabled","1");
    if(enabled==="0") {
      const ui=await getUiConfig(env);
      const notice=String(ui.texts.main_menu_disabled_notice||"Free usage ran out. Get Premium for more usage.").slice(0,1900);
      return reply(notice);
    }
    const targetSlug=customId==="storefront_buy_robux"
      ? "robux_visend"
      : customId==="storefront_buy_limited"
        ? "limited_item"
        : customId.slice("storefront_svc:".length);
    const category=await getCategoryBySlug(env,targetSlug);
    if(!category || Number(category.enabled)===0) {
      return reply("Layanan ini sedang dinonaktifkan dan tidak menerima pesanan baru.");
    }
    const {rows}=buildModalRowsForStep(category.fields,1);
    if(!rows.length) {
      return reply("Formulir untuk layanan **"+category.name+"** belum dikonfigurasi. Hubungi Admin.");
    }
    return Response.json({
      type:9,
      data:{
        custom_id:"storefront_svc_modal:"+category.slug+":1",
        title:("Pesan "+category.name).slice(0,45),
        components:rows
      }
    });
  }

  if (type===3 && customId.startsWith("storefront_form_next:")) {
    const draftId=customId.slice("storefront_form_next:".length);
    const draft=await env.DB.prepare("SELECT * FROM ticket_form_drafts WHERE id=? AND buyer_id=? AND expires_at>?").bind(draftId,userId,Math.floor(Date.now()/1000)).first().catch(()=>null);
    if(!draft) return reply("Draft formulir tidak ditemukan atau sudah kedaluwarsa.");
    const category=await getCategoryBySlug(env,draft.category_slug);
    if(!category || Number(category.enabled)===0) return reply("Layanan ini sedang dinonaktifkan.");
    const nextStep=Number(draft.step||1)+1;
    const {rows}=buildModalRowsForStep(category.fields,nextStep);
    if(!rows.length) return reply("Tidak ada field tambahan untuk diisi.");
    return Response.json({
      type:9,
      data:{
        custom_id:"storefront_svc_modal:"+category.slug+":"+nextStep+":"+draftId,
        title:("Lanjut "+category.name).slice(0,45),
        components:rows
      }
    });
  }

  const isLegacyModal = type===5 && (customId==="storefront_robux_modal" || customId==="storefront_limited_modal");
  const isDynamicModal = type===5 && customId.startsWith("storefront_svc_modal:");
  if (isLegacyModal || isDynamicModal) {
    let targetSlug, step=1, draftId="";
    if(isLegacyModal) {
      targetSlug=customId==="storefront_robux_modal"?"robux_visend":"limited_item";
    } else {
      const parts=customId.split(":");
      targetSlug=parts[1]||"";
      step=Number(parts[2]||1);
      draftId=parts[3]||"";
    }
    const category=await getCategoryBySlug(env,targetSlug);
    if(!category || Number(category.enabled)===0) return reply("Layanan ini sedang dinonaktifkan dan tidak menerima pesanan baru.");

    let accumulated={};
    if(draftId) {
      const draft=await env.DB.prepare("SELECT answers_json FROM ticket_form_drafts WHERE id=? AND buyer_id=? AND expires_at>?").bind(draftId,userId,Math.floor(Date.now()/1000)).first().catch(()=>null);
      if(!draft) return reply("Draft formulir sudah kedaluwarsa atau tidak ditemukan. Silakan mulai pesanan dari awal.");
      if(draft.answers_json) { try { accumulated=JSON.parse(draft.answers_json)||{}; } catch {} }
    }
    const {fieldsInStep,hasMore}=buildModalRowsForStep(category.fields,step);
    const stepRaw={};
    for(const f of fieldsInStep) stepRaw[f.field_key]=getValue(interaction,f.field_key);
    const validated=validateFieldAnswers(fieldsInStep,stepRaw,category.pricing||{});
    if(!validated.ok) return reply("Input tidak valid:\n• "+validated.errors.join("\n• "));
    const merged={...accumulated,...validated.cleaned};

    if(hasMore) {
      const nextDraftId=draftId||crypto.randomUUID().replaceAll("-","").slice(0,16);
      const expiresAt=Math.floor(Date.now()/1000)+900;
      await env.DB.prepare(
        "INSERT INTO ticket_form_drafts(id,buyer_id,category_slug,answers_json,step,expires_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET answers_json=excluded.answers_json,step=excluded.step,expires_at=excluded.expires_at"
      ).bind(nextDraftId,userId,category.slug,JSON.stringify(merged),step,expiresAt).run();
      return Response.json({
        type:4,
        data:{
          content:"Langkah "+step+" tersimpan untuk **"+category.name+"**. Tekan tombol di bawah untuk melanjutkan sisa formulir.",
          flags:64,
          components:[{type:1,components:[{type:2,style:1,label:"Lanjut Formulir",custom_id:"storefront_form_next:"+nextDraftId}]}],
          allowed_mentions:{parse:[]}
        }
      });
    }

    if(draftId) {
      await env.DB.prepare("DELETE FROM ticket_form_drafts WHERE id=?").bind(draftId).run().catch(()=>{});
    }

    if(category.slug==="limited_item" && merged.listing_product_id) {
      const selected=merged.listing_product_kind==="manual"
        ? await env.DB.prepare("SELECT name,stock,price_idr FROM products WHERE id=? AND active=1").bind(Number(merged.listing_product_id)).first()
        : await env.DB.prepare("SELECT name,stock,price_idr FROM limited_inventory_items WHERE item_id=?").bind(String(merged.listing_product_id)).first();
      const requested=Math.max(1,Number(merged.quantity||1));
      if(!selected || Number(selected.price_idr||0)<1) return reply("Produk sudah tidak tersedia atau harganya belum ditetapkan.");
      if(requested>Number(selected.stock||0)) return reply("Stok "+String(selected.name||"produk")+" tersisa "+Number(selected.stock||0)+". Kurangi jumlah pesanan.");
      merged.item_name=String(selected.name||merged.item_name||"Limited Item");
    }
    const code=category.pricing?.allow_discount_code ? String(merged.discount_code||"") : "";
    const check=await coupon(env,code);
    if (!check.ok) return reply(check.error);
    merged.discount_code=check.code;

    ctx.waitUntil(
      createTicket(env,interaction,category,merged,check)
        .then(async ticket=>{
          if(merged.listing_product_id) {
            await env.DB.prepare("INSERT INTO ticket_field_values(ticket_id,field_key,label_snapshot,field_type,value_text) VALUES(?,?,?,?,?)")
              .bind(ticket.id,"listing_product_id","Listing Product ID","short_text",String(merged.listing_product_kind||"inventory")+":"+String(merged.listing_product_id)).run().catch(error=>console.error("Listing product reference log failed",error));
          }
          return followup(env,interaction,{content:"Tiket berhasil dibuat: <#"+ticket.channel+">. ID #"+ticket.id});
        })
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
        const snapshot=await getTicketSnapshot(env,id);
        const serviceLabel=ticket.service_name_snapshot||snapshot?.name||(ticket.ticket_type==="robux"?"Robux Visend":"Limited Item");
        const claimTemplate=snapshot?.messages?.claim_notice||ui.texts.welcome_thread_body;
        await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
          method:"POST",
          body:JSON.stringify({
            content:renderText(claimTemplate,{
              buyer:"<@"+ticket.buyer_id+">",
              admin:"<@"+userId+">",
              order_id:id,
              service:serviceLabel,
              roblox_username:ticket.roblox_username
            }),
            allowed_mentions:{parse:[]}
          })
        });
        await logTicketActivity(env,id,userId,"admin","ticket_claimed",{service_slug:ticket.service_slug||""});

        // Only V2 tickets with a saved snapshot may use automatic pricing.
        // Legacy Robux tickets retain the original Admin-set per-Robux price flow.
        const effectiveMode=resolveTicketPricingMode(ticket,snapshot);
        const autoRate=Number(snapshot?.pricing?.default_unit_price_idr || 0);
        const autoQuoteEnabled=Boolean(snapshot && snapshot.ticket_rules?.auto_quote_on_claim!==false);
        const allowDiscount=Boolean(snapshot?.pricing?.allow_discount_code);
        if(effectiveMode==="auto_per_unit" && autoQuoteEnabled && autoRate>0) {
          const calc=calculateServicePrice({
            pricingMode:"auto_per_unit",
            unitPriceIdr:autoRate,
            quantity:Number(ticket.robux_amount||ticket.quantity||1),
            discountPercent:check.percent,
            allowDiscountCode:Boolean(allowDiscount)
          });
          if(calc.ok) {
            await env.DB.prepare(
              "UPDATE storefront_tickets SET unit_price_idr=?,subtotal_idr=?,code_discount_percent=?,code_discount_idr=?,total_idr=?,status='awaiting_buyer_confirmation',updated_at=CURRENT_TIMESTAMP WHERE id=? AND claimed_by=?"
            ).bind(calc.unit_price_idr,calc.subtotal_idr,calc.discount_percent,calc.discount_idr,calc.total_idr,id,userId).run();
            const quotedTicket={...ticket,claimed_by:userId,unit_price_idr:calc.unit_price_idr,subtotal_idr:calc.subtotal_idr,total_idr:calc.total_idr,pricing_mode:effectiveMode,service_name_snapshot:serviceLabel};
            await logPriceOffer(env,{
              ticketId:id,actorId:userId,actorRole:"system",action:"auto_quote",
              unitPriceIdr:calc.unit_price_idr,quantity:calc.quantity,subtotalIdr:calc.subtotal_idr,
              discountPercent:calc.discount_percent,discountIdr:calc.discount_idr,totalIdr:calc.total_idr,
              note:"Harga otomatis dari snapshot layanan",status:"pending"
            });
            await sendBuyerPriceConfirmation(env,quotedTicket,calc.total_idr,calc.discount_percent,calc.discount_idr).catch(error=>console.error("Auto-quote confirmation failed",error));
          }
        }

        const adminPanel=await createAdminTicketPanel(env,{...ticket,claimed_by:userId,service_name_snapshot:serviceLabel,pricing_mode:effectiveMode},interaction);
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

  if (type===3 && customId.startsWith("storefront_accept_proposal:")) {
    const id=customId.slice("storefront_accept_proposal:".length);
    if (!await isAdmin(env,userId)) return reply("Akses ditolak. Hanya Admin terdaftar yang dapat menyetujui pengajuan.");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND claimed_by=? AND status='awaiting_price'").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak ditemukan atau bukan hasil Claim kamu.");
    const proposed=Number(ticket.proposed_price_idr||0);
    if (!Number.isSafeInteger(proposed) || proposed<1) return reply("Tidak ada pengajuan harga valid dari Buyer.");
    const update=await env.DB.prepare(
      "UPDATE storefront_tickets SET unit_price_idr=?,subtotal_idr=?,code_discount_percent=0,code_discount_idr=0,total_idr=?,status='awaiting_buyer_confirmation',updated_at=CURRENT_TIMESTAMP WHERE id=? AND claimed_by=? AND status='awaiting_price'"
    ).bind(proposed,proposed,proposed,id,userId).run();
    if(Number(update.meta?.changes||0)!==1) return reply("Status tiket sudah berubah.");
    await logPriceOffer(env,{
      ticketId:id,actorId:userId,actorRole:"admin",action:"accept",
      unitPriceIdr:proposed,quantity:1,subtotalIdr:proposed,totalIdr:proposed,
      note:"Admin menerima harga pengajuan Buyer",status:"accepted"
    });
    await logTicketActivity(env,id,userId,"admin","proposal_accepted",{price_idr:proposed});
    const updatedTicket={...ticket,unit_price_idr:proposed,subtotal_idr:proposed,total_idr:proposed};
    await sendBuyerPriceConfirmation(env,updatedTicket,proposed,0,0);
    return reply("Pengajuan harga **"+rupiah(proposed)+"** diterima dan dikirim ke Buyer untuk konfirmasi akhir.");
  }

  if (type===3 && customId.startsWith("storefront_set_price:")) {
    const id=customId.slice("storefront_set_price:".length);
    if (!await isAdmin(env,userId)) return reply("Akses ditolak. Hanya Admin terdaftar yang dapat menentukan harga.");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND claimed_by=? AND status IN ('awaiting_price','awaiting_buyer_confirmation')").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak ditemukan atau bukan hasil Claim kamu.");
    const mode=ticket.pricing_mode||"admin_per_unit";
    const isRobux=ticket.ticket_type==="robux";
    let title="Tetapkan Harga";
    let label="Harga satuan (Rupiah)";
    let placeholder="Contoh: 150000";
    if(mode==="manual_fee") {
      title="Tetapkan Fee Rekber MM";
      label="Fee Rekber Manual (Rupiah)";
      placeholder="Contoh: 10000";
    } else if(mode==="buyer_proposal") {
      title="Counteroffer Harga Gamepass";
      label="Harga Counteroffer (Rupiah)";
      placeholder=ticket.proposed_price_idr?"Pengajuan Buyer: "+ticket.proposed_price_idr:"Contoh: 50000";
    } else if(mode==="admin_fixed") {
      title="Tetapkan Harga Layanan";
      label="Harga Total (Rupiah)";
      placeholder="Contoh: 75000";
    } else if(isRobux) {
      title="Tetapkan Harga Robux";
      label="Harga per 1 Robux (Rupiah)";
      placeholder="Contoh: 13";
    } else {
      title="Tetapkan Harga Limited Item";
      label="Harga per item (Rupiah)";
      placeholder="Contoh: 150000";
    }
    return modal("storefront_price_modal:"+id,title.slice(0,45),[
      {id:"unit_price",label:label.slice(0,45),min:1,max:12,placeholder:placeholder.slice(0,100)},
      {id:"price_note",label:"Catatan harga (opsional)",required:false,max:200,placeholder:"Alasan atau keterangan tambahan..."}
    ]);
  }

  if (type===5 && customId.startsWith("storefront_price_modal:")) {
    const id=customId.slice("storefront_price_modal:".length);
    if (!await isAdmin(env,userId)) return reply("Akses ditolak.");
    const price=Number(getValue(interaction,"unit_price"));
    const priceNote=getValue(interaction,"price_note").slice(0,200);
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND claimed_by=? AND status IN ('awaiting_price','awaiting_buyer_confirmation')").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak valid atau sudah diproses.");
    const snapshot=await getTicketSnapshot(env,id);
    const mode=snapshot?.pricing_mode||ticket.pricing_mode||"admin_per_unit";
    const minPrice=mode==="manual_fee"?0:Number(snapshot?.pricing?.min_price_idr??1);
    const maxPrice=Number(snapshot?.pricing?.max_price_idr??100000000000);
    if (!Number.isSafeInteger(price) || price<minPrice || price>maxPrice) return reply("Harga tidak valid. Rentang yang diizinkan "+rupiah(minPrice)+" sampai "+rupiah(maxPrice)+".");
    const allowDiscount=Boolean(snapshot?.pricing?.allow_discount_code ?? (ticket.ticket_type==="robux" && ticket.service_slug==="robux_visend" || ticket.service_slug==="limited_item"));
    const check=allowDiscount ? await coupon(env,ticket.discount_code) : {ok:true,code:"",percent:0,id:null};
    if (!check.ok) return reply(check.error+" Minta pembeli membuat tiket baru tanpa kode tersebut.");
    const billableQuantity=["admin_fixed","manual_fee","buyer_proposal"].includes(mode)
      ? 1
      : (ticket.ticket_type==="robux"?Number(ticket.robux_amount):Number(ticket.quantity));
    const calc=calculateServicePrice({
      pricingMode:mode,
      unitPriceIdr:price,
      quantity:billableQuantity,
      discountPercent:check.percent,
      allowDiscountCode:allowDiscount
    });
    if (!calc.ok || calc.total_idr<minPrice || calc.total_idr>maxPrice) return reply("Total harga berada di luar batas minimum atau maksimum layanan pada snapshot tiket.");
    const update=await env.DB.prepare(
      "UPDATE storefront_tickets SET unit_price_idr=?,subtotal_idr=?,code_discount_percent=?,code_discount_idr=?,total_idr=?,counteroffer_price_idr=CASE WHEN ?='buyer_proposal' THEN ? ELSE counteroffer_price_idr END,fee_idr=CASE WHEN ?='manual_fee' THEN ? ELSE fee_idr END,status='awaiting_buyer_confirmation',updated_at=CURRENT_TIMESTAMP WHERE id=? AND claimed_by=? AND status IN ('awaiting_price','awaiting_buyer_confirmation')"
    ).bind(calc.unit_price_idr,calc.subtotal_idr,calc.discount_percent,calc.discount_idr,calc.total_idr,mode,price,mode,price,id,userId).run();
    if (Number(update.meta?.changes || 0)!==1) return reply("Harga gagal disimpan. Tiket mungkin sudah diproses.");
    await logPriceOffer(env,{
      ticketId:id,actorId:userId,actorRole:"admin",
      action:mode==="buyer_proposal"?"counteroffer":"offer",
      unitPriceIdr:calc.unit_price_idr,quantity:calc.quantity,subtotalIdr:calc.subtotal_idr,
      discountPercent:calc.discount_percent,discountIdr:calc.discount_idr,totalIdr:calc.total_idr,
      note:priceNote,status:"pending"
    });
    await logTicketActivity(env,id,userId,"admin","price_set",{pricing_mode:mode,total_idr:calc.total_idr,note:priceNote});
    const updatedTicket={...ticket,unit_price_idr:calc.unit_price_idr,subtotal_idr:calc.subtotal_idr,total_idr:calc.total_idr,pricing_mode:mode};
    try {
      await sendBuyerPriceConfirmation(env,updatedTicket,calc.total_idr,calc.discount_percent,calc.discount_idr);
    } catch(error) {
      console.error("Thread price confirmation failed",error);
      await env.DB.prepare("UPDATE storefront_tickets SET status='awaiting_price',updated_at=CURRENT_TIMESTAMP WHERE id=? AND claimed_by=? AND status='awaiting_buyer_confirmation'").bind(id,userId).run();
      return reply("Harga tersimpan, tetapi pesan konfirmasi gagal dikirim ke thread. Coba tetapkan harga lagi.");
    }
    return Response.json({type:4,data:{
      content:"**Penetapan harga berhasil disimpan.**\nAdmin penanggung jawab: <@"+userId+">\nTicket ID: #"+id+"\n"+priceQuoteLines(updatedTicket,calc.total_idr,calc.discount_percent,calc.discount_idr).join("\n")+(priceNote?"\nCatatan: "+priceNote:"")+"\n\nRincian harga sudah dikirim ke thread tiket. Panel ini hanya terlihat oleh Admin yang melakukan Claim.",
      flags:64,
      allowed_mentions:{parse:[]}
    }});
  }

  if (type===3 && customId.startsWith("storefront_reject:")) {
    const id=customId.slice("storefront_reject:".length);
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='awaiting_buyer_confirmation'").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak ditemukan atau bukan milikmu.");
    await env.DB.prepare("UPDATE storefront_tickets SET status='awaiting_price',updated_at=CURRENT_TIMESTAMP WHERE id=? AND buyer_id=? AND status='awaiting_buyer_confirmation'").bind(id,userId).run();
    await logPriceOffer(env,{
      ticketId:id,actorId:userId,actorRole:"buyer",action:"reject",
      unitPriceIdr:ticket.unit_price_idr,quantity:ticket.quantity,subtotalIdr:ticket.subtotal_idr,totalIdr:ticket.total_idr,
      note:"Buyer menolak penawaran harga",status:"rejected"
    });
    await logTicketActivity(env,id,userId,"buyer","price_rejected",{});
    if(interaction.message?.id && interaction.channel_id) {
      await sendDiscord(env,"/channels/"+interaction.channel_id+"/messages/"+interaction.message.id,env.DISCORD_BOT_TOKEN,{method:"PATCH",body:JSON.stringify({components:[]})}).catch(()=>{});
    }
    await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",body:JSON.stringify({content:"<@"+userId+"> menolak penawaran harga **"+rupiah(ticket.total_idr)+"**. Admin dapat memberikan penawaran baru atau menutup tiket.",allowed_mentions:{parse:[]}})
    }).catch(()=>{});
    return reply("Penawaran ditolak. Admin telah diberi tahu di thread tiket.");
  }

  if (type===3 && customId.startsWith("storefront_confirm:")) {
    const id=customId.slice("storefront_confirm:".length);
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=? AND status='awaiting_buyer_confirmation'").bind(id,userId).first();
    if (!ticket) return reply("Tiket tidak ditemukan atau bukan milikmu.");
    const consumed=await consumeCouponAndConfirm(env,ticket);
    if (!consumed.ok) return reply(consumed.error);
    await logTicketActivity(env,id,userId,"buyer","price_confirmed",{total_idr:ticket.total_idr});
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
    const methods=await listPaymentMethods(env,{enabledOnly:true});
    const method=methods.find(item=>String(item.id)===methodId);
    if (!method) return reply("Metode pembayaran tidak tersedia atau sedang dinonaktifkan.");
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
    let posted;
    try {
      posted=await sendProofToOwner(env,ticket,attachment,bytes);
      const permanentUrl=posted?.attachments?.[0]?.url || attachment.url;
      await env.DB.prepare("UPDATE storefront_tickets SET proof_url=?,proof_message_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted'").bind(String(permanentUrl),String(posted?.id||""),id).run();
      await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
        method:"POST",
        body:JSON.stringify({
          content:"<@"+userId+"> Bukti pembayaran sudah diteruskan ke Owner. Setelah memastikan pembayaran selesai, tekan tombol Konfirmasi Pembayaran di bawah. Rating akan tersedia sambil menunggu verifikasi Owner.",
          components:[{type:1,components:[{type:2,style:3,label:"Konfirmasi Pembayaran",custom_id:"storefront_payment_confirm:"+id}]}],
          allowed_mentions:{parse:[]}
        })
      });
    } catch (error) {
      if(posted?.id) await sendDiscord(env,"/channels/"+buyerChannel+"/messages/"+posted.id,env.DISCORD_BOT_TOKEN,{method:"DELETE"}).catch(()=>{});
      await env.DB.prepare("UPDATE storefront_tickets SET proof_url='',proof_message_id='',status='pending_payment',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted'").bind(id).run().catch(()=>{});
      console.error("Storefront proof forwarding or buyer confirmation prompt failed",error);
      return reply("Bukti belum berhasil diproses sepenuhnya. Tidak ada verifikasi yang dapat dilakukan. Silakan coba unggah ulang.");
    }
    return reply("Bukti pembayaran diteruskan ke Owner. Tekan Konfirmasi Pembayaran di Buyer Thread untuk membuka Rating.");
  }

  if (type===3 && customId.startsWith("storefront_payment_confirm:")) {
    const id=customId.slice("storefront_payment_confirm:".length);
    ctx.waitUntil((async()=>{
      try {
        const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=?").bind(id,userId).first();
        if(!ticket || !["proof_submitted","completed"].includes(ticket.status)) {
          await followup(env,interaction,{content:"Tiket tidak valid atau belum mengirim bukti pembayaran.",flags:64});
          return;
        }
        if(ticket.payment_confirmation_status==="rejected" || ticket.status==="cancelled") {
          await followup(env,interaction,{content:"Pembayaran sudah ditolak Owner. Rating tidak tersedia.",flags:64});
          return;
        }
        if(ticket.payment_confirmation_status==="pending") {
          await env.DB.prepare(
            "UPDATE storefront_tickets SET payment_confirmation_status='payment_confirmed',buyer_payment_confirmed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND buyer_id=? AND status='proof_submitted' AND payment_confirmation_status='pending'"
          ).bind(id,userId).run();
        }
        const latest=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=?").bind(id,userId).first();
        if(!canBuyerSubmitRating(latest)) throw new Error("Status pembayaran belum mengizinkan Rating.");
        await sendRatingPromptToBuyerThread(env,latest);
        if(interaction.message?.id && interaction.channel_id) {
          await sendDiscord(env,"/channels/"+interaction.channel_id+"/messages/"+interaction.message.id,env.DISCORD_BOT_TOKEN,{
            method:"PATCH",body:JSON.stringify({components:[]})
          });
        }
        await followup(env,interaction,{content:"Konfirmasi pembayaran tersimpan. Pesan Rating sudah dikirim ke Buyer Thread.",flags:64});
      } catch(error) {
        console.error("Buyer payment confirmation or Rating prompt failed",error);
        await followup(env,interaction,{content:"Konfirmasi belum selesai diproses. Tombol tetap tersedia untuk mencoba lagi. "+String(error.message||"").slice(0,160),flags:64}).catch(()=>{});
      }
    })());
    return Response.json({type:6});
  }

  if (type===3 && (customId.startsWith("storefront_paid:") || customId.startsWith("storefront_failed:"))) {
    const id=customId.split(":")[1];
    if (!await isOwner(env,userId)) return reply("Hanya Owner yang dapat memutuskan pembayaran.");
    const success=customId.startsWith("storefront_paid:");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND status='proof_submitted'").bind(id).first();
    if (!ticket) return reply("Tiket sudah diproses atau tidak ditemukan.");
    if(!canOwnerDecidePayment(ticket)) return reply("Menunggu Pembeli menekan Konfirmasi Pembayaran sebelum Owner memutuskan bukti.");
    const nextStatus=success ? "completed" : "cancelled";
    const paymentStatus=success ? "accepted" : "rejected";
    const decision=await env.DB.prepare(
      "UPDATE storefront_tickets SET status=?,payment_confirmation_status=?,owner_decision_by=?,owner_decision_at=CURRENT_TIMESTAMP,completed_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE completed_at END,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='proof_submitted' AND payment_confirmation_status='payment_confirmed'"
    ).bind(nextStatus,paymentStatus,userId,nextStatus,id).run();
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
    if(success) {
      const pendingReview=await env.DB.prepare("SELECT 1 FROM storefront_reviews WHERE ticket_id=?").bind(id).first();
      if(pendingReview) {
        await env.DB.prepare("UPDATE storefront_reviews SET review_status='ready_to_publish',review_status_updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND review_status='pending_verification'").bind(id).run();
        ctx.waitUntil(publishStorefrontReview(env,id).catch(error=>console.error("Review publication after Owner approval failed",error)));
      }
    } else {
      await env.DB.prepare("UPDATE storefront_reviews SET review_status='rejected',review_status_updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND review_status IN ('pending_verification','ready_to_publish','failed')").bind(id).run();
    }
    await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages",env.DISCORD_BOT_TOKEN,{
      method:"POST",body:JSON.stringify({content:notice,allowed_mentions:{parse:[]}})
    }).catch(error=>console.error("Could not notify storefront thread",error));
    ctx.waitUntil(sendBuyerDecisionDM(env,ticket,success).catch(error=>console.error("Buyer decision DM failed",error)));
    return Response.json({type:4,data:{
      content:"Keputusan pembayaran tersimpan untuk tiket #"+id+". Gunakan tombol Close Tiket pada Panel Admin di private thread Admin Claim Channel untuk menutup Thread pembeli.",
      flags:64,
      allowed_mentions:{parse:[]}
    }});
  }

  if (type===3 && customId.startsWith("storefront_rate:")) {
    const [,rawStars,id]=customId.split(":");
    const stars=Number(rawStars);
    if(!Number.isInteger(stars) || stars<1 || stars>5) return reply("Pilihan rating tidak valid.");
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=?").bind(id,userId).first();
    if(!canBuyerSubmitRating(ticket)) return reply("Rating hanya tersedia setelah Pembeli mengonfirmasi pembayaran dan sebelum transaksi ditolak.");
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
    const ticket=await env.DB.prepare("SELECT id,status FROM storefront_tickets WHERE id=?").bind(id).first();
    if(!ticket) return reply("Tiket tidak ditemukan.");
    const requireConfirm=(await setting(env,"ticket_close_require_confirm","1"))!=="0";
    if(requireConfirm) {
      return Response.json({type:4,data:{
        content:"Konfirmasi penutupan tiket **#"+id+"**?\nBuyer Thread dan Admin Thread akan **dihapus permanen**. Histori transaksi tetap tersimpan di database.",
        flags:64,
        components:[{type:1,components:[
          {type:2,style:4,label:"Ya, Tutup & Hapus Thread",custom_id:"storefront_close_confirm:"+id}
        ]}],
        allowed_mentions:{parse:[]}
      }});
    }
    return executeCloseTicket(env,interaction,ctx,id,userId);
  }

  if (type===3 && customId.startsWith("storefront_close_confirm:")) {
    const id=customId.slice("storefront_close_confirm:".length);
    if(!await isAdmin(env,userId) && !await isOwner(env,userId)) return reply("Hanya Admin atau Owner yang dapat menutup tiket.");
    return executeCloseTicket(env,interaction,ctx,id,userId);
  }

  if (type===3 && customId.startsWith("storefront_review:")) {
    const id=customId.slice("storefront_review:".length);
    const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=?").bind(id,userId).first();
    if (!canBuyerSubmitRating(ticket)) return reply("Rating hanya tersedia setelah Pembeli mengonfirmasi pembayaran dan sebelum transaksi ditolak.");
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
    if(!Number.isInteger(rating) || rating<1 || rating>5) return reply("Rating harus berupa angka 1 sampai 5.");
    ctx.waitUntil((async()=>{
      try {
        const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=? AND buyer_id=?").bind(id,userId).first();
        if(!canBuyerSubmitRating(ticket)) {
          await followup(env,interaction,{content:"Rating tidak valid, transaksi ditolak, atau konfirmasi pembayaran belum dilakukan.",flags:64});
          return;
        }
        const saved=await env.DB.prepare(
          "INSERT INTO storefront_reviews(ticket_id,buyer_id,buyer_name,rating,comment,review_status,review_status_updated_at) VALUES(?,?,?,?,?,'pending_verification',CURRENT_TIMESTAMP) ON CONFLICT(ticket_id) DO NOTHING"
        ).bind(id,userId,ticket.buyer_name,rating,comment).run();
        if(Number(saved.meta?.changes||0)!==1) {
          await followup(env,interaction,{content:"Rating untuk pesanan ini sudah pernah dikirim.",flags:64});
          return;
        }
        let published=false;
        if(ticket.payment_confirmation_status==="accepted" && ticket.status==="completed") {
          await env.DB.prepare("UPDATE storefront_reviews SET review_status='ready_to_publish',review_status_updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND review_status='pending_verification'").bind(id).run();
          try { published=await publishStorefrontReview(env,id); }
          catch(error) { console.error("Review publication after rating submission failed",error); }
        }
        const prompt=await setting(env,"ticket_rating_message:"+id,"");
        if(prompt.startsWith("sent:")) {
          await sendDiscord(env,"/channels/"+ticket.ticket_channel_id+"/messages/"+prompt.slice(5),env.DISCORD_BOT_TOKEN,{
            method:"PATCH",body:JSON.stringify({components:[]})
          }).catch(error=>console.error("Could not disable completed rating buttons",error));
        }
        const message=published
          ? "Terima kasih! Rating tersimpan dan berhasil dipublikasikan ke Review Channel."
          : "Terima kasih! Rating dan feedback tersimpan. Review akan dipublikasikan setelah Owner menerima pembayaran.";
        await followup(env,interaction,{content:message,flags:64});
      } catch(error) {
        console.error("Storefront rating submission failed",error);
        await followup(env,interaction,{content:"Rating belum berhasil diproses. Silakan coba lagi. "+String(error.message||"").slice(0,160),flags:64}).catch(()=>{});
      }
    })());
    return Response.json({type:5,data:{flags:64}});
  }

  return null;
}

async function executeCloseTicket(env, interaction, ctx, id, userId) {
  const ticket=await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=?").bind(id).first();
  if(!ticket) return reply("Tiket tidak ditemukan.");
  if(!["completed","cancelled"].includes(ticket.status)) {
    return reply("Close belum diizinkan. Transaksi harus menunggu keputusan Verifikasi Owner terlebih dahulu.");
  }
  if(needsPublishedReviewBeforeClose(ticket)) {
    const review=await env.DB.prepare("SELECT review_status,published_message_id FROM storefront_reviews WHERE ticket_id=?").bind(id).first();
    if(!review) return reply("Close ditahan. Pembeli belum mengirim Rating dan feedback untuk transaksi ini.");
  }
  const channelId=ticket.ticket_channel_id;
  ctx.waitUntil((async()=>{
    try {
      if(needsPublishedReviewBeforeClose(ticket)) {
        let review=await env.DB.prepare("SELECT review_status,published_message_id FROM storefront_reviews WHERE ticket_id=?").bind(id).first();
        if(!review) {
          await followup(env,interaction,{content:"Close dibatalkan. Rating Pembeli belum tersimpan, jadi Admin Thread tetap dipertahankan.",flags:64});
          return;
        }
        if(review.review_status!=="published" || !review.published_message_id) {
          await env.DB.prepare("UPDATE storefront_reviews SET review_status='ready_to_publish',review_status_updated_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND review_status IN ('pending_verification','failed')").bind(id).run();
          try { await publishStorefrontReview(env,id); }
          catch(error) {
            await followup(env,interaction,{content:"Review belum berhasil dipublikasikan. Admin Thread tidak dihapus. "+String(error.message||"Periksa Review Channel dan izin bot.").slice(0,220),flags:64});
            return;
          }
          review=await env.DB.prepare("SELECT review_status,published_message_id FROM storefront_reviews WHERE ticket_id=?").bind(id).first();
        }
        if(!canCloseTicket(ticket,review)) {
          await followup(env,interaction,{content:"Validasi Review gagal. Status publikasi belum published atau message ID belum tersimpan. Admin Thread tetap dipertahankan.",flags:64});
          return;
        }
      }

      let buyerThreadDeleted=false;
      try {
        await sendDiscord(env,"/channels/"+channelId,env.DISCORD_BOT_TOKEN,{method:"DELETE"});
        buyerThreadDeleted=true;
      } catch(error) {
        if(error.status===404) buyerThreadDeleted=true;
        else throw error;
      }

      const adminPanelThread=await setting(env,"admin_ticket_panel_thread:"+id,"");
      let adminPanelDeleted=!adminPanelThread;
      if(adminPanelThread) {
        try {
          await sendDiscord(env,"/channels/"+adminPanelThread,env.DISCORD_BOT_TOKEN,{method:"DELETE"});
          adminPanelDeleted=true;
        } catch(error) {
          if(error.status===404) adminPanelDeleted=true;
          else console.error("Admin panel thread cleanup failed; reference retained for recovery",error);
        }
      }
      if(adminPanelDeleted) await env.DB.batch([
        env.DB.prepare("DELETE FROM settings WHERE key=?").bind("admin_ticket_panel_thread:"+id),
        env.DB.prepare("DELETE FROM settings WHERE key=?").bind("admin_ticket_panel_message:"+id)
      ]);
      await logTicketActivity(env,id,userId,"admin",buyerThreadDeleted && adminPanelDeleted ? "ticket_closed" : "ticket_close_partial",{previous_status:ticket.status,buyer_thread_deleted:buyerThreadDeleted,admin_thread_deleted:adminPanelDeleted});
      await followup(env,interaction,{content:(buyerThreadDeleted
        ? "Buyer Thread berhasil dihapus."
        : "Buyer Thread belum berhasil dihapus.")+" "+(adminPanelDeleted
        ? "Review tervalidasi dan Private Admin Thread berhasil dihapus."
        : "Private Admin Thread gagal dihapus. Referensinya disimpan untuk pemulihan. Periksa izin Manage Threads bot."),flags:64});
    } catch(error) {
      console.error("Storefront thread deletion failed",error);
      await followup(env,interaction,{content:"Close belum selesai. Thread Admin dipertahankan jika penghapusan gagal. Periksa izin Manage Threads bot. Detail: "+String(error.message||"Discord API error").slice(0,180),flags:64}).catch(()=>{});
    }
  })());
  return Response.json({type:5,data:{flags:64}});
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
