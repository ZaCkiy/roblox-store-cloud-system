// DC STORE V2: Centralized Service Registry, Dynamic Form Builder,
// Pricing Engine, Global Payment Methods, and Immutable Ticket Snapshots.

export const PRICING_MODES = [
  "auto_per_unit",
  "admin_per_unit",
  "buyer_proposal",
  "admin_fixed",
  "manual_fee"
];

export const PRICING_MODE_LABELS = {
  auto_per_unit: "Otomatis per unit (default Rp13/Robux)",
  admin_per_unit: "Admin menentukan harga per unit",
  buyer_proposal: "Buyer ajukan harga, Admin keputusan/counteroffer",
  admin_fixed: "Admin menentukan harga total",
  manual_fee: "Admin menentukan fee manual"
};

export const FIELD_TYPES = [
  "short_text",
  "long_text",
  "number",
  "link",
  "select",
  "file"
];

export const SLUG_RE = /^[a-z0-9_]{2,40}$/;

function safeJson(raw, fallback) {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function resolveTicketPricingMode(ticket, snapshot) {
  const snapshotMode = String(snapshot?.pricing_mode || "");
  if (PRICING_MODES.includes(snapshotMode)) return snapshotMode;

  // Tickets created before Storefront V2 have no immutable snapshot.
  // Preserve their original Admin-set price flow instead of auto-quoting
  // them with the new Robux Visend default.
  const legacyRobux = !snapshot &&
    ticket?.ticket_type === "robux" &&
    (!ticket?.service_slug || ticket.service_slug === "robux_visend");
  if (legacyRobux) return "admin_per_unit";

  const storedMode = String(ticket?.pricing_mode || "");
  return PRICING_MODES.includes(storedMode) ? storedMode : "admin_per_unit";
}

export function normalizeSlug(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

export const DEFAULT_CATEGORIES = [
  {
    slug: "robux_visend",
    name: "Robux Visend",
    description: "Pembelian Robux via Visend dengan harga otomatis per Robux dan dukungan kode diskon.",
    icon: "",
    button_style: 1,
    sort_order: 1,
    enabled: 1,
    is_legacy: 1,
    legacy_ticket_type: "robux",
    pricing_mode: "auto_per_unit",
    ticket_rules: { require_claim: true, auto_quote_on_claim: true, allow_admin_override: true, admin_only_owner_thread: true },
    messages: {
      welcome: "{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat.",
      claim_notice: "{buyer}, tiket kamu telah di-claim oleh {admin}.\nID Pesanan: #{order_id}\nLayanan: {service}\nUsername Roblox: {roblox_username}",
      price_notice: "Rincian harga otomatis telah dikirim. Periksa lalu tekan Konfirmasi Harga."
    },
    pricing: {
      pricing_mode: "auto_per_unit",
      default_unit_price_idr: 13,
      min_quantity: 1,
      max_quantity: 100000000,
      min_price_idr: 1,
      max_price_idr: 100000000000,
      allow_discount_code: 1,
      require_buyer_approval: 1,
      allow_counteroffer: 0,
      rules: {}
    },
    fields: [
      { field_key: "roblox_username", label: "Username Roblox", field_type: "short_text", placeholder: "Contoh: PlayerName_123", required: 1, min_val: 3, max_val: 20, validation_pattern: "^[A-Za-z0-9_]{3,20}$", options: [], sort_order: 1, enabled: 1 },
      { field_key: "robux_amount", label: "Jumlah Robux", field_type: "number", placeholder: "Contoh: 1000", required: 1, min_val: 1, max_val: 100000000, validation_pattern: "", options: [], sort_order: 2, enabled: 1 },
      { field_key: "discount_code", label: "Kode diskon (opsional)", field_type: "short_text", placeholder: "Kosongkan jika tidak ada", required: 0, min_val: 0, max_val: 32, validation_pattern: "^[A-Za-z0-9_-]{3,32}$", options: [], sort_order: 3, enabled: 1 }
    ]
  },
  {
    slug: "robux_vilog",
    name: "Robux Vilog",
    description: "Pembelian Robux via Vilog. Harga per Robux ditentukan Admin setelah Claim.",
    icon: "",
    button_style: 1,
    sort_order: 2,
    enabled: 1,
    is_legacy: 0,
    legacy_ticket_type: "robux",
    pricing_mode: "admin_per_unit",
    ticket_rules: { require_claim: true, auto_quote_on_claim: false, allow_admin_override: true, admin_only_owner_thread: true },
    messages: {
      welcome: "{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Admin akan menentukan harga per Robux setelah Claim.",
      claim_notice: "{buyer}, tiket kamu telah di-claim oleh {admin}.\nID Pesanan: #{order_id}\nLayanan: {service}\nUsername Roblox: {roblox_username}"
    },
    pricing: {
      pricing_mode: "admin_per_unit",
      default_unit_price_idr: 0,
      min_quantity: 1,
      max_quantity: 100000000,
      min_price_idr: 1,
      max_price_idr: 100000000000,
      allow_discount_code: 0,
      require_buyer_approval: 1,
      allow_counteroffer: 0,
      rules: {}
    },
    fields: [
      { field_key: "roblox_username", label: "Username Roblox", field_type: "short_text", placeholder: "Contoh: PlayerName_123", required: 1, min_val: 3, max_val: 20, validation_pattern: "^[A-Za-z0-9_]{3,20}$", options: [], sort_order: 1, enabled: 1 },
      { field_key: "robux_amount", label: "Jumlah Robux", field_type: "number", placeholder: "Contoh: 1000", required: 1, min_val: 1, max_val: 100000000, validation_pattern: "", options: [], sort_order: 2, enabled: 1 },
      { field_key: "notes", label: "Catatan tambahan (opsional)", field_type: "long_text", placeholder: "Info tambahan untuk Admin...", required: 0, min_val: 0, max_val: 500, validation_pattern: "", options: [], sort_order: 3, enabled: 1 }
    ]
  },
  {
    slug: "robux_komu",
    name: "Robux Komu",
    description: "Pembelian Robux via Komunitas. Harga per Robux ditentukan Admin secara terpisah.",
    icon: "",
    button_style: 1,
    sort_order: 3,
    enabled: 1,
    is_legacy: 0,
    legacy_ticket_type: "robux",
    pricing_mode: "admin_per_unit",
    ticket_rules: { require_claim: true, auto_quote_on_claim: false, allow_admin_override: true, admin_only_owner_thread: true },
    messages: {
      welcome: "{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Admin akan menentukan harga per Robux setelah Claim.",
      claim_notice: "{buyer}, tiket kamu telah di-claim oleh {admin}.\nID Pesanan: #{order_id}\nLayanan: {service}\nUsername Roblox: {roblox_username}"
    },
    pricing: {
      pricing_mode: "admin_per_unit",
      default_unit_price_idr: 0,
      min_quantity: 1,
      max_quantity: 100000000,
      min_price_idr: 1,
      max_price_idr: 100000000000,
      allow_discount_code: 0,
      require_buyer_approval: 1,
      allow_counteroffer: 0,
      rules: {}
    },
    fields: [
      { field_key: "roblox_username", label: "Username Roblox", field_type: "short_text", placeholder: "Contoh: PlayerName_123", required: 1, min_val: 3, max_val: 20, validation_pattern: "^[A-Za-z0-9_]{3,20}$", options: [], sort_order: 1, enabled: 1 },
      { field_key: "robux_amount", label: "Jumlah Robux", field_type: "number", placeholder: "Contoh: 1000", required: 1, min_val: 1, max_val: 100000000, validation_pattern: "", options: [], sort_order: 2, enabled: 1 },
      { field_key: "notes", label: "Catatan tambahan (opsional)", field_type: "long_text", placeholder: "Info tambahan untuk Admin...", required: 0, min_val: 0, max_val: 500, validation_pattern: "", options: [], sort_order: 3, enabled: 1 }
    ]
  },
  {
    slug: "limited_item",
    name: "Limited Item",
    description: "Jual/beli Limited Item Roblox. Harga satuan ditentukan Admin dengan dukungan kode diskon.",
    icon: "",
    button_style: 2,
    sort_order: 4,
    enabled: 1,
    is_legacy: 1,
    legacy_ticket_type: "limited_item",
    pricing_mode: "admin_per_unit",
    ticket_rules: { require_claim: true, auto_quote_on_claim: false, allow_admin_override: true, admin_only_owner_thread: true },
    messages: {
      welcome: "{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Harga satuan akan ditentukan Admin.",
      claim_notice: "{buyer}, tiket kamu telah di-claim oleh {admin}.\nID Pesanan: #{order_id}\nLayanan: {service}\nUsername Roblox: {roblox_username}"
    },
    pricing: {
      pricing_mode: "admin_per_unit",
      default_unit_price_idr: 0,
      min_quantity: 1,
      max_quantity: 1000,
      min_price_idr: 1,
      max_price_idr: 100000000000,
      allow_discount_code: 1,
      require_buyer_approval: 1,
      allow_counteroffer: 0,
      rules: {}
    },
    fields: [
      { field_key: "roblox_username", label: "Username Roblox", field_type: "short_text", placeholder: "Contoh: PlayerName_123", required: 1, min_val: 3, max_val: 20, validation_pattern: "^[A-Za-z0-9_]{3,20}$", options: [], sort_order: 1, enabled: 1 },
      { field_key: "item_name", label: "Nama Limited Item", field_type: "short_text", placeholder: "Contoh: Dominus Frigidus", required: 1, min_val: 2, max_val: 100, validation_pattern: "", options: [], sort_order: 2, enabled: 1 },
      { field_key: "quantity", label: "Jumlah item", field_type: "number", placeholder: "1", required: 1, min_val: 1, max_val: 1000, validation_pattern: "", options: [], sort_order: 3, enabled: 1 },
      { field_key: "discount_code", label: "Kode diskon (opsional)", field_type: "short_text", placeholder: "Kosongkan jika tidak ada", required: 0, min_val: 0, max_val: 32, validation_pattern: "^[A-Za-z0-9_-]{3,32}$", options: [], sort_order: 4, enabled: 1 }
    ]
  },
  {
    slug: "open_gig_gamepass",
    name: "Open Gig Gamepass",
    description: "Ajukan harga untuk Open Gig Gamepass. Admin dapat menerima atau memberi counteroffer.",
    icon: "",
    button_style: 2,
    sort_order: 5,
    enabled: 1,
    is_legacy: 0,
    legacy_ticket_type: "limited_item",
    pricing_mode: "buyer_proposal",
    ticket_rules: { require_claim: true, auto_quote_on_claim: false, allow_counteroffer: true, admin_only_owner_thread: true },
    messages: {
      welcome: "{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Pengajuan harga kamu akan ditinjau Admin.",
      claim_notice: "{buyer}, tiket kamu telah di-claim oleh {admin}.\nID Pesanan: #{order_id}\nLayanan: {service}\nUsername Roblox: {roblox_username}"
    },
    pricing: {
      pricing_mode: "buyer_proposal",
      default_unit_price_idr: 0,
      min_quantity: 1,
      max_quantity: 1,
      min_price_idr: 1,
      max_price_idr: 100000000000,
      allow_discount_code: 0,
      require_buyer_approval: 1,
      allow_counteroffer: 1,
      rules: {}
    },
    fields: [
      { field_key: "roblox_username", label: "Username Roblox", field_type: "short_text", placeholder: "Contoh: PlayerName_123", required: 1, min_val: 3, max_val: 20, validation_pattern: "^[A-Za-z0-9_]{3,20}$", options: [], sort_order: 1, enabled: 1 },
      { field_key: "gamepass_link", label: "Link Gamepass", field_type: "link", placeholder: "https://www.roblox.com/game-pass/...", required: 1, min_val: 10, max_val: 300, validation_pattern: "", options: [], sort_order: 2, enabled: 1 },
      { field_key: "proposed_price_idr", label: "Harga yang diajukan (Rp)", field_type: "number", placeholder: "Contoh: 50000", required: 1, min_val: 1, max_val: 100000000000, validation_pattern: "", options: [], sort_order: 3, enabled: 1 },
      { field_key: "notes", label: "Catatan tambahan (opsional)", field_type: "long_text", placeholder: "Detail tambahan...", required: 0, min_val: 0, max_val: 500, validation_pattern: "", options: [], sort_order: 4, enabled: 1 }
    ]
  },
  {
    slug: "jasa_ugc",
    name: "Jasa UGC",
    description: "Pembuatan / jasa UGC Roblox. Admin menentukan harga setelah memeriksa referensi dan deskripsi.",
    icon: "",
    button_style: 2,
    sort_order: 6,
    enabled: 1,
    is_legacy: 0,
    legacy_ticket_type: "limited_item",
    pricing_mode: "admin_fixed",
    ticket_rules: { require_claim: true, auto_quote_on_claim: false, admin_only_owner_thread: true },
    messages: {
      welcome: "{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Admin akan meninjau deskripsi pekerjaan dan menentukan harga.",
      claim_notice: "{buyer}, tiket kamu telah di-claim oleh {admin}.\nID Pesanan: #{order_id}\nLayanan: {service}\nUsername Roblox: {roblox_username}"
    },
    pricing: {
      pricing_mode: "admin_fixed",
      default_unit_price_idr: 0,
      min_quantity: 1,
      max_quantity: 1,
      min_price_idr: 1,
      max_price_idr: 100000000000,
      allow_discount_code: 0,
      require_buyer_approval: 1,
      allow_counteroffer: 0,
      rules: {}
    },
    fields: [
      { field_key: "roblox_username", label: "Username Roblox", field_type: "short_text", placeholder: "Contoh: PlayerName_123", required: 1, min_val: 3, max_val: 20, validation_pattern: "^[A-Za-z0-9_]{3,20}$", options: [], sort_order: 1, enabled: 1 },
      { field_key: "ugc_service_type", label: "Jenis jasa UGC", field_type: "select", placeholder: "Contoh: Custom Aksesoris", required: 1, min_val: 2, max_val: 100, validation_pattern: "", options: ["Custom Aksesoris", "Upload UGC", "Revisi/Texture", "Lainnya"], sort_order: 2, enabled: 1 },
      { field_key: "reference_link", label: "Link referensi", field_type: "link", placeholder: "https://...", required: 1, min_val: 8, max_val: 300, validation_pattern: "", options: [], sort_order: 3, enabled: 1 },
      { field_key: "job_description", label: "Deskripsi pekerjaan", field_type: "long_text", placeholder: "Jelaskan konsep, warna, ukuran, deadline...", required: 1, min_val: 5, max_val: 1000, validation_pattern: "", options: [], sort_order: 4, enabled: 1 },
      { field_key: "notes", label: "Catatan tambahan (opsional)", field_type: "short_text", placeholder: "Info tambahan...", required: 0, min_val: 0, max_val: 300, validation_pattern: "", options: [], sort_order: 5, enabled: 1 }
    ]
  },
  {
    slug: "fee_rekber_mm",
    name: "Fee Rekber MM",
    description: "Layanan Rekber / Middleman dengan fee manual yang ditentukan Admin.",
    icon: "",
    button_style: 2,
    sort_order: 7,
    enabled: 1,
    is_legacy: 0,
    legacy_ticket_type: "limited_item",
    pricing_mode: "manual_fee",
    ticket_rules: { require_claim: true, auto_quote_on_claim: false, admin_only_owner_thread: true },
    messages: {
      welcome: "{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Admin akan menentukan fee rekber secara manual.",
      claim_notice: "{buyer}, tiket kamu telah di-claim oleh {admin}.\nID Pesanan: #{order_id}\nLayanan: {service}"
    },
    pricing: {
      pricing_mode: "manual_fee",
      default_unit_price_idr: 0,
      min_quantity: 1,
      max_quantity: 1,
      min_price_idr: 0,
      max_price_idr: 100000000000,
      allow_discount_code: 0,
      require_buyer_approval: 1,
      allow_counteroffer: 0,
      rules: {}
    },
    fields: [
      { field_key: "party_one_discord_id", label: "Discord ID pihak pertama", field_type: "short_text", placeholder: "Contoh: 123456789012345678", required: 1, min_val: 15, max_val: 22, validation_pattern: "^[0-9]{15,22}$", options: [], sort_order: 1, enabled: 1 },
      { field_key: "party_two_discord_id", label: "Discord ID pihak kedua", field_type: "short_text", placeholder: "Contoh: 987654321098765432", required: 1, min_val: 15, max_val: 22, validation_pattern: "^[0-9]{15,22}$", options: [], sort_order: 2, enabled: 1 },
      { field_key: "transaction_amount_idr", label: "Nominal transaksi (Rp)", field_type: "number", placeholder: "Contoh: 500000", required: 1, min_val: 1, max_val: 100000000000, validation_pattern: "", options: [], sort_order: 3, enabled: 1 },
      { field_key: "transaction_description", label: "Deskripsi transaksi", field_type: "long_text", placeholder: "Barang/jasa yang ditransaksikan...", required: 1, min_val: 5, max_val: 1000, validation_pattern: "", options: [], sort_order: 4, enabled: 1 },
      { field_key: "notes", label: "Catatan tambahan (opsional)", field_type: "short_text", placeholder: "Info tambahan...", required: 0, min_val: 0, max_val: 300, validation_pattern: "", options: [], sort_order: 5, enabled: 1 }
    ]
  }
];

function hydrateCategory(cat, pricingRow, fieldRows) {
  return {
    slug: cat.slug,
    name: cat.name,
    description: cat.description || "",
    icon: cat.icon || "",
    button_style: Number(cat.button_style || 1),
    sort_order: Number(cat.sort_order || 0),
    enabled: Number(cat.enabled) ? 1 : 0,
    is_legacy: Number(cat.is_legacy) ? 1 : 0,
    legacy_ticket_type: cat.legacy_ticket_type === "robux" ? "robux" : "limited_item",
    pricing_mode: PRICING_MODES.includes(cat.pricing_mode) ? cat.pricing_mode : "admin_fixed",
    ticket_rules: safeJson(cat.ticket_rules_json ?? cat.ticket_rules, {}),
    messages: safeJson(cat.messages_json ?? cat.messages, {}),
    pricing: pricingRow
      ? {
          pricing_mode: PRICING_MODES.includes(pricingRow.pricing_mode) ? pricingRow.pricing_mode : cat.pricing_mode,
          default_unit_price_idr: Number(pricingRow.default_unit_price_idr || 0),
          min_quantity: Number(pricingRow.min_quantity || 1),
          max_quantity: Number(pricingRow.max_quantity || 1000000),
          min_price_idr: Number(pricingRow.min_price_idr || 0),
          max_price_idr: Number(pricingRow.max_price_idr || 100000000000),
          allow_discount_code: Number(pricingRow.allow_discount_code) ? 1 : 0,
          require_buyer_approval: Number(pricingRow.require_buyer_approval) ? 1 : 0,
          allow_counteroffer: Number(pricingRow.allow_counteroffer) ? 1 : 0,
          rules: safeJson(pricingRow.rules_json, {})
        }
      : {
          pricing_mode: cat.pricing_mode,
          default_unit_price_idr: cat.slug === "robux_visend" ? 13 : 0,
          min_quantity: 1,
          max_quantity: 1000000,
          min_price_idr: 0,
          max_price_idr: 100000000000,
          allow_discount_code: cat.is_legacy ? 1 : 0,
          require_buyer_approval: 1,
          allow_counteroffer: cat.pricing_mode === "buyer_proposal" ? 1 : 0,
          rules: {}
        },
    fields: (fieldRows || []).map(f => ({
      id: f.id,
      field_key: f.field_key,
      label: f.label,
      field_type: FIELD_TYPES.includes(f.field_type) ? f.field_type : "short_text",
      placeholder: f.placeholder || "",
      required: Number(f.required) ? 1 : 0,
      min_val: f.min_val === null || f.min_val === undefined ? null : Number(f.min_val),
      max_val: f.max_val === null || f.max_val === undefined ? null : Number(f.max_val),
      validation_pattern: f.validation_pattern || "",
      options: Array.isArray(f.options) ? f.options : safeJson(f.options_json, []),
      sort_order: Number(f.sort_order || 0),
      enabled: Number(f.enabled) ? 1 : 0
    }))
  };
}

export async function listCategories(env, { enabledOnly = false } = {}) {
  try {
    const sql = enabledOnly
      ? "SELECT * FROM service_categories WHERE enabled=1 ORDER BY sort_order ASC, name ASC"
      : "SELECT * FROM service_categories ORDER BY sort_order ASC, name ASC";
    const [cats, pricings, fields] = await Promise.all([
      env.DB.prepare(sql).all(),
      env.DB.prepare("SELECT * FROM service_pricing_rules").all(),
      env.DB.prepare("SELECT * FROM service_fields ORDER BY sort_order ASC, id ASC").all()
    ]);
    if (!cats.results?.length) {
      return enabledOnly ? DEFAULT_CATEGORIES.filter(c => c.enabled) : DEFAULT_CATEGORIES;
    }
    const priceMap = new Map((pricings.results || []).map(r => [r.category_slug, r]));
    const fieldMap = new Map();
    for (const f of fields.results || []) {
      const list = fieldMap.get(f.category_slug) || [];
      list.push(f);
      fieldMap.set(f.category_slug, list);
    }
    return cats.results.map(c => hydrateCategory(c, priceMap.get(c.slug), fieldMap.get(c.slug) || []));
  } catch (error) {
    // Graceful fallback before migration 0008 is applied
    console.warn("listCategories fallback to defaults:", error?.message || error);
    return enabledOnly ? DEFAULT_CATEGORIES.filter(c => c.enabled) : DEFAULT_CATEGORIES;
  }
}

export async function getCategoryBySlug(env, slug) {
  const key = normalizeSlug(slug);
  if (!key) return null;
  try {
    const [cat, pricing, fields] = await Promise.all([
      env.DB.prepare("SELECT * FROM service_categories WHERE slug=?").bind(key).first(),
      env.DB.prepare("SELECT * FROM service_pricing_rules WHERE category_slug=?").bind(key).first(),
      env.DB.prepare("SELECT * FROM service_fields WHERE category_slug=? ORDER BY sort_order ASC, id ASC").bind(key).all()
    ]);
    if (cat) return hydrateCategory(cat, pricing, fields.results || []);
  } catch (error) {
    console.warn("getCategoryBySlug fallback:", error?.message || error);
  }
  return DEFAULT_CATEGORIES.find(c => c.slug === key) || null;
}

export async function saveCategory(env, input, { isNew = false } = {}) {
  const slug = normalizeSlug(input.slug || input.name);
  if (!SLUG_RE.test(slug)) throw new Error("Slug kategori harus 2-40 karakter (huruf kecil, angka, underscore).");
  const name = String(input.name || "").trim();
  if (!name || name.length > 60) throw new Error("Nama layanan wajib diisi (maks. 60 karakter).");
  const description = String(input.description || "").trim().slice(0, 1000);
  const icon = String(input.icon || "").trim().slice(0, 100);
  const buttonStyle = [1, 2, 3, 4].includes(Number(input.button_style)) ? Number(input.button_style) : 1;
  const sortOrder = Number.isFinite(Number(input.sort_order)) ? Math.max(0, Math.min(999, Math.round(Number(input.sort_order)))) : 99;
  const enabled = input.enabled === false || input.enabled === 0 || input.enabled === "0" ? 0 : 1;
  const pricingMode = PRICING_MODES.includes(input.pricing_mode) ? input.pricing_mode : "admin_fixed";
  const legacyType = input.legacy_ticket_type === "robux" || slug.startsWith("robux") ? "robux" : "limited_item";
  const ticketRules = input.ticket_rules && typeof input.ticket_rules === "object" ? input.ticket_rules : {};
  const messages = input.messages && typeof input.messages === "object" ? input.messages : {};

  if (isNew) {
    const exists = await env.DB.prepare("SELECT slug FROM service_categories WHERE slug=?").bind(slug).first();
    if (exists) throw new Error("Kategori dengan slug '" + slug + "' sudah ada.");
    const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM service_categories").first();
    if (Number(count?.total || 0) >= 10) throw new Error("Maksimal 10 kategori layanan agar seluruh tombol dapat ditampilkan pada Main Menu Discord.");
  }

  const stmts = [
    env.DB.prepare(
      `INSERT INTO service_categories(slug,name,description,icon,button_style,sort_order,enabled,is_legacy,legacy_ticket_type,pricing_mode,ticket_rules_json,messages_json,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
       ON CONFLICT(slug) DO UPDATE SET
         name=excluded.name,
         description=excluded.description,
         icon=excluded.icon,
         button_style=excluded.button_style,
         sort_order=excluded.sort_order,
         enabled=excluded.enabled,
         pricing_mode=excluded.pricing_mode,
         ticket_rules_json=excluded.ticket_rules_json,
         messages_json=excluded.messages_json,
         updated_at=CURRENT_TIMESTAMP`
    ).bind(
      slug, name, description, icon, buttonStyle, sortOrder, enabled,
      input.is_legacy ? 1 : 0, legacyType, pricingMode,
      JSON.stringify(ticketRules), JSON.stringify(messages)
    )
  ];

  if (input.pricing && typeof input.pricing === "object") {
    const p = input.pricing;
    const pMode = PRICING_MODES.includes(p.pricing_mode) ? p.pricing_mode : pricingMode;
    const defaultUnitPrice = Math.max(0, Math.min(100000000000, Math.round(Number(p.default_unit_price_idr || 0))));
    const minQty = Math.max(1, Math.round(Number(p.min_quantity || 1)));
    const maxQty = Math.max(minQty, Math.round(Number(p.max_quantity || 1000000)));
    const minPrice = Math.max(0, Math.round(Number(p.min_price_idr || 0)));
    const maxPrice = Math.max(minPrice, Math.round(Number(p.max_price_idr || 100000000000)));
    stmts.push(
      env.DB.prepare(
        `INSERT INTO service_pricing_rules(category_slug,pricing_mode,default_unit_price_idr,min_quantity,max_quantity,min_price_idr,max_price_idr,allow_discount_code,require_buyer_approval,allow_counteroffer,rules_json,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)
         ON CONFLICT(category_slug) DO UPDATE SET
           pricing_mode=excluded.pricing_mode,
           default_unit_price_idr=excluded.default_unit_price_idr,
           min_quantity=excluded.min_quantity,
           max_quantity=excluded.max_quantity,
           min_price_idr=excluded.min_price_idr,
           max_price_idr=excluded.max_price_idr,
           allow_discount_code=excluded.allow_discount_code,
           require_buyer_approval=excluded.require_buyer_approval,
           allow_counteroffer=excluded.allow_counteroffer,
           rules_json=excluded.rules_json,
           updated_at=CURRENT_TIMESTAMP`
      ).bind(
        slug, pMode, defaultUnitPrice, minQty, maxQty, minPrice, maxPrice,
        p.allow_discount_code ? 1 : 0,
        p.require_buyer_approval === false || p.require_buyer_approval === 0 ? 0 : 1,
        p.allow_counteroffer ? 1 : 0,
        JSON.stringify(p.rules && typeof p.rules === "object" ? p.rules : {})
      )
    );
  } else if (isNew) {
    stmts.push(
      env.DB.prepare(
        "INSERT OR IGNORE INTO service_pricing_rules(category_slug,pricing_mode) VALUES(?,?)"
      ).bind(slug, pricingMode)
    );
  }

  await env.DB.batch(stmts);
  return getCategoryBySlug(env, slug);
}

export async function saveCategoryFields(env, slug, fields) {
  const key = normalizeSlug(slug);
  if (!SLUG_RE.test(key)) throw new Error("Slug kategori tidak valid.");
  if (!Array.isArray(fields) || fields.length > 20) throw new Error("Daftar field maksimal 20 item.");
  const exists = await env.DB.prepare("SELECT slug FROM service_categories WHERE slug=?").bind(key).first();
  if (!exists) throw new Error("Kategori tidak ditemukan.");

  const seen = new Set();
  const normalized = fields.map((f, idx) => {
    const fieldKey = normalizeSlug(f.field_key || f.label);
    if (!SLUG_RE.test(fieldKey)) throw new Error("Field ID tidak valid: " + (f.field_key || "(kosong)"));
    if (seen.has(fieldKey)) throw new Error("Field ID duplikat: " + fieldKey);
    seen.add(fieldKey);
    const label = String(f.label || "").trim();
    if (!label || label.length > 80) throw new Error("Label field wajib diisi (maks. 80 karakter).");
    if (f.field_type === "file") throw new Error("Field upload file belum didukung Discord Modal. Gunakan field link HTTPS sampai komponen upload tersedia.");
    const fieldType = FIELD_TYPES.includes(f.field_type) ? f.field_type : "short_text";
    const placeholder = String(f.placeholder || "").trim().slice(0, 100);
    const required = f.required === false || f.required === 0 || f.required === "0" ? 0 : 1;
    const minVal = f.min_val === "" || f.min_val === null || f.min_val === undefined ? null : Number(f.min_val);
    const maxVal = f.max_val === "" || f.max_val === null || f.max_val === undefined ? null : Number(f.max_val);
    if (minVal !== null && !Number.isFinite(minVal)) throw new Error("Nilai min tidak valid pada " + fieldKey);
    if (maxVal !== null && !Number.isFinite(maxVal)) throw new Error("Nilai max tidak valid pada " + fieldKey);
    if (minVal !== null && maxVal !== null && minVal > maxVal) throw new Error("Min tidak boleh lebih besar dari Max pada " + fieldKey);
    const pattern = String(f.validation_pattern || "").trim().slice(0, 200);
    if (pattern) {
      try { new RegExp(pattern); } catch { throw new Error("Regex validasi tidak valid pada " + fieldKey); }
    }
    const options = Array.isArray(f.options)
      ? f.options.map(o => String(o).trim()).filter(Boolean).slice(0, 25)
      : [];
    const enabled = f.enabled === false || f.enabled === 0 || f.enabled === "0" ? 0 : 1;
    return {
      field_key: fieldKey,
      label,
      field_type: fieldType,
      placeholder,
      required,
      min_val: minVal,
      max_val: maxVal,
      validation_pattern: pattern,
      options_json: JSON.stringify(options),
      sort_order: Number.isFinite(Number(f.sort_order)) ? Number(f.sort_order) : idx + 1,
      enabled
    };
  });

  const stmts = [env.DB.prepare("DELETE FROM service_fields WHERE category_slug=?").bind(key)];
  for (const f of normalized) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO service_fields(category_slug,field_key,label,field_type,placeholder,required,min_val,max_val,validation_pattern,options_json,sort_order,enabled)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`
      ).bind(
        key, f.field_key, f.label, f.field_type, f.placeholder,
        f.required, f.min_val, f.max_val, f.validation_pattern,
        f.options_json, f.sort_order, f.enabled
      )
    );
  }
  await env.DB.batch(stmts);
  return getCategoryBySlug(env, key);
}

export async function reorderCategories(env, slugs) {
  if (!Array.isArray(slugs) || !slugs.length || slugs.length > 50) throw new Error("Urutan kategori tidak valid.");
  const stmts = slugs.map((slug, idx) =>
    env.DB.prepare("UPDATE service_categories SET sort_order=?, updated_at=CURRENT_TIMESTAMP WHERE slug=?")
      .bind(idx + 1, normalizeSlug(slug))
  );
  await env.DB.batch(stmts);
  return listCategories(env);
}

// ============================================================================
// Dynamic Form Builder: Discord Modal Builder & Backend Validator
// ============================================================================

export function buildModalRowsForStep(fields, step = 1) {
  const active = (fields || []).filter(f => Number(f.enabled) !== 0);
  const start = (step - 1) * 5;
  const chunk = active.slice(start, start + 5);
  const hasMore = active.length > start + 5;
  const rows = chunk.map(f => {
    const isLong = f.field_type === "long_text";
    const isSelect = f.field_type === "select";
    const options = Array.isArray(f.options) ? f.options : [];
    const hint = isSelect && options.length
      ? ("Ketik salah satu: " + options.join(" / ")).slice(0, 100)
      : String(f.placeholder || "").slice(0, 100);
    const minLen = f.required ? (f.field_type === "number" ? 1 : Math.max(1, Math.min(4000, Math.round(Number(f.min_val || 1))))) : 0;
    const maxLen = f.field_type === "number"
      ? 15
      : Math.max(minLen || 1, Math.min(4000, Math.round(Number(f.max_val || (isLong ? 1000 : 100)))));
    return {
      type: 1,
      components: [{
        type: 4,
        custom_id: f.field_key,
        label: String(f.label || f.field_key).slice(0, 45),
        style: isLong ? 2 : 1,
        min_length: Math.min(minLen, 4000),
        max_length: Math.min(maxLen, 4000),
        required: Number(f.required) !== 0,
        placeholder: hint
      }]
    };
  });
  return { rows, hasMore, totalActive: active.length, fieldsInStep: chunk };
}

export function validateFieldAnswers(fields, rawAnswers, pricing = {}) {
  const errors = [];
  const cleaned = {};
  for (const f of fields || []) {
    if (Number(f.enabled) === 0) continue;
    if (f.field_type === "file") {
      errors.push(`${f.label || f.field_key} menggunakan upload file yang belum didukung. Hubungi Admin untuk mengubah field ini menjadi link.`);
      continue;
    }
    const raw = String(rawAnswers?.[f.field_key] ?? "").trim();
    const label = f.label || f.field_key;
    if (!raw) {
      if (Number(f.required) !== 0) {
        errors.push(`${label} wajib diisi.`);
      } else {
        cleaned[f.field_key] = "";
      }
      continue;
    }

    if (f.field_type === "number") {
      const normalized = raw.replace(/[.,\s](?=\d{3}\b)/g, "").replace(/[^\d.-]/g, "");
      const num = Number(normalized);
      if (!Number.isFinite(num) || !Number.isSafeInteger(num)) {
        errors.push(`${label} harus berupa angka bulat yang valid.`);
        continue;
      }
      let min = f.min_val !== null && f.min_val !== undefined ? Number(f.min_val) : null;
      let max = f.max_val !== null && f.max_val !== undefined ? Number(f.max_val) : null;
      if (f.field_key === "robux_amount" || f.field_key === "quantity") {
        if (pricing.min_quantity) min = Math.max(min ?? 0, Number(pricing.min_quantity));
        if (pricing.max_quantity) max = max !== null
          ? Math.min(max, Number(pricing.max_quantity))
          : Number(pricing.max_quantity);
      }
      if (min !== null && max !== null && min > max) {
        errors.push(`${label} memiliki rentang jumlah yang tidak valid pada konfigurasi layanan.`);
        continue;
      }
      if (min !== null && num < min) {
        errors.push(`${label} minimal ${min.toLocaleString("id-ID")}.`);
        continue;
      }
      if (max !== null && num > max) {
        errors.push(`${label} maksimal ${max.toLocaleString("id-ID")}.`);
        continue;
      }
      cleaned[f.field_key] = String(num);
      continue;
    }

    if (f.field_type === "link") {
      if (!/^https?:\/\/[^\s]+$/i.test(raw) || raw.length > 500) {
        errors.push(`${label} harus berupa URL http/https yang valid.`);
        continue;
      }
      cleaned[f.field_key] = raw;
      continue;
    }

    if (f.field_type === "select" && Array.isArray(f.options) && f.options.length > 0) {
      const match = f.options.find(opt => String(opt).toLowerCase() === raw.toLowerCase());
      if (!match) {
        errors.push(`${label} harus salah satu dari: ${f.options.join(", ")}.`);
        continue;
      }
      cleaned[f.field_key] = match;
      continue;
    }

    // short_text / long_text
    if (f.min_val !== null && f.min_val !== undefined && raw.length < Number(f.min_val)) {
      errors.push(`${label} minimal ${f.min_val} karakter.`);
      continue;
    }
    if (f.max_val !== null && f.max_val !== undefined && raw.length > Number(f.max_val)) {
      errors.push(`${label} maksimal ${f.max_val} karakter.`);
      continue;
    }
    if (f.validation_pattern) {
      try {
        const re = new RegExp(f.validation_pattern);
        if (!re.test(raw)) {
          errors.push(`Format ${label} tidak valid.`);
          continue;
        }
      } catch {
        // Ignore broken regex stored manually
      }
    }
    cleaned[f.field_key] = raw;
  }
  return { ok: errors.length === 0, errors, cleaned };
}

// ============================================================================
// Centralized Pricing Engine
// ============================================================================

export function calculateServicePrice({
  pricingMode,
  unitPriceIdr = 0,
  quantity = 1,
  discountPercent = 0,
  allowDiscountCode = false
}) {
  const safeQty = ["admin_fixed", "manual_fee", "buyer_proposal"].includes(pricingMode)
    ? 1
    : Math.max(1, Number(quantity) || 1);
  const safeUnit = Math.max(0, Math.round(Number(unitPriceIdr) || 0));
  const subtotal = safeUnit * safeQty;
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
    return { ok: false, error: "Total harga tidak valid atau terlalu besar." };
  }
  const appliedPercent = allowDiscountCode
    ? Math.max(0, Math.min(90, Number(discountPercent) || 0))
    : 0;
  const discountIdr = Math.round((subtotal * appliedPercent) / 100);
  const totalIdr = Math.max(0, subtotal - discountIdr);
  return {
    ok: true,
    pricing_mode: pricingMode,
    quantity: safeQty,
    unit_price_idr: safeUnit,
    subtotal_idr: subtotal,
    discount_percent: appliedPercent,
    discount_idr: discountIdr,
    total_idr: totalIdr
  };
}

// ============================================================================
// Main Menu V2 Button Rows (max 5 buttons per row, 2 rows for 7 categories)
// ============================================================================

export function buildMainMenuButtonRows(categories) {
  const active = (categories || []).filter(c => Number(c.enabled) !== 0).slice(0, 10);
  const rows = [];
  for (let i = 0; i < active.length; i += 5) {
    const slice = active.slice(i, i + 5);
    rows.push({
      type: 1,
      components: slice.map(cat => ({
        type: 2,
        style: [1, 2, 3, 4].includes(Number(cat.button_style)) ? Number(cat.button_style) : 1,
        label: String(cat.name || cat.slug).slice(0, 80),
        custom_id: cat.slug === "robux_visend"
          ? "storefront_buy_robux"
          : cat.slug === "limited_item"
            ? "storefront_buy_limited"
            : "storefront_svc:" + cat.slug,
        ...(cat.icon ? { _icon_raw: String(cat.icon) } : {})
      }))
    });
  }
  return rows;
}

// ============================================================================
// Global Payment Methods (DB table + backward-compat mirror to settings JSON)
// ============================================================================

export async function listPaymentMethods(env, { enabledOnly = false } = {}) {
  try {
    const sql = enabledOnly
      ? "SELECT * FROM payment_methods WHERE enabled=1 ORDER BY sort_order ASC, name ASC"
      : "SELECT * FROM payment_methods ORDER BY sort_order ASC, name ASC";
    const result = await env.DB.prepare(sql).all();
    if (result.results?.length) {
      return result.results.map(m => ({
        id: m.id,
        name: m.name,
        label: m.label || m.name,
        icon: m.icon || "",
        instructions: m.instructions || "",
        image: m.image || "",
        enabled: Number(m.enabled) ? 1 : 0,
        sort_order: Number(m.sort_order || 0)
      }));
    }
  } catch (error) {
    console.warn("listPaymentMethods table fallback:", error?.message || error);
  }
  // Fallback to legacy settings.payment_methods_json
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key='payment_methods_json'").first();
  const parsed = safeJson(row?.value || "[]", []);
  const list = Array.isArray(parsed) ? parsed : [];
  return list
    .map((m, i) => ({
      id: String(m.id || "pm_" + i),
      name: String(m.name || "Metode"),
      label: String(m.label || m.name || "Metode"),
      icon: String(m.icon || ""),
      instructions: String(m.instructions || ""),
      image: String(m.image || ""),
      enabled: m.enabled === false || m.enabled === 0 ? 0 : 1,
      sort_order: Number.isFinite(Number(m.sort_order)) ? Number(m.sort_order) : i + 1
    }))
    .filter(m => !enabledOnly || m.enabled === 1)
    .sort((a, b) => a.sort_order - b.sort_order);
}

export async function savePaymentMethodsGlobal(env, methods) {
  if (!Array.isArray(methods) || methods.length > 20) {
    throw new Error("Metode pembayaran maksimal 20 item.");
  }
  const seen = new Set();
  const normalized = [];
  for (let i = 0; i < methods.length; i++) {
    const item = methods[i];
    const id = String(item?.id || "").trim();
    const name = String(item?.name || "").trim();
    const label = String(item?.label || name).trim();
    const icon = String(item?.icon || "").trim();
    const instructions = String(item?.instructions || "");
    const image = String(item?.image || "");
    const enabled = item?.enabled === false || item?.enabled === 0 || item?.enabled === "0" ? 0 : 1;
    const sortOrder = Number.isFinite(Number(item?.sort_order)) ? Math.round(Number(item.sort_order)) : i + 1;

    if (!/^[A-Za-z0-9_-]{1,48}$/.test(id) || seen.has(id) || !name || name.length > 60 || label.length > 80 || icon.length > 100 || instructions.length > 1500) {
      throw new Error("Data metode pembayaran tidak valid.");
    }
    if (image && (image.length > 700000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(image))) {
      throw new Error("Gambar harus PNG, JPG, atau WebP maksimal 500 KB.");
    }
    seen.add(id);
    normalized.push({ id, name, label, icon, instructions, image, enabled, sort_order: sortOrder });
  }

  // Write mirror to legacy settings key (always works even before migration 0008)
  await env.DB.prepare(
    "INSERT INTO settings(key,value,updated_at) VALUES('payment_methods_json',?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP"
  ).bind(JSON.stringify(normalized)).run();

  // Also sync to dedicated payment_methods table if present
  try {
    const stmts = [env.DB.prepare("DELETE FROM payment_methods")];
    for (const m of normalized) {
      stmts.push(
        env.DB.prepare(
          "INSERT INTO payment_methods(id,name,label,icon,instructions,image,enabled,sort_order,updated_at) VALUES(?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP)"
        ).bind(m.id, m.name, m.label, m.icon, m.instructions, m.image, m.enabled, m.sort_order)
      );
    }
    await env.DB.batch(stmts);
  } catch (error) {
    console.warn("payment_methods table sync skipped:", error?.message || error);
  }
  return normalized;
}

// ============================================================================
// Snapshots, Field Values, Price Offers & Activity Logs
// ============================================================================

export function buildConfigSnapshot(category) {
  return {
    slug: category.slug,
    name: category.name,
    description: category.description,
    pricing_mode: category.pricing_mode,
    pricing: category.pricing,
    fields: category.fields,
    ticket_rules: category.ticket_rules,
    messages: category.messages,
    captured_at: new Date().toISOString()
  };
}

export async function saveTicketSnapshotAndFields(env, ticketId, category, answers) {
  const snapshot = buildConfigSnapshot(category);
  const stmts = [
    env.DB.prepare(
      "INSERT INTO ticket_config_snapshots(ticket_id,category_slug,category_name,pricing_mode,snapshot_json) VALUES(?,?,?,?,?)"
    ).bind(ticketId, category.slug, category.name, category.pricing_mode, JSON.stringify(snapshot))
  ];
  for (const f of category.fields || []) {
    const value = answers?.[f.field_key];
    if (value === undefined || value === null || String(value) === "") continue;
    stmts.push(
      env.DB.prepare(
        "INSERT INTO ticket_field_values(ticket_id,field_key,label_snapshot,field_type,value_text) VALUES(?,?,?,?,?)"
      ).bind(ticketId, f.field_key, f.label || f.field_key, f.field_type || "short_text", String(value).slice(0, 2000))
    );
  }
  // A ticket without its configuration snapshot is not safe to process.
  // Let the caller roll back ticket creation instead of silently continuing.
  await env.DB.batch(stmts);
}

export async function getTicketSnapshot(env, ticketId) {
  try {
    const row = await env.DB.prepare("SELECT snapshot_json FROM ticket_config_snapshots WHERE ticket_id=?").bind(ticketId).first();
    if (row?.snapshot_json) return safeJson(row.snapshot_json, null);
  } catch {}
  return null;
}

export async function logPriceOffer(env, {
  ticketId, actorId, actorRole = "admin", action = "offer",
  unitPriceIdr = 0, quantity = 1, subtotalIdr = 0,
  discountPercent = 0, discountIdr = 0, totalIdr = 0,
  note = "", status = "pending"
}) {
  try {
    await env.DB.prepare(
      `INSERT INTO ticket_price_offers(ticket_id,actor_id,actor_role,action,unit_price_idr,quantity,subtotal_idr,discount_percent,discount_idr,total_idr,note,status)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      ticketId, String(actorId || ""), actorRole, action,
      Math.max(0, Math.round(Number(unitPriceIdr) || 0)),
      Math.max(0, Math.round(Number(quantity) || 0)),
      Math.max(0, Math.round(Number(subtotalIdr) || 0)),
      Number(discountPercent) || 0,
      Math.max(0, Math.round(Number(discountIdr) || 0)),
      Math.max(0, Math.round(Number(totalIdr) || 0)),
      String(note || "").slice(0, 500),
      status
    ).run();
  } catch (error) {
    console.warn("logPriceOffer skipped:", error?.message || error);
  }
}

