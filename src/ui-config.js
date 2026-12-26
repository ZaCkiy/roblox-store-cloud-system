export const BUTTON_DEFINITIONS = [
  ["menu_robux","Robux Visend","storefront_buy_robux"],["menu_robux_vilog","Robux Vilog","storefront_svc:robux_vilog"],
  ["menu_robux_komu","Robux Komu","storefront_svc:robux_komu"],["menu_limited","Limited Item","storefront_buy_limited"],
  ["menu_open_gig_gamepass","Open Gig Gamepass","storefront_svc:open_gig_gamepass"],["menu_jasa_ugc","Jasa UGC","storefront_svc:jasa_ugc"],
  ["menu_fee_rekber_mm","Fee Rekber MM","storefront_svc:fee_rekber_mm"],
  ["claim_button","Claim Tiket","storefront_claim:"],["set_price","Tetapkan Harga","storefront_set_price:"],
  ["confirm_order","Konfirmasi Harga","storefront_confirm:"],["reject_order","Tolak Penawaran","storefront_reject:"],
  ["payment_method","Metode Pembayaran","storefront_payment:"],
  ["upload_proof","Kirim Bukti Pembayaran","storefront_proof:"],["owner_approve","Pembayaran Berhasil","storefront_paid:"],
  ["owner_reject","Pembayaran Gagal","storefront_failed:"],["review_open","Beri Rating","storefront_review:"],
  ["close_ticket","Close Tiket","storefront_close:"],["star_1","★ 1","storefront_rate:1:"],
  ["star_2","★ 2","storefront_rate:2:"],["star_3","★ 3","storefront_rate:3:"],
  ["star_4","★ 4","storefront_rate:4:"],["star_5","★ 5","storefront_rate:5:"]
].map(([key,label,match])=>({key,label,icon:"",match,group:key.startsWith("menu_")?"Main Menu":key.startsWith("star_")||key==="review_open"?"Rating":"Proses Pesanan"}));
export const TEXT_DEFINITIONS = [
  {key:"main_menu_disabled_notice",label:"Pesan Main Menu nonaktif",defaultValue:"Free usage ran out. Get Premium for more usage.",maxLength:500},
  {key:"claim_panel_title",label:"Judul panel Claim",defaultValue:"Panel Tiket Tersedia — Admin Claim",maxLength:150},
  {key:"claim_panel_body",label:"Deskripsi panel Claim",defaultValue:"Antrean tiket yang menunggu diproses: {count}.",maxLength:1000},
  {key:"welcome_thread_body",label:"Pesan pembuka tiket",defaultValue:"{buyer}, tiket kamu telah di-claim oleh {admin}.\nID Pesanan: #{order_id}\nLayanan: {service}\nUsername Roblox: {roblox_username}",maxLength:1500},
  {key:"set_price_panel_title",label:"Judul penetapan harga",defaultValue:"Penetapan Harga Item Limited",maxLength:150},
  {key:"set_price_panel_body",label:"Deskripsi penetapan harga",defaultValue:"Item: {item_name} × {quantity}\nKode diskon: {discount_code} ({discount_percent}%).",maxLength:1500},
  {key:"payment_panel_title",label:"Judul pembayaran",defaultValue:"Pembayaran Pesanan #{order_id}",maxLength:150},
  {key:"close_panel_title",label:"Judul penutupan tiket",defaultValue:"Panel Close Tiket — Pesanan #{order_id}",maxLength:150},
  {key:"close_panel_body",label:"Deskripsi penutupan tiket",defaultValue:"Status pembayaran: {decision}. Setelah tiket ditutup, pembeli akan menerima panel rating.",maxLength:1000},
  {key:"rating_label",label:"Instruksi rating",defaultValue:"Halo {user}, terima kasih sudah berbelanja. Silakan pilih bintang 1–5 dan tulis feedback.",maxLength:1500},
  {key:"rating_title",label:"Judul rating",defaultValue:"Rating & Feedback Pesanan #{order_id}",maxLength:150},
  {key:"feedback_modal_title",label:"Judul modal feedback",defaultValue:"Rating {stars}/5 & Feedback",maxLength:45},
  {key:"feedback_field_label",label:"Label kolom feedback",defaultValue:"Feedback / Ulasan kamu",maxLength:45},
  {key:"feedback_placeholder",label:"Placeholder feedback",defaultValue:"Tulis pengalaman belanja kamu di sini (opsional)...",maxLength:100}
];
const read = async (env,key,fallback="") => (await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first())?.value ?? fallback;
export async function getUiConfig(env) {
  let buttons={},texts={};
  try{buttons=JSON.parse(await read(env,"button_config_json","{}"))||{}}catch{}
  try{texts=JSON.parse(await read(env,"ui_texts_json","{}"))||{}}catch{}
  return {buttons:Object.fromEntries(BUTTON_DEFINITIONS.map(x=>[x.key,{label:String(buttons[x.key]?.label??x.label),icon:String(buttons[x.key]?.icon??x.icon)}])),texts:Object.fromEntries(TEXT_DEFINITIONS.map(x=>[x.key,String(texts[x.key]??x.defaultValue)])),buttonMeta:BUTTON_DEFINITIONS,textMeta:TEXT_DEFINITIONS};
}
export function renderText(template,values={}) {
  return String(template??"").replace(/\{(\w+)\}/g,(all,key)=>Object.prototype.hasOwnProperty.call(values,key)?String(values[key]??""):all);
}
export function parseEmojiRef(raw) {
  const value=String(raw??"").trim();
  let m=value.match(/^<(?:(a):)?([A-Za-z0-9_]+):(\d{17,20})>$/);
  if(m)return {id:m[3],name:m[2],animated:Boolean(m[1])};
  m=value.match(/^(?:\{)?\s*:([A-Za-z0-9_]+):\s*(?:\})?$/);
  if(m)return {name:m[1]};
  m=value.match(/^(\d{17,20})$/);
  if(m)return {id:m[1],name:"emoji"};
  if(/^[A-Za-z0-9_]{2,32}$/.test(value))return {name:value};
  return null;
}
export async function createButtonRenderer(env) {
  const config=await getUiConfig(env);let emojiPromise;
  const resolve=async raw=>{
    const parsed=parseEmojiRef(raw);if(!parsed)return null;if(parsed.id)return parsed;
    emojiPromise ||= (async()=>{if(!env.DISCORD_BOT_TOKEN||!env.DISCORD_GUILD_ID)return [];const r=await fetch("https://discord.com/api/v10/guilds/"+env.DISCORD_GUILD_ID+"/emojis",{headers:{Authorization:"Bot "+env.DISCORD_BOT_TOKEN}});return r.ok?await r.json():[]})().catch(()=>[]);
    const found=(await emojiPromise).find(e=>e.name?.toLowerCase()===parsed.name.toLowerCase());return found?{id:found.id,name:found.name,animated:Boolean(found.animated)}:null;
  };
  const render=async button=>{
    if(!button||button.type!==2)return button;
    const rawIcon=button._icon_raw;
    const cleanButton={...button};delete cleanButton._icon_raw;
    const def=BUTTON_DEFINITIONS.find(x=>cleanButton.custom_id===x.match||cleanButton.custom_id?.startsWith(x.match));
    if(!def){
      if(rawIcon){const emoji=await resolve(rawIcon);if(emoji)cleanButton.emoji=emoji;}
      return cleanButton;
    }
    const cfg=config.buttons[def.key]||def;
    const isDynamicMenu=cleanButton.custom_id?.startsWith("storefront_svc:")||cleanButton.custom_id==="storefront_buy_robux"||cleanButton.custom_id==="storefront_buy_limited";
    let label=def.key==="payment_method"?String(cleanButton.label??""):isDynamicMenu?String(cleanButton.label??cfg.label??def.label):String(cfg.label??def.label);
    let icon=String(rawIcon||cfg.icon||"");
    const token=label.match(/\{?\s*:[A-Za-z0-9_]+:\s*\}?|<a?:[A-Za-z0-9_]+:\d{17,20}>/);
    if(!icon&&token){icon=token[0];label=label.replace(token[0],"").trim();}
    const emoji=icon?await resolve(icon):null;
    const clean=label.slice(0,80);
    const out={...cleanButton};if(clean)out.label=clean;else delete out.label;
    if(emoji)out.emoji=emoji;else if(icon)delete out.emoji;
    return out;
  };
  const components=async nodes=>Promise.all((nodes||[]).map(async node=>{if(node?.type===2)return render(node);if(Array.isArray(node?.components))return {...node,components:await components(node.components)};if(node?.component)return {...node,component:await components([node.component]).then(items=>items[0])};return node;}));
  return {config,button:render,components};
}
export async function applyButtonConfig(env,payload) {
  if(!payload||!Array.isArray(payload.components)||!payload.components.length)return payload;
  const renderer=await createButtonRenderer(env);
  return {...payload,components:await renderer.components(payload.components)};
}
