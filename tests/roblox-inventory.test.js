import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeRobloxCollectibles,
  fetchRobloxCollectibles,
  syncRobloxInventory,
  calculateRobloxBackoff,
  countChangedInventoryItems,
  resolveSyncedCollection,
  getRobloxCooldown
} from "../src/roblox-inventory.js";

test("Roblox inventory always resolves to LIVE regardless of stale D1 collection labels", () => {
  assert.equal(resolveSyncedCollection("HIDDEN"), "LIVE");
  assert.equal(resolveSyncedCollection("hidden"), "LIVE");
  assert.equal(resolveSyncedCollection("LIVE"), "LIVE");
  assert.equal(resolveSyncedCollection("OTHER"), "LIVE");
  assert.equal(resolveSyncedCollection(null), "LIVE");
});

test("Update Now moves Roblox-owned assets from stale OTHER or HIDDEN labels back to LIVE", async () => {
  const settings = {
    roblox_inventory_user_id: "3181935827",
    limited_inventory_retry_at: "0",
    limited_inventory_last_request_at: "0",
    limited_inventory_429_count: "0"
  };
  const existingRows = [
    { item_id: "123", stock: 1, rap: 0, value: 0, thumbnail_url: "", collection_name: "HIDDEN" },
    { item_id: "456", stock: 1, rap: 0, value: 0, thumbnail_url: "", collection_name: "OTHER" }
  ];
  const batchWrites = [];
  const db = {
    prepare(sql) {
      let args = [];
      const statement = {
        get sql() { return sql; },
        get args() { return args; },
        bind(...values) { args = values; return statement; },
        async first() {
          if (sql.includes("SELECT value FROM settings WHERE key=?")) return { value: settings[args[0]] ?? null };
          return null;
        },
        async all() {
          if (sql.includes("SELECT item_id,stock,rap,value,thumbnail_url,collection_name")) return { results: existingRows };
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO settings")) settings[args[0]] = String(args[1]);
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    },
    async batch(statements) {
      batchWrites.push(...statements);
      return [];
    }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: [
      { assetId: 123, name: "Hidden Hat", userAssetId: 1 },
      { assetId: 456, name: "Other Hat", userAssetId: 2 }
    ],
    nextPageCursor: null
  }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const result = await syncRobloxInventory({ DB: db });
    assert.equal(result.ok, true);
    const upsert = batchWrites[0];
    assert.match(upsert.sql, /collection_name=excluded\.collection_name/);
    const payload = JSON.parse(upsert.args[0]);
    assert.deepEqual(payload.map(item => [item.item_id, item.collection_name]), [
      ["123", "LIVE"],
      ["456", "LIVE"]
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("counts changed, new, and removed inventory rows without undefined identifiers", () => {
  const existing = [
    { item_id: "1", stock: 2 },
    { item_id: "2", stock: 1 },
    { item_id: "3", stock: 4 }
  ];
  const next = [
    { item_id: "1", stock: 3 },
    { item_id: "2", stock: 1 },
    { item_id: "4", stock: 2 }
  ];
  assert.equal(countChangedInventoryItems(existing, next), 3);
  assert.equal(countChangedInventoryItems([], next), 3);
  assert.equal(countChangedInventoryItems(existing, existing), 0);
});

test("groups every collectible copy by assetId and counts distinct copies", () => {
  const result = normalizeRobloxCollectibles({ data: [
    { assetId: 123, name: "Limited Hat", userAssetId: 1, serialNumber: 1, recentAveragePrice: 1200 },
    { assetId: 123, name: "Limited Hat", userAssetId: 2, serialNumber: 2, recentAveragePrice: 1500 },
    { assetId: 456, name: "Rare Face", userAssetId: 3, serialNumber: 8, recentAveragePrice: 900 }
  ] });
  assert.equal(result.length, 2);
  assert.equal(result.find(x => x.item_id === "123").stock, 2);
  assert.equal(result.find(x => x.item_id === "123").name, "Limited Hat");
  assert.equal("rap" in result.find(x => x.item_id === "123"), false);
  assert.equal(result.find(x => x.item_id === "456").stock, 1);
  assert.equal(result.find(x => x.item_id === "456").name, "Rare Face");
});

test("deduplicates copies repeated across pages by userAssetId", () => {
  const result = normalizeRobloxCollectibles({ data: [
    { assetId: 123, name: "Limited Hat", userAssetId: 1 },
    { assetId: 123, name: "Limited Hat", userAssetId: 1 }
  ] });
  assert.equal(result[0].stock, 1);
});

test("paginates until nextPageCursor is empty", async () => {
  const urls = [];
  const pages = [
    { data: [{ assetId: 10, name: "A", userAssetId: 1 }], nextPageCursor: "cursor-2" },
    { data: [{ assetId: 10, name: "A", userAssetId: 2 }], nextPageCursor: null }
  ];
  const result = await fetchRobloxCollectibles("3181935827", "test-key", async (url, options) => {
    urls.push({ url, options });
    return new Response(JSON.stringify(pages[urls.length - 1]), { status: 200, headers: { "content-type": "application/json" } });
  });
  assert.equal(result.page_count, 2);
  assert.equal(result.copy_count, 2);
  assert.equal(result.items[0].stock, 2);
  assert.equal(urls[0].options.headers["x-api-key"], "test-key");
  assert.match(urls[1].url, /cursor=cursor-2/);
});

test("rejects repeated pagination cursor", async () => {
  await assert.rejects(
    fetchRobloxCollectibles("3181935827", "", async () => new Response(JSON.stringify({
      data: [{ assetId: 10, name: "A" }],
      nextPageCursor: "repeat"
    }), { status: 200 })),
    /Cursor Roblox berulang/
  );
});

test("rejects malformed payload and preserves callers from accidental empty stock", () => {
  assert.throws(() => normalizeRobloxCollectibles({ assets: [] }), /format tidak dikenal/i);
  assert.deepEqual(normalizeRobloxCollectibles({ data: [] }), []);
});

test("propagates Roblox 429 and Retry-After", async () => {
  await assert.rejects(
    fetchRobloxCollectibles("3181935827", "", async () => new Response("rate limited", {
      status: 429, headers: { "Retry-After": "120" }
    })),
    error => error.status === 429 && error.retryAfterMs === 120000
  );
});

test("exponential backoff respects Retry-After and caps at one hour", () => {
  assert.equal(calculateRobloxBackoff(1), 60000);
  assert.equal(calculateRobloxBackoff(3), 240000);
  assert.equal(calculateRobloxBackoff(20), 3600000);
  assert.equal(calculateRobloxBackoff(1, 180000), 180000);
});

test("reports Roblox request cooldown with a precise remaining countdown", () => {
  const now = 100000;
  assert.deepEqual(getRobloxCooldown(95000, 0, now), {
    cooldown_status: "cooldown", cooldown_until: 110000, remaining_ms: 10000
  });
  assert.deepEqual(getRobloxCooldown(95000, 130000, now), {
    cooldown_status: "rate_limited", cooldown_until: 130000, remaining_ms: 30000
  });
  assert.equal(getRobloxCooldown(0, 0, now).cooldown_status, "ready");
});
