import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_CATEGORIES,
  PRICING_MODES,
  normalizeSlug,
  buildModalRowsForStep,
  validateFieldAnswers,
  calculateServicePrice,
  buildMainMenuButtonRows,
  buildConfigSnapshot,
  resolveTicketPricingMode
} from "../src/services-v2.js";

test("default registry contains the seven approved DC STORE categories", () => {
  assert.equal(DEFAULT_CATEGORIES.length, 7);
  assert.deepEqual(
    DEFAULT_CATEGORIES.map(category => category.slug),
    [
      "robux_visend",
      "robux_vilog",
      "robux_komu",
      "limited_item",
      "open_gig_gamepass",
      "jasa_ugc",
      "fee_rekber_mm"
    ]
  );
});

test("legacy pricing defaults remain editable and preserve Rp13 Robux baseline", () => {
  const visend = DEFAULT_CATEGORIES.find(category => category.slug === "robux_visend");
  const limited = DEFAULT_CATEGORIES.find(category => category.slug === "limited_item");

  assert.equal(visend.pricing_mode, "auto_per_unit");
  assert.equal(visend.pricing.default_unit_price_idr, 13);
  assert.equal(visend.is_legacy, 1);
  assert.equal(limited.is_legacy, 1);
  assert.equal(limited.pricing_mode, "admin_per_unit");
  assert.equal(limited.pricing.allow_discount_code, 1);
});

test("each approved pricing mode is represented by the pricing engine", () => {
  for (const category of DEFAULT_CATEGORIES) {
    assert.ok(PRICING_MODES.includes(category.pricing_mode), category.slug);
    assert.equal(category.pricing.pricing_mode, category.pricing_mode, category.slug);
  }
});

test("legacy Robux tickets without snapshots keep Admin-set pricing while V2 snapshots control new tickets", () => {
  assert.equal(
    resolveTicketPricingMode({ ticket_type: "robux", service_slug: "robux_visend", pricing_mode: "auto_per_unit" }, null),
    "admin_per_unit"
  );
  assert.equal(
    resolveTicketPricingMode({ ticket_type: "robux", service_slug: "", pricing_mode: "auto_per_unit" }, null),
    "admin_per_unit"
  );
  assert.equal(
    resolveTicketPricingMode(
      { ticket_type: "robux", service_slug: "robux_visend", pricing_mode: "admin_per_unit" },
      { pricing_mode: "auto_per_unit" }
    ),
    "auto_per_unit"
  );
  assert.equal(
    resolveTicketPricingMode({ ticket_type: "limited_item", pricing_mode: "admin_per_unit" }, null),
    "admin_per_unit"
  );
});

test("slug normalization is deterministic and constrained", () => {
  assert.equal(normalizeSlug("  Jasa UGC & Design  "), "jasa_ugc_design");
  assert.equal(normalizeSlug("Robux---Vilog"), "robux_vilog");
  assert.equal(normalizeSlug(""), "");
});

test("Discord modal builder limits each step to five enabled fields", () => {
  const fields = Array.from({ length: 12 }, (_, index) => ({
    field_key: `field_${index + 1}`,
    label: `Field ${index + 1}`,
    field_type: "short_text",
    required: 1,
    enabled: index === 5 ? 0 : 1
  }));

  const first = buildModalRowsForStep(fields, 1);
  const second = buildModalRowsForStep(fields, 2);
  const third = buildModalRowsForStep(fields, 3);

  assert.equal(first.rows.length, 5);
  assert.equal(first.hasMore, true);
  assert.equal(second.rows.length, 5);
  assert.equal(second.hasMore, true);
  assert.equal(third.rows.length, 1);
  assert.equal(third.hasMore, false);
  assert.equal(first.totalActive, 11);
});

test("form validator accepts valid values and normalizes grouped integers", () => {
  const fields = [
    { field_key: "roblox_username", label: "Username", field_type: "short_text", required: 1, min_val: 3, max_val: 20, validation_pattern: "^[A-Za-z0-9_]+$", enabled: 1 },
    { field_key: "robux_amount", label: "Jumlah Robux", field_type: "number", required: 1, min_val: 1, max_val: 100000, enabled: 1 },
    { field_key: "gamepass_url", label: "Link", field_type: "link", required: 1, enabled: 1 }
  ];

  const result = validateFieldAnswers(fields, {
    roblox_username: "Player_123",
    robux_amount: "1.000",
    gamepass_url: "https://www.roblox.com/game-pass/123"
  }, { min_quantity: 100, max_quantity: 5000 });

  assert.equal(result.ok, true);
  assert.deepEqual(result.cleaned, {
    roblox_username: "Player_123",
    robux_amount: "1000",
    gamepass_url: "https://www.roblox.com/game-pass/123"
  });
});

