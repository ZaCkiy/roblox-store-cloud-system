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
  assert.equal(components.filter(component => component.type === 17).length, 2);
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
