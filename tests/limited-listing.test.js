import test from "node:test";
import assert from "node:assert/strict";
import { buildLimitedListingComponents } from "../src/rolimons.js";

test("Discord listing publishes every positive-stock item as name and stock", () => {
  const items = Array.from({ length: 13 }, (_, index) => ({
    item_id: String(index + 1), name: "Limited Item " + (index + 1), stock: index % 3 + 1
  }));
  const components = buildLimitedListingComponents(items, "2026-12-27T00:08:33.000Z");
  const serialized = JSON.stringify(components);
  for (const item of items) {
    assert.match(serialized, new RegExp(item.name));
    assert.match(serialized, new RegExp("Stok: " + item.stock));
  }
  const containers = components.filter(component => component.type === 17);
  assert.equal(containers.length, 2);
  assert.ok(containers.every(container => container.components.length <= 10));
  assert.ok(containers.every(container => container.components.slice(1).every(child => child.type === 10)));
  assert.doesNotMatch(serialized, /"type":9/);
  assert.ok(components.length <= 40);
  assert.match(serialized, /Last Updated/);
});

test("Discord listing excludes zero-stock inventory and keeps empty state", () => {
  const components = buildLimitedListingComponents([
    { item_id: "1", name: "Available", stock: 2 },
    { item_id: "2", name: "Sold Out", stock: 0 }
  ]);
  const serialized = JSON.stringify(components);
  assert.match(serialized, /Available/);
  assert.doesNotMatch(serialized, /Sold Out/);
  assert.match(serialized, /Jumlah: \*\*1 jenis item\*\*/);
});


test("Discord pricelist uses FS STORE format with LIVE and OTHER collection headings", () => {
  const components = buildLimitedListingComponents([
    { item_id: "1", name: "8-Bit Royal Crown", stock: 1, price_idr: 2650000, collection_name: "LIVE" },
    { item_id: "2", name: "Shaggy", stock: 2, price_idr: 125000, collection_name: "OTHER" },
    { item_id: "3", name: "Sold Out", stock: 0, price_idr: 999, collection_name: "LIVE" }
  ], "2026-12-27T00:08:33.000Z", "1585622348642394185");

  assert.deepEqual(components.map(component => component.type), [10, 10, 17, 14, 10]);
  assert.equal(components[0].content, "### 👑 FS STORE — PRICELIST ITEM LIMITED");
  assert.match(components[1].content, /Harga di bawah dapat berubah sewaktu-waktu sesuai value marketplace/);
  assert.match(components[1].content, /Harga di bawah telah di sesuaikan untuk harga market sekarang/);
  assert.match(components[1].content, /Jam Operasional: 15\.00 – 22\.00 WIB/);
  assert.match(components[1].content, /Last Updated: 27\/12\/2026-07:08 \(Realtime\)/);
  const collection = components[2];
  assert.equal(collection.type, 17);
  assert.equal(collection.accent_color, 15548997);
  assert.deepEqual(collection.components.map(component => component.type), [10, 14, 10]);
  assert.match(collection.components[0].content, /\\*\\*Live COLLECTION\\*\\*/);
  assert.match(collection.components[0].content, /8-Bit Royal Crown ➜ \\*\\*Stok: 1\\*\\* ➜ Rp\\. 2\\.650\\.000/);
  assert.match(collection.components[2].content, /\\*\\*Other COLLECTION\\*\\*/);
  assert.match(collection.components[2].content, /Shaggy ➜ \\*\\*Stok: 2\\*\\* ➜ Rp\\. 125\\.000/);
  assert.doesNotMatch(JSON.stringify(components), /Sold Out/);
  assert.equal(components[4].content, "OrderHere <#1585622348642394185>");
});
