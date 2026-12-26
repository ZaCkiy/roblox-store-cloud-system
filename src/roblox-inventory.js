const INVENTORY_API = "https://inventory.roblox.com/v1/users";
const THUMBNAIL_API = "https://thumbnails.roblox.com/v1/assets";
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const MAX_BACKOFF_MS = 60 * 60 * 1000;
const BASE_BACKOFF_MS = 60 * 1000;
const REQUEST_COOLDOWN_MS = 15 * 1000;

function retryAfterMs(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

export function calculateRobloxBackoff(attempt, retryAfter = 0) {
  const exponent = Math.min(Math.max(Number(attempt || 1) - 1, 0), 10);
  return Math.max(Math.max(0, Number(retryAfter) || 0), Math.min(BASE_BACKOFF_MS * (2 ** exponent), MAX_BACKOFF_MS));
}

export function normalizeRobloxCollectibles(payload) {
  if (!payload || !Array.isArray(payload.data)) {
    throw new Error("Roblox Inventory API mengembalikan format tidak dikenal. Data lama tetap dipertahankan.");
  }
  const grouped = new Map();
  const seenCopies = new Set();
  for (let index = 0; index < payload.data.length; index++) {
    const row = payload.data[index];
    const assetId = String(row?.assetId ?? "").trim();
    if (!/^\d+$/.test(assetId)) continue;
    const userAssetId = row?.userAssetId == null ? "" : String(row.userAssetId);
    const serial = row?.serialNumber == null ? "" : String(row.serialNumber);
    const copyKey = userAssetId ? "uaid:" + userAssetId : (serial ? "serial:" + assetId + ":" + serial : "");
    if (copyKey && seenCopies.has(copyKey)) continue;
    if (copyKey) seenCopies.add(copyKey);
    const current = grouped.get(assetId) || {
      item_id: assetId,
      name: String(row?.name || "Roblox Limited #" + assetId).slice(0, 100),
      stock: 0,
      rap: null,
      serial_numbers: []
    };
    current.stock += 1;
    const rap = Number(row?.recentAveragePrice);
    if (Number.isFinite(rap) && rap >= 0) current.rap = current.rap == null ? rap : Math.max(current.rap, rap);
    if (serial && current.serial_numbers.length < 100) current.serial_numbers.push(serial);
    if (current.name.startsWith("Roblox Limited #") && row?.name) current.name = String(row.name).slice(0, 100);
    grouped.set(assetId, current);
  }
  return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function readJson(response, label) {
  const text = await response.text();
  if (!response.ok) {
    const error = new Error(response.status === 429
      ? "Roblox Inventory API membatasi request (HTTP 429). Data inventory sebelumnya tetap dipertahankan."
      : response.status === 401
        ? "Roblox Inventory API menolak autentikasi (HTTP 401). Periksa secret ROBLOX_OPEN_CLOUD_API_KEY dan izin inventory read."
        : response.status === 403
          ? "Inventory Roblox tidak dapat dibaca (HTTP 403). Pastikan inventory akun publik dan API key memiliki izin inventory read."
          : label + " mengembalikan HTTP " + response.status + ".");
    error.status = response.status;
    error.retryAfterMs = retryAfterMs(response.headers?.get?.("Retry-After"));
    error.detail = text.slice(0, 300);
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(label + " mengembalikan JSON tidak valid. Data inventory sebelumnya tetap dipertahankan.");
  }
}

export async function fetchRobloxCollectibles(userId, apiKey = "", fetchImpl = fetch) {
  const groupedRows = [];
  const cursors = new Set();
  let cursor = "";
  let pageCount = 0;
  do {
    if (pageCount >= MAX_PAGES) throw new Error("Inventory melebihi batas aman " + MAX_PAGES + " halaman. Tidak ada data yang diubah.");
    const url = new URL(INVENTORY_API + "/" + encodeURIComponent(userId) + "/assets/collectibles");
    url.searchParams.set("limit", String(PAGE_SIZE));
    url.searchParams.set("sortOrder", "Asc");
    if (cursor) url.searchParams.set("cursor", cursor);
    const headers = { Accept: "application/json" };
    if (apiKey) headers["x-api-key"] = apiKey;
    const response = await fetchImpl(url.toString(), { method: "GET", headers, signal: AbortSignal.timeout(18000) });
    const payload = await readJson(response, "Roblox Inventory API");
    if (!Array.isArray(payload.data)) throw new Error("Roblox Inventory API tidak mengirim daftar data. Data sebelumnya tetap dipertahankan.");
    groupedRows.push(...payload.data);
    pageCount += 1;
    const next = payload.nextPageCursor == null ? "" : String(payload.nextPageCursor);
    if (next && (next === cursor || cursors.has(next))) throw new Error("Cursor Roblox berulang. Sinkronisasi dibatalkan agar stok tidak salah.");
    if (next) cursors.add(next);
    cursor = next;
  } while (cursor);
  const items = normalizeRobloxCollectibles({ data: groupedRows });
  if (!items.length) throw new Error("Roblox Inventory API berhasil dihubungi tetapi tidak menemukan Limited Asset. Data sebelumnya tidak dihapus.");
  return {
    items,
    page_count: pageCount,
    copy_count: items.reduce((sum, item) => sum + item.stock, 0),
    raw_count: groupedRows.length
  };
}

export async function fetchRobloxThumbnails(assetIds, fetchImpl = fetch) {
  const result = {};
  for (let i = 0; i < assetIds.length; i += 50) {
    const chunk = assetIds.slice(i, i + 50);
    const url = new URL(THUMBNAIL_API);
    url.searchParams.set("assetIds", chunk.join(","));
    url.searchParams.set("size", "420x420");
    url.searchParams.set("format", "Png");
    url.searchParams.set("isCircular", "false");
    try {
      const response = await fetchImpl(url.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
      if (!response.ok) continue;
      const payload = await response.json();
      for (const row of payload?.data || []) {
        const id = String(row?.targetId || "");
        const image = String(row?.imageUrl || "");
        if (/^\d+$/.test(id) && /^https:\/\//i.test(image)) result[id] = image;
      }
    } catch {
      // Thumbnails are optional enrichment; inventory sync must still succeed.
    }
  }
  return result;
}

async function getSetting(env, key, fallback = "") {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  return row?.value ?? fallback;
}

async function setSetting(env, key, value) {
  await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP")
    .bind(key, String(value)).run();
}

async function cachedResult(env, userId, status, message = "") {
  const rows = await env.DB.prepare("SELECT COUNT(*) AS total FROM limited_inventory_items WHERE stock>0").first();
  const lastUpdated = await getSetting(env, "limited_inventory_last_updated_at", await getSetting(env, "rolimons_inventory_last_updated_at", ""));
  if (Number(rows?.total || 0) > 0 && lastUpdated) {
    return { ok: true, cached: true, status, user_id: userId, last_updated_at: lastUpdated, message };
  }
  throw new Error(message || "Belum ada data inventory tersimpan. Sinkronisasi belum berhasil.");
}

export async function syncRobloxInventory(env, { force = false } = {}) {
  const userId = String(await getSetting(env, "roblox_inventory_user_id", await getSetting(env, "rolimons_user_id", "3181935827"))).trim();
  if (!/^\d{1,20}$/.test(userId)) throw new Error("Roblox User ID tidak valid.");
  const apiKey = String(env.ROBLOX_OPEN_CLOUD_API_KEY || "").trim();
  const now = Date.now();
  const retryAt = Number(await getSetting(env, "limited_inventory_retry_at", "0")) || 0;
  const lastRequest = Number(await getSetting(env, "limited_inventory_last_request_at", "0")) || 0;
  const cooldownUntil = lastRequest + REQUEST_COOLDOWN_MS;
  if (retryAt > now) return cachedResult(env, userId, "rate_limited", "Roblox meminta jeda hingga " + new Date(retryAt).toISOString() + ". Data sebelumnya tetap dipakai.");
  if (cooldownUntil > now) return cachedResult(env, userId, "cooldown", "Request terakhir masih dalam jeda aman. Data tersimpan tetap ditampilkan.");
  await setSetting(env, "limited_inventory_last_request_at", now);
  const failures = Number(await getSetting(env, "limited_inventory_429_count", "0")) || 0;
  try {
    const inventory = await fetchRobloxCollectibles(userId, apiKey);
    const ids = inventory.items.map(item => item.item_id);
    const thumbnails = await fetchRobloxThumbnails(ids);
    const existing = await env.DB.prepare("SELECT item_id,stock,rap,value,thumbnail_url FROM limited_inventory_items").all();
    const existingById = new Map((existing.results || []).map(row => [String(row.item_id), row]));
    const payload = inventory.items.map(item => {
      const old = existingById.get(item.item_id) || {};
      return {
        item_id: item.item_id,
        name: item.name,
        rap: item.rap == null ? Number(old.rap || 0) : item.rap,
        value: Number(old.value || 0),
        stock: item.stock,
        thumbnail_url: thumbnails[item.item_id] || String(old.thumbnail_url || "")
      };
    });
    const previousById = existingById;
    const changedCount = payload.filter(item => Number(previousById.get(item.item_id)?.stock || 0) !== item.stock).length
      + [...previousById.keys()].filter(id => !ids.includes(id) && Number(previousById.get(id)?.stock || 0) > 0).length;
    const jsonPayload = JSON.stringify(payload);
    const upsert = env.DB.prepare(
      "INSERT INTO limited_inventory_items(item_id,name,acronym,rap,value,stock,price_idr,thumbnail_url,collection_name,last_seen_at,updated_at) " +
      "SELECT json_extract(j.value,'$.item_id'),json_extract(j.value,'$.name'),COALESCE((SELECT acronym FROM limited_inventory_items WHERE item_id=json_extract(j.value,'$.item_id')),'')," +
      "json_extract(j.value,'$.rap'),json_extract(j.value,'$.value'),json_extract(j.value,'$.stock')," +
      "COALESCE((SELECT price_idr FROM limited_inventory_items WHERE item_id=json_extract(j.value,'$.item_id')),0),json_extract(j.value,'$.thumbnail_url')," +
      "COALESCE((SELECT collection_name FROM limited_inventory_items WHERE item_id=json_extract(j.value,'$.item_id')),'LIVE'),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP " +
      "FROM json_each(?) AS j WHERE true " +
      "ON CONFLICT(item_id) DO UPDATE SET name=excluded.name,rap=CASE WHEN excluded.rap>0 THEN excluded.rap ELSE limited_inventory_items.rap END," +
      "stock=excluded.stock,thumbnail_url=CASE WHEN excluded.thumbnail_url<>'' THEN excluded.thumbnail_url ELSE limited_inventory_items.thumbnail_url END," +
      "last_seen_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP"
    ).bind(jsonPayload);
    const stale = env.DB.prepare(
      "UPDATE limited_inventory_items SET stock=0,updated_at=CURRENT_TIMESTAMP WHERE stock>0 AND item_id NOT IN (SELECT json_extract(j.value,'$.item_id') FROM json_each(?) AS j)"
    ).bind(jsonPayload);
    await env.DB.batch([upsert, stale]);
    const timestamp = new Date().toISOString();
    await env.DB.prepare("INSERT INTO limited_inventory_sync_logs(source,status,item_count,changed_count,error_message) VALUES('roblox_open_cloud','success',?,?, '')")
      .bind(payload.length, changedCount).run();
    await Promise.all([
      setSetting(env, "limited_inventory_last_updated_at", timestamp),
      setSetting(env, "limited_inventory_sync_status", "success"),
      setSetting(env, "limited_inventory_sync_source", "roblox_open_cloud"),
      setSetting(env, "limited_inventory_page_count", inventory.page_count),
      setSetting(env, "limited_inventory_copy_count", inventory.copy_count),
      setSetting(env, "limited_inventory_retry_at", "0"),
      setSetting(env, "limited_inventory_429_count", "0"),
      setSetting(env, "rolimons_inventory_last_updated_at", timestamp),
      setSetting(env, "rolimons_inventory_sync_status", "success"),
      setSetting(env, "rolimons_inventory_retry_at", "0")
    ]);
    return {
      ok: true,
      cached: false,
      source: "roblox_open_cloud",
      user_id: userId,
      item_count: payload.length,
      copy_count: inventory.copy_count,
      page_count: inventory.page_count,
      thumbnail_count: Object.keys(thumbnails).length,
      rap_source: "Roblox recentAveragePrice",
      value_source: "Rolimons cache if previously available; otherwise unavailable",
      last_updated_at: timestamp
    };
  } catch (error) {
    const retry = error.status === 429 ? calculateRobloxBackoff(failures + 1, error.retryAfterMs) : 0;
    if (error.status === 429) {
      await Promise.all([
        setSetting(env, "limited_inventory_429_count", failures + 1),
        setSetting(env, "limited_inventory_retry_at", Date.now() + retry)
      ]);
    }
    await env.DB.prepare("INSERT INTO limited_inventory_sync_logs(source,status,item_count,changed_count,error_message) VALUES('roblox_open_cloud','failed',0,0,?)")
      .bind(String(error.message || error).slice(0, 500)).run().catch(() => {});
    await setSetting(env, "limited_inventory_sync_status", error.status === 429 ? "rate_limited" : "failed");
    if (error.status === 429) return cachedResult(env, userId, "rate_limited", error.message);
    throw error;
  }
}

export const ROBLOX_INVENTORY_CONFIG = {
  pageSize: PAGE_SIZE,
  maxPages: MAX_PAGES,
  requestCooldownMs: REQUEST_COOLDOWN_MS
};
