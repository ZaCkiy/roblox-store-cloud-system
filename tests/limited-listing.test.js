import test from "node:test";
import assert from "node:assert/strict";
import { buildLimitedListingComponents, verifyLimitedListingComponents } from "../src/rolimons.js";

test("Discord listing keeps the requested Components V2 structure and header", () => {
  const items = Array.from({ length: 13 }, (_, index) => ({
    item_id: String(index + 1),
    name: "Limited Item " + (index + 1),
    stock: index % 3 + 1,
    price_idr: 1000000 + index,
    collection_name: index % 2 ? "OTHER" : "LIVE"
  }));
  const components = buildLimitedListingComponents(items, "2026-12-27T00:08:33.000Z");
  assert.deepEqual(components.map(component => component.type), [10, 10, 17, 14, 10]);
  assert.equal(components[0].content, "### 👑 FS STORE — PRICELIST ITEM LIMITED");
  assert.match(components[1].content, /Harga di bawah dapat berubah sewaktu-waktu sesuai value marketplace/);
  assert.match(components[1].content, /Harga di bawah telah di sesuaikan untuk harga market sekarang/);
  assert.match(components[1].content, /Jam Operasional: 15\.00 – 22\.00 WIB/);
  assert.match(components[1].content, /Last Updated: 27\/12\/2026-07:08 \(Realtime\)/);
  const collection = components[2];
  assert.equal(collection.accent_color, 15548997);
  assert.deepEqual(collection.components.map(component => component.type), [10, 14, 10]);
  assert.match(collection.components[0].content, /\*\*Live COLLECTION\*\*/);
  assert.match(collection.components[2].content, /\*\*Other COLLECTION\*\*/);
  for (const item of items) {
    const target = item.collection_name === "LIVE" ? collection.components[0].content : collection.components[2].content;
    assert.ok(target.includes(item.name));
    assert.ok(target.includes(String(item.stock)));
    assert.ok(target.includes(new Intl.NumberFormat("id-ID").format(item.price_idr)));
  }
  assert.ok(components.length <= 40);
  assert.equal(components[4].content, "OrderHere <#1585622348642394185>");
});

test("LIVE and OTHER each render three aligned columns and zero-stock items are excluded", () => {
  const components = buildLimitedListingComponents([
    { item_id: "1", name: "8-Bit Extra Life", stock: 1, price_idr: 0, collection_name: "LIVE" },
    { item_id: "2", name: "8-Bit HP Bar", stock: 12, price_idr: 125000, collection_name: "LIVE" },
    { item_id: "3", name: "Shaggy", stock: 2, price_idr: 2650000, collection_name: "OTHER" },
    { item_id: "4", name: "Sold Out", stock: 0, price_idr: 999, collection_name: "OTHER" }
  ]);
  const live = components[2].components[0].content;
  const other = components[2].components[2].content;
  for (const content of [live, other]) {
    assert.match(content, /Nama Item\s+Stok\s+Harga/);
    assert.match(content, /```[\s\S]*```/);
    const table = content.split("\n").filter(line => line.includes("  "));
    assert.ok(table.length >= 3);
    for (const line of table) assert.equal(line.split(/ {2,}/).length, 3);
  }
  assert.match(live, /8-Bit Extra Life\s+1\s+Rp\. 0/);
  assert.match(live, /8-Bit HP Bar\s+12\s+Rp\. 125\.000/);
  assert.doesNotMatch(live, /Shaggy|Sold Out/);
  assert.match(other, /Shaggy\s+2\s+Rp\. 2\.650\.000/);
  assert.doesNotMatch(other, /Sold Out/);
});

test("Discord listing uses safe fallback ticket channel when configuration is invalid", () => {
  const components = buildLimitedListingComponents([], "", "invalid");
  assert.equal(components[4].content, "OrderHere <#1585622348642394185>");
  assert.match(components[1].content, /Last Updated: Belum tersedia \(Realtime\)/);
});


test("read-back verification requires exact component text, including names, stock and prices", () => {
  const items = [
    { item_id: "1", name: "A Limited Item With A Name Longer Than Thirty Six Characters", stock: 3, price_idr: 125000, collection_name: "LIVE" },
    { item_id: "2", name: "Other Item", stock: 7, price_idr: 2650000, collection_name: "OTHER" }
  ];
  const expected = buildLimitedListingComponents(items, "2026-12-27T00:08:33.000Z");
  const clone = value => JSON.parse(JSON.stringify(value));
  assert.equal(verifyLimitedListingComponents(expected, clone(expected)).ok, true);

  const wrongStock = clone(expected);
  wrongStock[2].components[0].content = wrongStock[2].components[0].content.replace("  3  ", "  2  ");
  assert.equal(verifyLimitedListingComponents(expected, wrongStock).ok, false);

  const wrongPrice = clone(expected);
  wrongPrice[2].components[2].content = wrongPrice[2].components[2].content.replace("Rp. 2.650.000", "Rp. 2.560.000");
  assert.equal(verifyLimitedListingComponents(expected, wrongPrice).ok, false);

  assert.ok(expected[2].components[0].content.includes(items[0].name));
});