export async function logTicketActivity(env, ticketId, actorId, actorRole, eventType, detail = {}) {
  try {
    await env.DB.prepare(
      "INSERT INTO ticket_activity_logs(ticket_id,actor_id,actor_role,event_type,detail_json) VALUES(?,?,?,?,?)"
    ).bind(ticketId, String(actorId || ""), actorRole, eventType, JSON.stringify(detail)).run();
  } catch (error) {
    console.warn("logTicketActivity skipped:", error?.message || error);
  }
}


export function buildTicketProofSummary(ticket, savedFields = []) {
  const detail = (savedFields || [])
    .map(field => "**" + String(field.label_snapshot || "Detail").slice(0, 80) + "**: " + String(field.value_text || "").slice(0, 180))
    .join("\n")
    .slice(0, 1024)
    || (ticket.ticket_type === "robux"
      ? Number(ticket.robux_amount).toLocaleString("id-ID") + " Robux"
      : String(ticket.item_name || "Limited Item") + " × " + Number(ticket.quantity || 1));
  return {
    serviceLabel: String(ticket.service_name_snapshot || (ticket.ticket_type === "robux" ? "Robux Visend" : "Limited Item")).slice(0, 100),
    detail: detail || "Tidak ada rincian tambahan."
  };
}

export async function getTicketDetailV2(env, ticketId) {
  const ticket = await env.DB.prepare("SELECT * FROM storefront_tickets WHERE id=?").bind(ticketId).first();
  if (!ticket) return null;
  let fields = [], offers = [], logs = [], snapshot = null;
  try {
    const [fRes, oRes, lRes, sRes] = await Promise.all([
      env.DB.prepare("SELECT * FROM ticket_field_values WHERE ticket_id=? ORDER BY id ASC").bind(ticketId).all(),
      env.DB.prepare("SELECT * FROM ticket_price_offers WHERE ticket_id=? ORDER BY id DESC").bind(ticketId).all(),
      env.DB.prepare("SELECT * FROM ticket_activity_logs WHERE ticket_id=? ORDER BY id DESC LIMIT 100").bind(ticketId).all(),
      env.DB.prepare("SELECT snapshot_json FROM ticket_config_snapshots WHERE ticket_id=?").bind(ticketId).first()
    ]);
    fields = fRes.results || [];
    offers = oRes.results || [];
    logs = lRes.results || [];
    snapshot = sRes?.snapshot_json ? safeJson(sRes.snapshot_json, null) : null;
  } catch {}
  return { ticket, fields, offers, logs, snapshot };
}
