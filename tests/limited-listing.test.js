import test from "node:test";
import assert from "node:assert/strict";
import { buildLimitedListingComponents, verifyLimitedListingComponents, publishLimitedListing, saveLimitedItem, combineLimitedListingItems } from "../src/rolimons.js";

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
  assert.match(components[1].content, /Last Updated: 27\/12\/2026-07:08 \(Snapshot\)/);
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
  assert.match(components[1].content, /Last Updated: Belum tersedia \(Snapshot\)/);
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


test("publishing reads price and collection from D1 and preserves both in Discord payload", async () => {
  const inventoryRows = [
    { item_id: "101", name: "Live Limited", stock: 3, price_idr: 125000, collection_name: "LIVE" },
    { item_id: "102", name: "8-Bit HP Bar", stock: 2, price_idr: 125000, collection_name: "OTHER" }
  ];
  const manualRows = [
    { id: 19, name: "Poison Horns", stock: 1, price_idr: 110000000, active: 1 },
    { id: 20, name: "Frozen Horns", stock: 1, price_idr: 145000000, active: 1 }
  ];
  const settings = {
    limited_listing_channel_id: "123456789012345678",
    limited_inventory_last_updated_at: "2026-12-27T00:08:33.000Z",
    rolimons_inventory_last_updated_at: "2026-12-27T00:08:33.000Z",
    ticket_channel_id: "1585622348642394185",
    limited_listing_message_id: ""
  };
  const writes = [];
  const queries = [];
  let sentPayload;
  const db = {
    prepare(sql) {
      queries.push(sql);
      let args = [];
      const statement = {
        bind(...values) { args = values; return statement; },
        async first() { return { value: settings[args[0]] || "" }; },
        async all() { return { results: sql.includes("FROM products") ? manualRows : inventoryRows }; },
        async run() {
          writes.push({ sql, args });
          if (sql.includes("INSERT INTO settings")) settings[args[0]] = String(args[1]);
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith("/channels/123456789012345678/messages")) {
      sentPayload = JSON.parse(options.body);
      return new Response(JSON.stringify({ id: "987654321098765432", components: sentPayload.components }), { status: 200 });
    }
    if (String(url).endsWith("/channels/123456789012345678/messages/987654321098765432")) {
      return new Response(JSON.stringify({ id: "987654321098765432", components: sentPayload.components }), { status: 200 });
    }
    throw new Error("Unexpected Discord URL: " + url);
  };
  try {
    const result = await publishLimitedListing({ DB: db, DISCORD_BOT_TOKEN: "test-token" });
    assert.equal(result.ok, true);
    assert.equal(result.item_count, 4);
    assert.equal(result.live_item_count, 2);
    assert.equal(result.other_item_count, 2);
    assert.equal(result.manual_product_count, 2);
    assert.ok(queries.some(sql => /SELECT item_id,name,stock,price_idr,collection_name FROM limited_inventory_items WHERE stock>0 AND COALESCE\(collection_name,'LIVE'\)<>'HIDDEN'/.test(sql)));
    assert.ok(queries.some(sql => /SELECT id,name,stock,price_idr,active FROM products WHERE active=1 AND stock>0/.test(sql)));
    const live = sentPayload.components[2].components[0].content;
    const other = sentPayload.components[2].components[2].content;
    assert.match(live, /Live Limited\s+3\s+Rp\. 125\.000/);
    assert.match(live, /8-Bit HP Bar\s+2\s+Rp\. 125\.000/);
    assert.doesNotMatch(live, /Poison Horns|Frozen Horns/);
    assert.doesNotMatch(other, /8-Bit HP Bar/);
    assert.match(other, /Poison Horns\s+1\s+Rp\. 110\.000\.000/);
    assert.match(other, /Frozen Horns\s+1\s+Rp\. 145\.000\.000/);
    assert.ok(writes.some(write => write.args[0] === "limited_listing_last_published_at"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("saving a Roblox inventory item changes price only and never reclassifies LIVE", async () => {
  const row = { item_id: "202", price_idr: 0, collection_name: "OTHER" };
  const db = {
    prepare(sql) {
      let args = [];
      const statement = {
        bind(...values) { args = values; return statement; },
        async run() {
          assert.match(sql, /UPDATE limited_inventory_items SET price_idr=\?,updated_at/);
          assert.doesNotMatch(sql, /collection_name\s*=/);
          row.price_idr = args[0];
          return { meta: { changes: 1 } };
        },
        async first() {
          assert.match(sql, /SELECT price_idr FROM limited_inventory_items/);
          return { price_idr: row.price_idr };
        }
      };
      return statement;
    }
  };
  const result = await saveLimitedItem({ DB: db }, { item_id: "202", price_idr: 2650000, collection_name: "OTHER" });
  assert.deepEqual(result, { ok: true, item_id: "202", price_idr: 2650000, collection_name: "LIVE" });
  assert.equal(row.collection_name, "OTHER", "the save operation must not mutate inventory classification");
  const merged = combineLimitedListingItems([{
    item_id: row.item_id, name: "Roblox source item", stock: 1, price_idr: row.price_idr, collection_name: row.collection_name
  }], []);
  const components = buildLimitedListingComponents(merged);
  assert.match(components[2].components[0].content, /Roblox source item\s+1\s+Rp\. 2\.650\.000/);
  assert.match(components[2].components[2].content, /Belum ada item/);
});

test("hiding a Roblox inventory item repairs stale OTHER classification and marks it HIDDEN", async () => {
  const row={item_id:"303",name:"8-Bit HP Bar",collection_name:"OTHER"};
  const writes=[];
  const db={
    prepare(sql){
      let args=[];
      const statement={
        bind(...values){args=values;return statement;},
        async first(){
          if(sql.includes("SELECT item_id,name,collection_name")) return {...row};
          return null;
        },
        async run(){
          writes.push({sql,args});
          assert.match(sql,/SET collection_name='HIDDEN'/);
          row.collection_name="HIDDEN";
          return {meta:{changes:1}};
        }
      };
      return statement;
    }
  };
  const {hideLimitedItem}=await import("../src/rolimons.js");
  const result=await hideLimitedItem({DB:db},{item_id:"303"});
  assert.deepEqual(result,{ok:true,item_id:"303",name:"Hidden Limited",collection_name:"HIDDEN"});
  assert.equal(row.collection_name,"HIDDEN");
  assert.equal(writes.length,1);
});

test("manual products are merged into OTHER while LIVE inventory values remain unchanged", () => {
  const liveInventory = [
    { item_id: "live-1", name: "Roblox Live Item", stock: 4, price_idr: 15000, collection_name: "LIVE" }
  ];
  const manualProducts = [
    { id: 19, name: "Poison Horns", stock: 1, price_idr: 110000000, active: 1 },
    { id: 20, name: "Frozen Horns", stock: 1, price_idr: 145000000, active: 1 },
    { id: 21, name: "Archived Manual", stock: 8, price_idr: 500, active: 0 },
    { id: 22, name: "Sold Out Manual", stock: 0, price_idr: 500, active: 1 }
  ];
  const merged = combineLimitedListingItems(liveInventory, manualProducts);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].name, liveInventory[0].name);
  assert.equal(merged[0].stock, liveInventory[0].stock);
  assert.equal(merged[0].price_idr, liveInventory[0].price_idr);
  assert.equal(merged[0].collection_name, "LIVE");
  assert.deepEqual(merged.slice(1).map(item => [item.name, item.stock, item.price_idr, item.collection_name]), [
    ["Poison Horns", 1, 110000000, "OTHER"],
    ["Frozen Horns", 1, 145000000, "OTHER"]
  ]);
  const components = buildLimitedListingComponents(merged);
  assert.match(components[2].components[0].content, /Roblox Live Item\s+4\s+Rp\. 15\.000/);
  assert.doesNotMatch(components[2].components[0].content, /Poison Horns|Frozen Horns/);
  assert.match(components[2].components[2].content, /Poison Horns\s+1\s+Rp\. 110\.000\.000/);
  assert.match(components[2].components[2].content, /Frozen Horns\s+1\s+Rp\. 145\.000\.000/);
});

