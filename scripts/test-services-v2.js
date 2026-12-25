import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CATEGORIES,
  buildMainMenuButtonRows,
  buildModalRowsForStep,
  validateFieldAnswers,
  calculateServicePrice,
  saveTicketSnapshotAndFields,
  buildTicketProofSummary
} from "../src/services-v2.js";

test("seven official categories keep their approved pricing modes", () => {
  assert.deepEqual(
    DEFAULT_CATEGORIES.map(({ slug, pricing_mode }) => [slug, pricing_mode]),
    [
      ["robux_visend", "auto_per_unit"],
      ["robux_vilog", "admin_per_unit"],
      ["robux_komu", "admin_per_unit"],
      ["limited_item", "admin_per_unit"],
      ["open_gig_gamepass", "buyer_proposal"],
      ["jasa_ugc", "admin_fixed"],
      ["fee_rekber_mm", "manual_fee"]
    ]
  );
  assert.equal(DEFAULT_CATEGORIES.find(item => item.slug === "robux_visend").pricing.default_unit_price_idr, 13);
  assert.equal(DEFAULT_CATEGORIES.find(item => item.slug === "limited_item").is_legacy, 1);
});

test("all seven default buyer forms accept representative valid submissions", () => {
  const answersBySlug = {
    robux_visend: { roblox_username: "Player_01", robux_amount: "1000", discount_code: "" },
    robux_vilog: { roblox_username: "Player_01", robux_amount: "1000", notes: "" },
    robux_komu: { roblox_username: "Player_01", robux_amount: "1000", notes: "" },
    limited_item: { roblox_username: "Player_01", item_name: "Dominus", quantity: "2", discount_code: "" },
    open_gig_gamepass: { roblox_username: "Player_01", gamepass_link: "https://www.roblox.com/game-pass/123", proposed_price_idr: "50000", notes: "" },
    jasa_ugc: { roblox_username: "Player_01", ugc_service_type: "Custom Aksesoris", reference_link: "https://example.com/ref", job_description: "Buat aksesoris sesuai referensi", notes: "" },
    fee_rekber_mm: { party_one_discord_id: "123456789012345678", party_two_discord_id: "987654321098765432", transaction_amount_idr: "500000", transaction_description: "Transaksi item Roblox", notes: "" }
  };
  for (const category of DEFAULT_CATEGORIES) {
    const result = validateFieldAnswers(category.fields, answersBySlug[category.slug], category.pricing);
    assert.equal(result.ok, true, category.slug + ": " + result.errors.join("; "));
  }
});

test("Main Menu shows every enabled category in Discord-safe rows", () => {
  const rows = buildMainMenuButtonRows(DEFAULT_CATEGORIES);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.components.length), [5, 2]);
  assert.equal(rows.flatMap(row => row.components).length, 7);
  assert.ok(rows.every(row => row.components.length <= 5));
  const disabled = buildMainMenuButtonRows(DEFAULT_CATEGORIES.map((item, index) =>
    index === 0 ? { ...item, enabled: 0 } : item
  ));
  assert.equal(disabled.flatMap(row => row.components).length, 6);
});

test("dynamic forms paginate at five fields per Discord modal", () => {
  const fields = Array.from({ length: 6 }, (_, index) => ({
    field_key: "field_" + index,
    label: "Field " + index,
    field_type: "short_text",
    required: 1,
    enabled: 1
  }));
  const first = buildModalRowsForStep(fields, 1);
  const second = buildModalRowsForStep(fields, 2);
  assert.equal(first.rows.length, 5);
  assert.equal(first.hasMore, true);
  assert.equal(second.rows.length, 1);
  assert.equal(second.hasMore, false);
});

test("dynamic field validation enforces required, numeric, link and select rules", () => {
  const fields = [
    { field_key: "username", label: "Username", field_type: "short_text", required: 1, min_val: 3, max_val: 20, enabled: 1 },
    { field_key: "quantity", label: "Quantity", field_type: "number", required: 1, min_val: 1, max_val: 2000, enabled: 1 },
    { field_key: "link", label: "Reference", field_type: "link", required: 1, min_val: 8, max_val: 300, enabled: 1 },
    { field_key: "type", label: "Type", field_type: "select", required: 1, options: ["UGC", "Upload"], enabled: 1 }
  ];
  const valid = validateFieldAnswers(fields, {
    username: "Player_01",
    quantity: "1,000",
    link: "https://example.com/item",
    type: "ugc"
  }, { max_quantity: 2000 });
  assert.equal(valid.ok, true);
  assert.equal(valid.cleaned.quantity, "1000");
  assert.equal(valid.cleaned.type, "UGC");

  const invalid = validateFieldAnswers(fields, {
    username: "x",
    quantity: "0",
    link: "javascript:alert(1)",
    type: "other"
  });
  const conflictingBounds = validateFieldAnswers([
    { field_key: "quantity", label: "Quantity", field_type: "number", required: 1, min_val: 80, max_val: 100, enabled: 1 }
  ], { quantity: "90" }, { min_quantity: 90, max_quantity: 50 });
  assert.equal(conflictingBounds.ok, false);
  assert.match(conflictingBounds.errors[0], /rentang jumlah yang tidak valid/);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.errors.length, 4);
});

