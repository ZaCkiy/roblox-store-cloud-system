import { discordApi } from "./discord.js";

const ROLIMONS_BASE = "https://api.rolimons.com";
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
// Manual refreshes and scheduled jobs must respect Rolimons' anonymous API limits.
const REQUEST_COOLDOWN_MS = 60 * 1000;
const RATE_LIMIT_FALLBACK_MS = 5 * 60 * 1000;
const MAX_RATE_LIMIT_BACKOFF_MS = 60 * 60 * 1000;
const INVENTORY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CATALOG_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RETRY_MS = 5 * 60 * 1000;

async function setting(env,key,fallback="") {
  const row=await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  return row?.value ?? fallback;
}

async function setSetting(env,key,value) {
  await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind(key,String(value)).run();
}

function parseRetryAfter(value) {
  if(!value) return 0;
  const seconds=Number(value);
  if(Number.isFinite(seconds)&&seconds>0) return Math.ceil(seconds*1000);
  const date=Date.parse(value);
  return Number.isFinite(date)?Math.max(0,date-Date.now()):0;
}

export function calculateRateLimitBackoff(attempt, retryAfterMs=0) {
  const exponent=Math.min(Math.max(Number(attempt||1)-1,0),10);
  const exponential=Math.min(RATE_LIMIT_FALLBACK_MS*(2**exponent),MAX_RATE_LIMIT_BACKOFF_MS);
  return Math.max(Math.max(0,Number(retryAfterMs)||0),exponential);
}

async function resolveInventoryRetryAt(env,retryAt,lastRequest) {
  // Recover legacy fixed one-hour cooldowns from the previous implementation.
  if(retryAt>0 && lastRequest>0 && Math.abs((retryAt-lastRequest)-60*60*1000)<5000) {
    const recoveredRetryAt=lastRequest+RATE_LIMIT_FALLBACK_MS;
    if(recoveredRetryAt<retryAt) {
      await setSetting(env,"rolimons_inventory_retry_at",recoveredRetryAt);
      return recoveredRetryAt;
    }
  }
  return retryAt;
}

async function fetchRolimonsJson(url) {
  const response=await fetch(url,{
    headers:{
      "Accept":"application/json",
      "User-Agent":"DC-STORE-Limited-Inventory/1.0 (Rolimons data attribution)"
    },
    signal:AbortSignal.timeout(18000)
  });
  const body=await response.text();
  if(!response.ok) {
    const error=new Error(response.status===429
      ? "Rolimons membatasi permintaan (HTTP 429). Data terakhir tetap digunakan. Coba lagi setelah jeda."
      : "Rolimons returned HTTP "+response.status);
    error.status=response.status;
    error.retryAfterMs=parseRetryAfter(response.headers.get("Retry-After"));
    error.detail=body.slice(0,300);
    throw error;
  }
  try { return JSON.parse(body); }
  catch { throw new Error("Rolimons returned invalid JSON."); }
}

export function normalizeItemDetails(payload) {
  const source=payload?.items||payload?.assets||payload?.data?.items||{};
  const result=[];
  for(const [rawId,data] of Object.entries(source)) {
    const id=String(rawId);
    if(!/^\d+$/.test(id)||!Array.isArray(data)) continue;
    result.push({
      item_id:id,
      name:String(data[0]||"Item #"+id).slice(0,100),
      acronym:String(data[1]||"").slice(0,30),
      rap:Math.max(0,Number(data[2])||0),
      value:Math.max(0,Number(data[3])||0)
    });
  }
  return result;
}