test("form validator rejects missing required fields and invalid select options", () => {
  const fields = [
    { field_key: "username", label: "Username", field_type: "short_text", required: 1, enabled: 1 },
    { field_key: "platform", label: "Platform", field_type: "select", required: 1, options: ["PC", "Mobile"], enabled: 1 }
  ];

  const result = validateFieldAnswers(fields, { username: "", platform: "Console" });
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 2);
});

test("form validator enforces quantity bounds from the category pricing rules", () => {
  const fields = [
    { field_key: "quantity", label: "Jumlah", field_type: "number", required: 1, min_val: 1, max_val: 100000, enabled: 1 }
  ];

  const below = validateFieldAnswers(fields, { quantity: "2" }, { min_quantity: 5, max_quantity: 20 });
  const above = validateFieldAnswers(fields, { quantity: "21" }, { min_quantity: 5, max_quantity: 20 });

  assert.equal(below.ok, false);
  assert.equal(above.ok, false);
  assert.match(below.errors[0], /minimal 5/);
  assert.match(above.errors[0], /maksimal 20/);
});

test("unsupported file fields fail closed during form validation", () => {
  const result = validateFieldAnswers([
    { field_key: "proof", label: "Bukti", field_type: "file", required: 1, enabled: 1 }
  ], { proof: "upload://file" });

  assert.equal(result.ok, false);
  assert.match(result.errors[0], /upload file yang belum didukung/);
});

test("pricing engine calculates per-unit totals and caps discounts at 90 percent", () => {
  const result = calculateServicePrice({
    pricingMode: "auto_per_unit",
    unitPriceIdr: 13,
    quantity: 1000,
    discountPercent: 120,
    allowDiscountCode: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.subtotal_idr, 13000);
  assert.equal(result.discount_percent, 90);
  assert.equal(result.total_idr, 1300);
});

test("fixed, proposal, and manual-fee modes do not multiply by submitted quantity", () => {
  for (const pricingMode of ["admin_fixed", "buyer_proposal", "manual_fee"]) {
    const result = calculateServicePrice({ pricingMode, unitPriceIdr: 25000, quantity: 9 });
    assert.equal(result.ok, true);
    assert.equal(result.quantity, 1);
    assert.equal(result.total_idr, 25000);
  }
});

test("pricing engine rejects unsafe integer totals", () => {
  const result = calculateServicePrice({
    pricingMode: "auto_per_unit",
    unitPriceIdr: Number.MAX_SAFE_INTEGER,
    quantity: 2
  });
  assert.equal(result.ok, false);
});

test("main menu uses Discord row limits and preserves legacy interaction IDs", () => {
  const rows = buildMainMenuButtonRows(DEFAULT_CATEGORIES);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.components.length), [5, 2]);
  assert.equal(rows[0].components[0].custom_id, "storefront_buy_robux");
  assert.equal(rows[0].components[3].custom_id, "storefront_buy_limited");
  assert.equal(rows[0].components[4].custom_id, "storefront_svc:open_gig_gamepass");
});

test("disabled categories are excluded from the Main Menu", () => {
  const categories = DEFAULT_CATEGORIES.map((category, index) => ({
    ...category,
    enabled: index === 2 ? 0 : 1
  }));
  const rows = buildMainMenuButtonRows(categories);
  const ids = rows.flatMap(row => row.components.map(component => component.custom_id));

  assert.equal(ids.length, 6);
  assert.ok(!ids.includes("storefront_svc:robux_komu"));
});

test("ticket configuration snapshot captures category and pricing configuration", () => {
  const category = DEFAULT_CATEGORIES[0];
  const snapshot = buildConfigSnapshot(category);

  assert.equal(snapshot.slug, "robux_visend");
  assert.equal(snapshot.pricing_mode, "auto_per_unit");
  assert.equal(snapshot.pricing.default_unit_price_idr, 13);
  assert.deepEqual(snapshot.fields.map(field => field.field_key), [
    "roblox_username",
    "robux_amount",
    "discount_code"
  ]);
  assert.ok(snapshot.captured_at);
});
