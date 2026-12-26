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