export function normalizeThumbnails(payload) {
  const source=payload?.items||payload?.assets||payload?.thumbs||{};
  return Object.fromEntries(Object.entries(source).filter(([id,url])=>/^\d+$/.test(String(id))&&typeof url==="string"&&/^https:\/\//i.test(url)));
}

async function refreshCatalog(env,force=false) {
  const last=Number(await setting(env,"rolimons_catalog_last_updated_at","0"))||0;
  const retryAt=Number(await setting(env,"rolimons_catalog_retry_at","0"))||0;
  if(!force && (Date.now()-last<CATALOG_CACHE_TTL_MS || Date.now()<retryAt)) {
    return {refreshed:false,cached:true};
  }
  let details;
  try {
    details=await fetchRolimonsJson(ROLIMONS_BASE+"/items/v2/itemdetails");
  } catch(error) {
    // Do not try another hostname after 429; that would amplify the limit.
    if(error.status===429) {
      await setSetting(env,"rolimons_catalog_retry_at",Date.now()+Math.max(error.retryAfterMs||0,DEFAULT_RETRY_MS));
      console.warn("Rolimons catalog rate limited; previous catalog cache retained.");
      return {refreshed:false,cached:true,rate_limited:true};
    }
    if(error.status===404) {
      try { details=await fetchRolimonsJson("https://www.rolimons.com/itemapi/itemdetails"); }
      catch(fallbackError) {
        if(fallbackError.status===429) {
          await setSetting(env,"rolimons_catalog_retry_at",Date.now()+Math.max(fallbackError.retryAfterMs||0,DEFAULT_RETRY_MS));
          console.warn("Rolimons fallback catalog rate limited; previous cache retained.");
          return {refreshed:false,cached:true,rate_limited:true};
        }
        console.warn("Rolimons item catalog refresh skipped:",fallbackError.message);
        return {refreshed:false,cached:true,error:fallbackError.message};
      }
    } else {
      console.warn("Rolimons item catalog refresh skipped:",error.message);
      return {refreshed:false,cached:true,error:error.message};
    }
  }

  // Thumbnails are an optional enrichment. Keep the last known URLs on 429.
  let thumbs={};
  try {
    thumbs=normalizeThumbnails(await fetchRolimonsJson(ROLIMONS_BASE+"/itemthumbs/v2/thumbssm"));
  } catch(error) {
    if(error.status===429) {
      await setSetting(env,"rolimons_catalog_retry_at",Date.now()+Math.max(error.retryAfterMs||0,DEFAULT_RETRY_MS));
      console.warn("Rolimons thumbnail catalog rate limited; previous thumbnails retained.");
    } else {
      try {
        thumbs=normalizeThumbnails(await fetchRolimonsJson(ROLIMONS_BASE+"/itemthumbs/v1/thumbssm"));
      } catch(fallbackError) {
        if(fallbackError.status===429) {
          await setSetting(env,"rolimons_catalog_retry_at",Date.now()+Math.max(fallbackError.retryAfterMs||0,DEFAULT_RETRY_MS));
          console.warn("Rolimons thumbnail fallback rate limited; previous thumbnails retained.");
        }
      }
    }
  }

  const items=normalizeItemDetails(details);
  for(let i=0;i<items.length;i+=80) {
    const batch=items.slice(i,i+80).map(item=>{
      const thumb=thumbs[item.item_id]||"";
      return env.DB.prepare(
        "INSERT INTO rolimons_item_catalog(item_id,name,acronym,rap,value,thumbnail_url,refreshed_at) VALUES(?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(item_id) DO UPDATE SET name=excluded.name,acronym=excluded.acronym,rap=excluded.rap,value=excluded.value,thumbnail_url=CASE WHEN excluded.thumbnail_url<>'' THEN excluded.thumbnail_url ELSE rolimons_item_catalog.thumbnail_url END,refreshed_at=CURRENT_TIMESTAMP"
      ).bind(item.item_id,item.name,item.acronym,item.rap,item.value,thumb);
    });
    if(batch.length) await env.DB.batch(batch);
  }
  await setSetting(env,"rolimons_catalog_last_updated_at",Date.now());
  await setSetting(env,"rolimons_catalog_retry_at","0");
  return {refreshed:true,count:items.length};
}

export function getInventoryMap(payload) {
  const map=payload?.playerAssets||payload?.player_assets||payload?.assets;
  if(!map||typeof map!=="object"||Array.isArray(map)) throw new Error("Format inventory Rolimons tidak dikenali. Stok lama dipertahankan.");
  if(payload?.success===false) throw new Error(String(payload?.message||"Rolimons gagal membaca inventory."));
  return map;
}
 
export function normalizePlayerInventory(payload) {
  const map=getInventoryMap(payload);
  return Object.entries(map)
    .filter(([itemId])=>/^\d+$/.test(String(itemId)))
    .map(([itemId,owned])=>({
      item_id:String(itemId),
      stock:Array.isArray(owned)?owned.length:Math.max(0,Number(owned)||0)
    }))
    .filter(item=>item.stock>0);
}

export async function syncRolimonsInventory(env,{force=false}={}) {
  const userId=String(await setting(env,"rolimons_user_id","3181935827")).trim();
  if(!/^\d{1,20}$/.test(userId)) throw new Error("Rolimons User ID tidak valid.");

  const lastUpdated=String(await setting(env,"rolimons_inventory_last_updated_at",""));
  const cachedAt=Date.parse(lastUpdated)||0;
  const cachedFresh=cachedAt>0 && Date.now()-cachedAt<INVENTORY_CACHE_TTL_MS;
  const storedRetryAt=Number(await setting(env,"rolimons_inventory_retry_at","0"))||0;
  const lastRequest=Number(await setting(env,"rolimons_inventory_last_request_at","0"))||0;
  const retryAt=await resolveInventoryRetryAt(env,storedRetryAt,lastRequest);
  const rateLimitCount=Number(await setting(env,"rolimons_inventory_429_count","0"))||0;
  const cooldownUntil=lastRequest+REQUEST_COOLDOWN_MS;
  const waitUntil=Math.max(retryAt,cooldownUntil);

  if(!force && waitUntil>Date.now()) {
    if(cachedFresh) return {ok:true,cached:true,rate_limited:retryAt>Date.now(),last_updated_at:lastUpdated};
    throw new Error("Sinkronisasi Rolimons sedang cooldown. Data terakhir tersimpan; coba lagi setelah "+new Date(waitUntil).toISOString()+".");
  }
  if(force && waitUntil>Date.now() && !cachedFresh) {
    throw new Error("Rolimons sedang cooldown untuk menghindari HTTP 429. Data terakhir dipertahankan. Coba lagi setelah "+new Date(waitUntil).toISOString()+".");
  }
  if(force && waitUntil>Date.now() && cachedFresh) {
    return {ok:true,cached:true,rate_limited:retryAt>Date.now(),last_updated_at:lastUpdated};
  }

  await setSetting(env,"rolimons_inventory_last_request_at",Date.now());
  try {
    const assets=await fetchRolimonsJson(ROLIMONS_BASE+"/players/v1/playerassets/"+userId);
    const owned=normalizePlayerInventory(assets);
    if(!owned.length) {
      // Empty inventories are suspicious for a store account; require explicit
      // confirmation from the provider rather than clearing all existing stock.
      const hasExisting=Number((await env.DB.prepare("SELECT COUNT(*) AS total FROM limited_inventory_items WHERE stock>0").first())?.total||0)>0;
      if(hasExisting) throw new Error("Rolimons returned an empty inventory while previous stock exists. No stock was changed.");
    }

    const catalog=await refreshCatalog(env,false);
    const ids=owned.map(x=>x.item_id);
    let catalogRows=[];
    if(ids.length) {
      for(let i=0;i<ids.length;i+=80) {
        const chunk=ids.slice(i,i+80);
        const placeholders=chunk.map(()=>"?").join(",");
        const rows=await env.DB.prepare("SELECT item_id,name,acronym,rap,value,thumbnail_url FROM rolimons_item_catalog WHERE item_id IN ("+placeholders+")").bind(...chunk).all();
        catalogRows.push(...(rows.results||[]));
      }
    }
    const catalogById=new Map(catalogRows.map(row=>[String(row.item_id),row]));
    const existingRows=await env.DB.prepare("SELECT item_id,name,acronym,rap,value,thumbnail_url FROM limited_inventory_items").all();
    const existingById=new Map((existingRows.results||[]).map(row=>[String(row.item_id),row]));
    const stmts=[];
    for(const item of owned) {
      const meta=catalogById.get(item.item_id)||existingById.get(item.item_id)||{};
      const name=String(meta.name||("Roblox Limited #"+item.item_id)).slice(0,100);
      const acronym=String(meta.acronym||"").slice(0,30);
      const rap=Math.max(0,Number(meta.rap)||0);
      const value=Math.max(0,Number(meta.value)||0);
      const thumbnail=String(meta.thumbnail_url||"");
      stmts.push(env.DB.prepare(
        "INSERT INTO limited_inventory_items(item_id,name,acronym,rap,value,stock,price_idr,thumbnail_url,collection_name,last_seen_at,updated_at) VALUES(?,?,?,?,?,?,0,?,'LIVE',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT(item_id) DO UPDATE SET name=excluded.name,acronym=excluded.acronym,rap=excluded.rap,value=excluded.value,stock=excluded.stock,thumbnail_url=CASE WHEN excluded.thumbnail_url<>'' THEN excluded.thumbnail_url ELSE limited_inventory_items.thumbnail_url END,collection_name='LIVE',last_seen_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP"
      ).bind(item.item_id,name,acronym,rap,value,item.stock,thumbnail));
    }
    if(stmts.length) for(let i=0;i<stmts.length;i+=80) await env.DB.batch(stmts.slice(i,i+80));

    const currentIds=new Set(ids);
    const stale=(existingRows.results||[]).map(x=>String(x.item_id)).filter(id=>!currentIds.has(id));
    for(let i=0;i<stale.length;i+=80) {
      const chunk=stale.slice(i,i+80), placeholders=chunk.map(()=>"?").join(",");
      await env.DB.prepare("UPDATE limited_inventory_items SET stock=0,updated_at=CURRENT_TIMESTAMP WHERE item_id IN ("+placeholders+")").bind(...chunk).run();
    }

    const timestamp=new Date().toISOString();
    const previousCount=Number((await env.DB.prepare("SELECT COUNT(*) AS total FROM limited_inventory_items WHERE stock>0").first())?.total||0);
    const log=await env.DB.prepare("INSERT INTO limited_inventory_sync_logs(source,status,item_count,changed_count,error_message) VALUES('rolimons','success',?,?,?)").bind(owned.length,Math.abs(owned.length-previousCount),"").run();
    await setSetting(env,"rolimons_inventory_last_updated_at",timestamp);
    await setSetting(env,"rolimons_inventory_sync_status","success");
    await setSetting(env,"rolimons_inventory_retry_at","0");
    await setSetting(env,"rolimons_inventory_429_count","0");
    return {ok:true,cached:false,user_id:userId,item_count:owned.length,catalog_refreshed:catalog.refreshed,last_updated_at:timestamp,log_id:log.meta?.last_row_id||null};
  } catch(error) {
    const failures=error.status===429?rateLimitCount+1:rateLimitCount;
    const retry=error.status===429?calculateRateLimitBackoff(failures,error.retryAfterMs):0;
    if(error.status===429) {
      await setSetting(env,"rolimons_inventory_429_count",failures);
      await setSetting(env,"rolimons_inventory_retry_at",Date.now()+retry);
    }
    await env.DB.prepare("INSERT INTO limited_inventory_sync_logs(source,status,item_count,changed_count,error_message) VALUES('rolimons','failed',0,0,?)").bind(String(error.message||error).slice(0,500)).run().catch(()=>{});
    await setSetting(env,"rolimons_inventory_sync_status",error.status===429?"rate_limited":"failed");
    if(error.status===429 && cachedFresh) return {ok:true,cached:true,rate_limited:true,last_updated_at:lastUpdated,error:"Rolimons membatasi request. Stok dan thumbnail terakhir dipertahankan."};
    throw error;
  }
}

export async function listLimitedInventory(env) {
  const [items,last,status,userId,logs,retryAt,lastRequest,provider,pageCount,copyCount]=await Promise.all([
    env.DB.prepare("SELECT item_id,name,acronym,rap,value,stock,price_idr,thumbnail_url,CASE WHEN UPPER(COALESCE(collection_name,'LIVE'))='HIDDEN' THEN 'HIDDEN' ELSE 'LIVE' END AS collection_name,last_seen_at,updated_at FROM limited_inventory_items WHERE UPPER(COALESCE(collection_name,'LIVE'))<>'HIDDEN' ORDER BY name COLLATE NOCASE").all(),
    setting(env,"limited_inventory_last_updated_at",await setting(env,"rolimons_inventory_last_updated_at","")),
    setting(env,"limited_inventory_sync_status",await setting(env,"rolimons_inventory_sync_status","not_synced")),
    setting(env,"roblox_inventory_user_id",await setting(env,"rolimons_user_id","3181935827")),
    env.DB.prepare("SELECT id,source,status,item_count,changed_count,error_message,created_at FROM limited_inventory_sync_logs ORDER BY id DESC LIMIT 8").all(),
    setting(env,"limited_inventory_retry_at",await setting(env,"rolimons_inventory_retry_at","0")),
    setting(env,"limited_inventory_last_request_at",await setting(env,"rolimons_inventory_last_request_at","0")),
    setting(env,"limited_inventory_sync_source","roblox_open_cloud"),
    setting(env,"limited_inventory_page_count","0"),
    setting(env,"limited_inventory_copy_count","0")
  ]);
  return {
    items:items.results||[],
    last_updated_at:last,
    status,
    user_id:userId,
    provider,
    auth_mode:env.ROBLOX_OPEN_CLOUD_API_KEY?"api_key":"public_unauthenticated",
    page_count:Number(pageCount)||0,
    copy_count:Number(copyCount)||0,
    value_available:(items.results||[]).some(item=>Number(item.value)>0),
    retry_at:Number(retryAt)||0,
    last_request_at:Number(lastRequest)||0,
    logs:logs.results||[]
  };
}

export async function saveLimitedItem(env,body) {
  const itemId=String(body.item_id||"").trim();
  const price=Number(body.price_idr);
  if(!/^\d+$/.test(itemId)||!Number.isSafeInteger(price)||price<0||price>100000000000) {
    throw new Error("Item ID atau harga tidak valid.");
  }
  // Only the store selling price is editable here. LIVE source, name and stock remain Roblox-owned.
  const result=await env.DB.prepare("UPDATE limited_inventory_items SET price_idr=?,updated_at=CURRENT_TIMESTAMP WHERE item_id=?").bind(price,itemId).run();
  if(!Number(result.meta?.changes||0)) throw new Error("Item inventory tidak ditemukan. Jalankan Update Now terlebih dahulu.");
  const saved=await env.DB.prepare("SELECT price_idr FROM limited_inventory_items WHERE item_id=?").bind(itemId).first();
  if(!saved || Number(saved.price_idr)!==price) {
    throw new Error("Verifikasi penyimpanan harga gagal. Data belum boleh dipublikasikan.");
  }
  return {ok:true,item_id:itemId,price_idr:price,collection_name:"LIVE"};
}

export async function hideLimitedItem(env,body) {
  const itemId=String(body.item_id||"").trim();
  if(!/^\d+$/.test(itemId)) throw new Error("Item ID tidak valid.");
  const existing=await env.DB.prepare(
    "SELECT item_id,name,collection_name FROM limited_inventory_items WHERE item_id=?"
  ).bind(itemId).first();
  if(!existing) throw new Error("Item LIVE tidak ditemukan.");
  if(String(existing.collection_name||"LIVE").toUpperCase()==="HIDDEN") {
    throw new Error("Item ini sudah dihapus dari LIVE COLLECTION.");
  }
  // Every row in limited_inventory_items is Roblox inventory. Legacy OTHER labels
  // are stale metadata, not evidence that this is a manual product. Manual products
  // live in the separate products table and never reach this action.
  const result=await env.DB.prepare(
    "UPDATE limited_inventory_items SET collection_name='HIDDEN',updated_at=CURRENT_TIMESTAMP WHERE item_id=? AND UPPER(COALESCE(collection_name,'LIVE'))<>'HIDDEN'"
  ).bind(itemId).run();
  if(!Number(result.meta?.changes||0)) throw new Error("Item gagal dihapus. Muat ulang inventory lalu coba lagi.");
  const hidden=await env.DB.prepare(
    "SELECT item_id,name,collection_name FROM limited_inventory_items WHERE item_id=?"
  ).bind(itemId).first();
  if(!hidden||String(hidden.collection_name).toUpperCase()!=="HIDDEN") {
    throw new Error("Verifikasi penghapusan item LIVE gagal.");
  }
  return {ok:true,item_id:itemId,name:hidden.name,collection_name:"HIDDEN"};
}

export function extractDiscordComponentText(components) {
  const text = [];
  const visit = nodes => {
    for (const node of nodes || []) {
      if (typeof node?.content === "string") text.push(node.content);
      if (Array.isArray(node?.components)) visit(node.components);
    }
  };
  visit(components);
  return text.join("\n");
}

export function verifyLimitedListingComponents(expectedComponents, actualComponents) {
  const expected = [];
  const actual = [];
  const collect = (nodes, target) => {
    for (const node of nodes || []) {
      if (typeof node?.content === "string") target.push(node.content);
      if (Array.isArray(node?.components)) collect(node.components, target);
    }
  };
  collect(expectedComponents, expected);
  collect(actualComponents, actual);
  const matches = expected.length === actual.length &&
    expected.every((content, index) => content === actual[index]);
  return { ok: matches, expected_component_count: expected.length, actual_component_count: actual.length };
}

export function isLimitedListingStale(lastUpdatedAt, lastPublishedAt) {
  const lastUpdated = Date.parse(lastUpdatedAt || "") || 0;
  const lastPublished = Date.parse(lastPublishedAt || "") || 0;
  return lastUpdated > 0 && lastPublished < lastUpdated;
}

export function combineLimitedListingItems(inventoryItems = [], manualProducts = []) {
  const inventory = (inventoryItems || []).map(item => ({
    ...item,
    // Roblox Inventory API is the source of truth for LIVE; never reclassify these rows as OTHER.
    collection_name: "LIVE",
    source: "roblox_inventory"
  }));
  const manual = (manualProducts || [])
    .filter(product => Number(product.active) === 1 && Number(product.stock) > 0)
    .map(product => ({
      item_id: "manual-" + String(product.id),
      name: String(product.name || "Manual Product"),
      stock: Number(product.stock) || 0,
      price_idr: Number(product.price_idr) || 0,
      collection_name: "OTHER",
      source: "manual"
    }));
  return [...inventory, ...manual];
}

export function buildLimitedListingComponents(items, timestamp = "", ticketChannelId = "1585622348642394185") {
  const formatted = timestamp
    ? (() => {
        const parts = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Jakarta", day: "2-digit", month: "2-digit", year: "numeric",
          hour: "2-digit", minute: "2-digit", hourCycle: "h23"
        }).formatToParts(new Date(timestamp));
        const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
        return values.day + "/" + values.month + "/" + values.year + "-" + values.hour + ":" + values.minute;
      })()
    : "Belum tersedia";
  const activeItems = (items || []).filter(item => Number(item.stock) > 0);
  const formatPrice = value => "Rp. " + new Intl.NumberFormat("id-ID", {
    maximumFractionDigits: 0
  }).format(Math.max(0, Number(value) || 0));
  const liveItems = activeItems.filter(item => String(item.collection_name || "LIVE").toUpperCase() === "LIVE");
  const otherItems = activeItems.filter(item => String(item.collection_name || "LIVE").toUpperCase() === "OTHER");
  const collectionText = (title, collectionItems) => {
    if (!collectionItems.length) return "**" + title + "**\nBelum ada item.";
    const rows = collectionItems.map(item => ({
      name: String(item.name || "Roblox Limited #" + item.item_id).replace(/[\r\n]/g, " "),
      stock: String(Math.max(0, Number(item.stock) || 0)),
      price: formatPrice(item.price_idr)
    }));
    const nameWidth = Math.max("Nama Item".length, ...rows.map(row => row.name.length));
    const stockWidth = Math.max("Stok".length, ...rows.map(row => row.stock.length));
    const priceWidth = Math.max("Harga".length, ...rows.map(row => row.price.length));
    const line = (name, stock, price) =>
      name.padEnd(nameWidth) + "  " + stock.padStart(stockWidth) + "  " + price.padStart(priceWidth);
    const table = [
      line("Nama Item", "Stok", "Harga"),
      "-".repeat(nameWidth) + "  " + "-".repeat(stockWidth) + "  " + "-".repeat(priceWidth),
      ...rows.map(row => line(row.name, row.stock, row.price))
    ].join("\n");
    return "**" + title + "**\n\`\`\`\n" + table + "\n\`\`\`";
  };
  const safeTicketChannel = /^\d{15,22}$/.test(String(ticketChannelId))
    ? String(ticketChannelId)
    : "1585622348642394185";

  return [
    { type: 10, content: "### 👑 FS STORE — PRICELIST ITEM LIMITED" },
    {
      type: 10,
      content: "↳ Harga di bawah dapat berubah sewaktu-waktu sesuai value marketplace\n" +
        "↳ Harga di bawah telah di sesuaikan untuk harga market sekarang\n" +
        "↳ Jam Operasional: 15.00 – 22.00 WIB\n\n" +
        "**Last Updated: " + formatted + " (Snapshot)**"
    },
    {
      type: 17,
      accent_color: 15548997,
      components: [
        { type: 10, content: collectionText("Live COLLECTION", liveItems) },
        { type: 14, spacing: 1 },
        { type: 10, content: collectionText("Other COLLECTION", otherItems) }
      ]
    },
    { type: 14, spacing: 1 },
    { type: 10, content: "OrderHere <#" + safeTicketChannel + ">" }
  ];
}

