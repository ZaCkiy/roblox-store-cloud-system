import test from "node:test";
import assert from "node:assert/strict";
import { buildLimitedListingComponents } from "../src/rolimons.js";

test("Discord listing uses the requested FS STORE Components V2 structure", () => {
  const items = Array.from({ length: 13 }, (_, index) => ({
    item_id: String(index + 1),
    name: "Limited Item " + (index + 1),
    stock: index % 3 + 1,
    price_idr: 1000000 + index,
    collection_name: index % 2 ? "OTHER" : "LIVE"
  }));
  const components = buildLimitedListingComponents(items, "2026-12-27T00:08:33.000Z");
  const serialized = JSON.stringify(components);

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
  assert.match(collection.components[0].content, /\*\*Live COLLECTION\*\*/);
  assert.match(collection.components[2].content, /\*\*Other COLLECTION\*\*/);
  for (const item of items) {
    assert.ok(serialized.includes(item.name));
    assert.ok(serialized.includes("Stok: " + item.stock));
    assert.ok(serialized.includes(new Intl.NumberFormat("id-ID").format(item.price_idr)));
  }
  assert.ok(components.length <= 40);
  assert.equal(components[4].content, "OrderHere <#1585622348642394185>");
});

test("Discord listing separates LIVE and OTHER items and excludes zero stock", () => {
  const components = buildLimitedListingComponents([
    { item_id: "1", name: "8-Bit Royal Crown", stock: 1, price_idr: 2650000, collection_name: "LIVE" },
    { item_id: "2", name: "Shaggy", stock: 2, price_idr: 125000, collection_name: "OTHER" },
    { item_id: "3", name: "Sold Out", stock: 0, price_idr: 999, collection_name: "LIVE" }
  ], "2026-12-27T00:08:33.000Z", "1585622348642394185");

  assert.match(components[2].components[0].content, /8-Bit Royal Crown ➜ \*\*Stok: 1\*\* ➜ Rp\. 2\.650\.000/);
  assert.doesNotMatch(components[2].components[0].content, /Shaggy/);
  assert.match(components[2].components[2].content, /Shaggy ➜ \*\*Stok: 2\*\* ➜ Rp\. 125\.000/);
  assert.doesNotMatch(JSON.stringify(components), /Sold Out/);
});

test("Discord listing uses safe fallback ticket channel when configuration is invalid", () => {
  const components = buildLimitedListingComponents([], "", "invalid");
  assert.equal(components[4].content, "OrderHere <#1585622348642394185>");
  assert.match(components[1].content, /Last Updated: Belum tersedia \(Realtime\)/);
});

test("each collection renders a three-column monospaced table with aligned values", () => {
  const components = buildLimitedListingComponents([
    { item_id: "1", name: "8-Bit Extra Life", stock: 1, price_idr: 0, collection_name: "LIVE" },
    { item_id: "2", name: "8-Bit HP Bar", stock: 12, price_idr: 125000, collection_name: "LIVE" },
    { item_id: "3", name: "Shaggy", stock: 2, price_idr: 2650000, collection_name: "OTHER" }
  ]);
  for (const index of [0, 2]) {
    const content = components[2].components[index].content;
    assert.match(content, /Nama Item\\s+Stok\\s+Harga/);
    assert.match(content, /\\`\\`\\`[\\s\\S]*\\`\\`\\`/);
    const tableLines = content.split("\\n").filter(line => line.includes("  "));
    assert.ok(tableLines.length >= 3);
    for (const line of tableLines) {
      assert.equal(line.split(/ {2,}/).length, 3);
    }
  }
});