test("pricing engine handles all pricing modes and discount gating", () => {
  assert.equal(calculateServicePrice({ pricingMode: "auto_per_unit", unitPriceIdr: 13, quantity: 1000 }).total_idr, 13000);
  assert.equal(calculateServicePrice({ pricingMode: "admin_per_unit", unitPriceIdr: 250, quantity: 4 }).total_idr, 1000);
  assert.equal(calculateServicePrice({ pricingMode: "buyer_proposal", unitPriceIdr: 50000, quantity: 4 }).total_idr, 50000);
  assert.equal(calculateServicePrice({ pricingMode: "admin_fixed", unitPriceIdr: 75000, quantity: 4 }).total_idr, 75000);
  assert.equal(calculateServicePrice({ pricingMode: "manual_fee", unitPriceIdr: 10000, quantity: 4 }).total_idr, 10000);
  assert.equal(calculateServicePrice({
    pricingMode: "auto_per_unit", unitPriceIdr: 1000, quantity: 10,
    discountPercent: 10, allowDiscountCode: true
  }).total_idr, 9000);
  assert.equal(calculateServicePrice({
    pricingMode: "auto_per_unit", unitPriceIdr: 1000, quantity: 10,
    discountPercent: 10, allowDiscountCode: false
  }).total_idr, 10000);
  assert.equal(calculateServicePrice({
    pricingMode: "auto_per_unit", unitPriceIdr: Number.MAX_SAFE_INTEGER, quantity: 2
  }).ok, false);
});

test("ticket snapshots are inserted once and field answers are persisted", async () => {
  const statements = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          sql,
          bind(...values) { return { sql, values }; }
        };
      },
      async batch(items) { statements.push(...items); }
    }
  };
  const category = {
    slug: "robux_visend",
    name: "Robux Visend",
    pricing_mode: "auto_per_unit",
    pricing: { default_unit_price_idr: 13 },
    fields: [{ field_key: "roblox_username", label: "Username Roblox", field_type: "short_text" }],
    ticket_rules: { auto_quote_on_claim: true },
    messages: {}
  };
  await saveTicketSnapshotAndFields(env, "TICKET-1", category, { roblox_username: "Player_01" });
  assert.match(statements[0].sql, /^INSERT INTO ticket_config_snapshots/);
  assert.doesNotMatch(statements[0].sql, /OR REPLACE/i);
  assert.equal(JSON.parse(statements[0].values[4]).pricing.default_unit_price_idr, 13);
  assert.equal(statements.length, 2);
  assert.equal(statements[1].values[4], "Player_01");
});

test("ticket creation must fail if its immutable snapshot cannot be stored", async () => {
  const env = {
    DB: {
      prepare(sql) {
        return { sql, bind(...values) { return { sql, values }; } };
      },
      async batch() { throw new Error("snapshot write failed"); }
    }
  };
  const category = {
    slug: "robux_visend",
    name: "Robux Visend",
    pricing_mode: "auto_per_unit",
    pricing: { default_unit_price_idr: 13 },
    fields: [],
    ticket_rules: {},
    messages: {}
  };
  await assert.rejects(
    saveTicketSnapshotAndFields(env, "TICKET-2", category, {}),
    /snapshot write failed/
  );
});

test("payment proof summary includes dynamic UGC and Rekber form answers", () => {
  const ugc = buildTicketProofSummary(
    { ticket_type: "limited_item", service_name_snapshot: "Jasa UGC", item_name: "Custom Aksesoris", quantity: 1 },
    [
      { label_snapshot: "Jenis jasa UGC", value_text: "Custom Aksesoris" },
      { label_snapshot: "Deskripsi pekerjaan", value_text: "Membuat aksesori low-poly" }
    ]
  );
  assert.equal(ugc.serviceLabel, "Jasa UGC");
  assert.match(ugc.detail, /Jenis jasa UGC/);
  assert.match(ugc.detail, /Membuat aksesori low-poly/);

  const rekber = buildTicketProofSummary(
    { ticket_type: "limited_item", service_name_snapshot: "Fee Rekber MM", item_name: "Fee Rekber MM", quantity: 1 },
    [
      { label_snapshot: "Discord ID pihak pertama", value_text: "123456789012345678" },
      { label_snapshot: "Nominal transaksi (Rp)", value_text: "500000" },
      { label_snapshot: "Deskripsi transaksi", value_text: "Trade limited item" }
    ]
  );
  assert.equal(rekber.serviceLabel, "Fee Rekber MM");
  assert.match(rekber.detail, /123456789012345678/);
  assert.match(rekber.detail, /500000/);
  assert.match(rekber.detail, /Trade limited item/);
});

test("payment proof summary retains legacy fallback when no saved fields exist", () => {
  const legacy = buildTicketProofSummary(
    { ticket_type: "robux", robux_amount: 1000 },
    []
  );
  assert.equal(legacy.serviceLabel, "Robux Visend");
  assert.equal(legacy.detail, "1.000 Robux");
});