export async function publishLimitedListing(env) {
  const channel = String(await setting(env, "limited_listing_channel_id", "")).trim();
  if (!/^\d{15,22}$/.test(channel)) throw new Error("Limited Listing Channel ID belum dikonfigurasi di Beranda.");
  if (!env.DISCORD_BOT_TOKEN) throw new Error("DISCORD_BOT_TOKEN belum dikonfigurasi.");
  const [rows, manualRows, timestamp] = await Promise.all([
    env.DB.prepare("SELECT item_id,name,stock,price_idr,collection_name FROM limited_inventory_items WHERE stock>0 AND COALESCE(collection_name,'LIVE')<>'HIDDEN' ORDER BY name COLLATE NOCASE").all(),
    env.DB.prepare("SELECT id,name,stock,price_idr,active FROM products WHERE active=1 AND stock>0 ORDER BY name COLLATE NOCASE").all(),
    setting(env, "limited_inventory_last_updated_at", await setting(env, "rolimons_inventory_last_updated_at", ""))
  ]);
  const inventoryItems = rows.results || [];
  const manualProducts = manualRows.results || [];
  const items = combineLimitedListingItems(inventoryItems, manualProducts);
  const ticketChannelId = await setting(env, "ticket_channel_id", "1585622348642394185");
  const components = buildLimitedListingComponents(items, timestamp, ticketChannelId);
  const payload = { flags: 32768, allowed_mentions: { parse: [] }, components };
  const old = await setting(env, "limited_listing_message_id", "");
  let message = null;
  if (old) {
    try {
      message = await discordApi("/channels/" + channel + "/messages/" + old, env.DISCORD_BOT_TOKEN, {
        method: "PATCH", body: JSON.stringify(payload)
      });
    } catch (error) {
      if (error.status !== 404 && error.status !== 403) throw error;
      console.warn("Limited listing message could not be edited; attempting replacement.", {
        channel_id: channel, message_id: old, status: error.status
      });
    }
  }
  if (!message) message = await discordApi("/channels/" + channel + "/messages", env.DISCORD_BOT_TOKEN, {
    method: "POST", body: JSON.stringify(payload)
  });
  if (!message?.id) throw new Error("Discord tidak mengembalikan Message ID setelah menerima listing.");
  const verifiedMessage = await discordApi("/channels/" + channel + "/messages/" + message.id, env.DISCORD_BOT_TOKEN);
  const verification = verifyLimitedListingComponents(components, verifiedMessage.components || []);
  if (!verification.ok) {
    throw new Error("Discord menerima Message ID tetapi isi listing hasil baca ulang tidak identik dengan data yang dikirim (" +
      items.length + " item diperiksa, " + verification.actual_component_count + "/" +
      verification.expected_component_count + " komponen terbaca). Listing belum ditandai berhasil agar bisa dicoba ulang.");
  }
  const now = new Date().toISOString();
  await Promise.all([
    setSetting(env, "limited_listing_message_id", message.id),
    setSetting(env, "limited_listing_last_published_at", now),
    setSetting(env, "limited_listing_item_count", items.length),
    setSetting(env, "limited_listing_copy_count", items.reduce((sum, item) => sum + Number(item.stock || 0), 0))
  ]);
  return {
    ok: true, message_id: message.id, channel_id: channel, last_updated_at: timestamp,
    item_count: items.length, copy_count: items.reduce((sum, item) => sum + Number(item.stock || 0), 0),
    live_item_count: items.filter(item => item.source !== "manual" && String(item.collection_name || "LIVE").toUpperCase() === "LIVE").length,
    other_item_count: items.filter(item => String(item.collection_name || "LIVE").toUpperCase() === "OTHER").length,
    manual_product_count: manualProducts.length
  };
}
