PRAGMA foreign_keys = ON;

-- ============================================================================
-- DC STORE V2: Service Registry, Dynamic Form Builder, Pricing Engine,
-- Global Payment Settings, and Immutable Ticket Snapshots.
-- Fully additive & backward-compatible with migrations 0001..0007.
-- ============================================================================

CREATE TABLE IF NOT EXISTS service_categories (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  button_style INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_legacy INTEGER NOT NULL DEFAULT 0,
  legacy_ticket_type TEXT NOT NULL DEFAULT 'limited_item'
    CHECK(legacy_ticket_type IN ('robux','limited_item')),
  pricing_mode TEXT NOT NULL DEFAULT 'admin_fixed'
    CHECK(pricing_mode IN ('auto_per_unit','admin_per_unit','buyer_proposal','admin_fixed','manual_fee')),
  ticket_rules_json TEXT NOT NULL DEFAULT '{}',
  messages_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_service_categories_order
  ON service_categories(enabled DESC, sort_order ASC, name ASC);

CREATE TABLE IF NOT EXISTS service_fields (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_slug TEXT NOT NULL,
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL DEFAULT 'short_text'
    CHECK(field_type IN ('short_text','long_text','number','link','select','file')),
  placeholder TEXT NOT NULL DEFAULT '',
  required INTEGER NOT NULL DEFAULT 1,
  min_val REAL,
  max_val REAL,
  validation_pattern TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  UNIQUE(category_slug, field_key),
  FOREIGN KEY(category_slug) REFERENCES service_categories(slug) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_service_fields_cat_order
  ON service_fields(category_slug, enabled DESC, sort_order ASC, id ASC);

CREATE TABLE IF NOT EXISTS service_pricing_rules (
  category_slug TEXT PRIMARY KEY,
  pricing_mode TEXT NOT NULL DEFAULT 'admin_fixed'
    CHECK(pricing_mode IN ('auto_per_unit','admin_per_unit','buyer_proposal','admin_fixed','manual_fee')),
  default_unit_price_idr INTEGER NOT NULL DEFAULT 0 CHECK(default_unit_price_idr >= 0),
  min_quantity INTEGER NOT NULL DEFAULT 1 CHECK(min_quantity >= 1),
  max_quantity INTEGER NOT NULL DEFAULT 1000000 CHECK(max_quantity >= 1),
  min_price_idr INTEGER NOT NULL DEFAULT 0 CHECK(min_price_idr >= 0),
  max_price_idr INTEGER NOT NULL DEFAULT 100000000000 CHECK(max_price_idr >= 0),
  allow_discount_code INTEGER NOT NULL DEFAULT 0,
  require_buyer_approval INTEGER NOT NULL DEFAULT 1,
  allow_counteroffer INTEGER NOT NULL DEFAULT 0,
  rules_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(category_slug) REFERENCES service_categories(slug) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_payment_methods_order
  ON payment_methods(enabled DESC, sort_order ASC, name ASC);

CREATE TABLE IF NOT EXISTS ticket_field_values (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL,
  field_key TEXT NOT NULL,
  label_snapshot TEXT NOT NULL DEFAULT '',
  field_type TEXT NOT NULL DEFAULT 'short_text',
  value_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(ticket_id) REFERENCES storefront_tickets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ticket_field_values_ticket
  ON ticket_field_values(ticket_id, id ASC);

CREATE TABLE IF NOT EXISTS ticket_price_offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL DEFAULT 'admin'
    CHECK(actor_role IN ('buyer','admin','owner','system')),
  action TEXT NOT NULL DEFAULT 'offer'
    CHECK(action IN ('proposal','offer','counteroffer','accept','reject','auto_quote')),
  unit_price_idr INTEGER NOT NULL DEFAULT 0 CHECK(unit_price_idr >= 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity >= 0),
  subtotal_idr INTEGER NOT NULL DEFAULT 0 CHECK(subtotal_idr >= 0),
  discount_percent REAL NOT NULL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 90),
  discount_idr INTEGER NOT NULL DEFAULT 0 CHECK(discount_idr >= 0),
  total_idr INTEGER NOT NULL DEFAULT 0 CHECK(total_idr >= 0),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','accepted','rejected','superseded')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(ticket_id) REFERENCES storefront_tickets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ticket_price_offers_ticket
  ON ticket_price_offers(ticket_id, id DESC);

CREATE TABLE IF NOT EXISTS ticket_activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL,
  actor_id TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT 'system',
  event_type TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(ticket_id) REFERENCES storefront_tickets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ticket_activity_logs_ticket
  ON ticket_activity_logs(ticket_id, id DESC);

CREATE TABLE IF NOT EXISTS ticket_config_snapshots (
  ticket_id TEXT PRIMARY KEY,
  category_slug TEXT NOT NULL,
  category_name TEXT NOT NULL DEFAULT '',
  pricing_mode TEXT NOT NULL DEFAULT 'admin_fixed',
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(ticket_id) REFERENCES storefront_tickets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ticket_form_drafts (
  id TEXT PRIMARY KEY,
  buyer_id TEXT NOT NULL,
  category_slug TEXT NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '{}',
  step INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Additive columns on storefront_tickets (preserves existing CHECK constraint & FKs)
ALTER TABLE storefront_tickets ADD COLUMN service_slug TEXT NOT NULL DEFAULT '';
ALTER TABLE storefront_tickets ADD COLUMN service_name_snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE storefront_tickets ADD COLUMN pricing_mode TEXT NOT NULL DEFAULT 'admin_per_unit';
ALTER TABLE storefront_tickets ADD COLUMN proposed_price_idr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE storefront_tickets ADD COLUMN counteroffer_price_idr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE storefront_tickets ADD COLUMN fee_idr INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_storefront_tickets_service_slug
  ON storefront_tickets(service_slug, status, created_at DESC);

-- Backfill legacy tickets
UPDATE storefront_tickets
SET service_slug = 'robux_visend',
    service_name_snapshot = 'Robux Visend',
    pricing_mode = 'auto_per_unit'
WHERE ticket_type = 'robux' AND service_slug = '';

UPDATE storefront_tickets
SET service_slug = 'limited_item',
    service_name_snapshot = 'Limited Item',
    pricing_mode = 'admin_per_unit'
WHERE ticket_type = 'limited_item' AND service_slug = '';

-- ============================================================================
-- Seed 7 Official DC STORE Categories
-- ============================================================================

INSERT OR IGNORE INTO service_categories
  (slug, name, description, icon, button_style, sort_order, enabled, is_legacy, legacy_ticket_type, pricing_mode, ticket_rules_json, messages_json)
VALUES
  ('robux_visend', 'Robux Visend', 'Pembelian Robux via Visend dengan harga otomatis per Robux dan dukungan kode diskon.', '', 1, 1, 1, 1, 'robux', 'auto_per_unit',
    '{"require_claim":true,"auto_quote_on_claim":true,"allow_admin_override":true,"admin_only_owner_thread":true}',
    '{"welcome":"{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat.","claim_notice":"{buyer}, tiket kamu telah di-claim oleh {admin}.\\nID Pesanan: #{order_id}\\nLayanan: {service}\\nUsername Roblox: {roblox_username}","price_notice":"Rincian harga otomatis telah dikirim. Periksa lalu tekan Konfirmasi Harga."}'),
  ('robux_vilog', 'Robux Vilog', 'Pembelian Robux via Vilog. Harga per Robux ditentukan Admin setelah Claim.', '', 1, 2, 1, 0, 'robux', 'admin_per_unit',
    '{"require_claim":true,"auto_quote_on_claim":false,"allow_admin_override":true,"admin_only_owner_thread":true}',
    '{"welcome":"{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Admin akan menentukan harga per Robux setelah Claim.","claim_notice":"{buyer}, tiket kamu telah di-claim oleh {admin}.\\nID Pesanan: #{order_id}\\nLayanan: {service}\\nUsername Roblox: {roblox_username}"}'),
  ('robux_komu', 'Robux Komu', 'Pembelian Robux via Komunitas. Harga per Robux ditentukan Admin secara terpisah.', '', 1, 3, 1, 0, 'robux', 'admin_per_unit',
    '{"require_claim":true,"auto_quote_on_claim":false,"allow_admin_override":true,"admin_only_owner_thread":true}',
    '{"welcome":"{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Admin akan menentukan harga per Robux setelah Claim.","claim_notice":"{buyer}, tiket kamu telah di-claim oleh {admin}.\\nID Pesanan: #{order_id}\\nLayanan: {service}\\nUsername Roblox: {roblox_username}"}'),
  ('limited_item', 'Limited Item', 'Jual/beli Limited Item Roblox. Harga satuan ditentukan Admin dengan dukungan kode diskon.', '', 2, 4, 1, 1, 'limited_item', 'admin_per_unit',
    '{"require_claim":true,"auto_quote_on_claim":false,"allow_admin_override":true,"admin_only_owner_thread":true}',
    '{"welcome":"{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Harga satuan akan ditentukan Admin.","claim_notice":"{buyer}, tiket kamu telah di-claim oleh {admin}.\\nID Pesanan: #{order_id}\\nLayanan: {service}\\nUsername Roblox: {roblox_username}"}'),
  ('open_gig_gamepass', 'Open Gig Gamepass', 'Ajukan harga untuk Open Gig Gamepass. Admin dapat menerima atau memberi counteroffer.', '', 2, 5, 1, 0, 'limited_item', 'buyer_proposal',
    '{"require_claim":true,"auto_quote_on_claim":false,"allow_counteroffer":true,"admin_only_owner_thread":true}',
    '{"welcome":"{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Pengajuan harga kamu akan ditinjau Admin.","claim_notice":"{buyer}, tiket kamu telah di-claim oleh {admin}.\\nID Pesanan: #{order_id}\\nLayanan: {service}\\nUsername Roblox: {roblox_username}"}'),
  ('jasa_ugc', 'Jasa UGC', 'Pembuatan / jasa UGC Roblox. Admin menentukan harga setelah memeriksa referensi dan deskripsi.', '', 2, 6, 1, 0, 'limited_item', 'admin_fixed',
    '{"require_claim":true,"auto_quote_on_claim":false,"admin_only_owner_thread":true}',
    '{"welcome":"{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Admin akan meninjau deskripsi pekerjaan dan menentukan harga.","claim_notice":"{buyer}, tiket kamu telah di-claim oleh {admin}.\\nID Pesanan: #{order_id}\\nLayanan: {service}\\nUsername Roblox: {roblox_username}"}'),
  ('fee_rekber_mm', 'Fee Rekber MM', 'Layanan Rekber / Middleman dengan fee manual yang ditentukan Admin.', '', 2, 7, 1, 0, 'limited_item', 'manual_fee',
    '{"require_claim":true,"auto_quote_on_claim":false,"admin_only_owner_thread":true}',
    '{"welcome":"{buyer}, tiket **{service}** (#{order_id}) berhasil dibuat. Admin akan menentukan fee rekber secara manual.","claim_notice":"{buyer}, tiket kamu telah di-claim oleh {admin}.\\nID Pesanan: #{order_id}\\nLayanan: {service}"}');

-- Seed Pricing Rules (separate row for Vilog & Komu!)
INSERT OR IGNORE INTO service_pricing_rules
  (category_slug, pricing_mode, default_unit_price_idr, min_quantity, max_quantity, min_price_idr, max_price_idr, allow_discount_code, require_buyer_approval, allow_counteroffer)
VALUES
  ('robux_visend', 'auto_per_unit', 13, 1, 100000000, 1, 100000000000, 1, 1, 0),
  ('robux_vilog', 'admin_per_unit', 0, 1, 100000000, 1, 100000000000, 0, 1, 0),
  ('robux_komu', 'admin_per_unit', 0, 1, 100000000, 1, 100000000000, 0, 1, 0),
  ('limited_item', 'admin_per_unit', 0, 1, 1000, 1, 100000000000, 1, 1, 0),
  ('open_gig_gamepass', 'buyer_proposal', 0, 1, 1, 1, 100000000000, 0, 1, 1),
  ('jasa_ugc', 'admin_fixed', 0, 1, 1, 1, 100000000000, 0, 1, 0),
  ('fee_rekber_mm', 'manual_fee', 0, 1, 1, 0, 100000000000, 0, 1, 0);

-- Seed Default Form Fields (each category <= 5 fields to fit 1 Discord Modal)
INSERT OR IGNORE INTO service_fields
  (category_slug, field_key, label, field_type, placeholder, required, min_val, max_val, validation_pattern, options_json, sort_order, enabled)
VALUES
  -- 1. Robux Visend (3 fields)
  ('robux_visend', 'roblox_username', 'Username Roblox', 'short_text', 'Contoh: PlayerName_123', 1, 3, 20, '^[A-Za-z0-9_]{3,20}$', '[]', 1, 1),
  ('robux_visend', 'robux_amount', 'Jumlah Robux', 'number', 'Contoh: 1000', 1, 1, 100000000, '', '[]', 2, 1),
  ('robux_visend', 'discount_code', 'Kode diskon (opsional)', 'short_text', 'Kosongkan jika tidak ada', 0, 0, 32, '^[A-Za-z0-9_-]{3,32}$', '[]', 3, 1),

  -- 2. Robux Vilog (3 fields)
  ('robux_vilog', 'roblox_username', 'Username Roblox', 'short_text', 'Contoh: PlayerName_123', 1, 3, 20, '^[A-Za-z0-9_]{3,20}$', '[]', 1, 1),
  ('robux_vilog', 'robux_amount', 'Jumlah Robux', 'number', 'Contoh: 1000', 1, 1, 100000000, '', '[]', 2, 1),
  ('robux_vilog', 'notes', 'Catatan tambahan (opsional)', 'long_text', 'Info tambahan untuk Admin...', 0, 0, 500, '', '[]', 3, 1),

  -- 3. Robux Komu (3 fields)
  ('robux_komu', 'roblox_username', 'Username Roblox', 'short_text', 'Contoh: PlayerName_123', 1, 3, 20, '^[A-Za-z0-9_]{3,20}$', '[]', 1, 1),
  ('robux_komu', 'robux_amount', 'Jumlah Robux', 'number', 'Contoh: 1000', 1, 1, 100000000, '', '[]', 2, 1),
  ('robux_komu', 'notes', 'Catatan tambahan (opsional)', 'long_text', 'Info tambahan untuk Admin...', 0, 0, 500, '', '[]', 3, 1),

  -- 4. Limited Item (4 fields)
  ('limited_item', 'roblox_username', 'Username Roblox', 'short_text', 'Contoh: PlayerName_123', 1, 3, 20, '^[A-Za-z0-9_]{3,20}$', '[]', 1, 1),
  ('limited_item', 'item_name', 'Nama Limited Item', 'short_text', 'Contoh: Dominus Frigidus', 1, 2, 100, '', '[]', 2, 1),
  ('limited_item', 'quantity', 'Jumlah item', 'number', '1', 1, 1, 1000, '', '[]', 3, 1),
  ('limited_item', 'discount_code', 'Kode diskon (opsional)', 'short_text', 'Kosongkan jika tidak ada', 0, 0, 32, '^[A-Za-z0-9_-]{3,32}$', '[]', 4, 1),

  -- 5. Open Gig Gamepass (4 fields)
  ('open_gig_gamepass', 'roblox_username', 'Username Roblox', 'short_text', 'Contoh: PlayerName_123', 1, 3, 20, '^[A-Za-z0-9_]{3,20}$', '[]', 1, 1),
  ('open_gig_gamepass', 'gamepass_link', 'Link Gamepass', 'link', 'https://www.roblox.com/game-pass/...', 1, 10, 300, '', '[]', 2, 1),
  ('open_gig_gamepass', 'proposed_price_idr', 'Harga yang diajukan (Rp)', 'number', 'Contoh: 50000', 1, 1, 100000000000, '', '[]', 3, 1),
  ('open_gig_gamepass', 'notes', 'Catatan tambahan (opsional)', 'long_text', 'Detail tambahan...', 0, 0, 500, '', '[]', 4, 1),

  -- 6. Jasa UGC (5 fields)
  ('jasa_ugc', 'roblox_username', 'Username Roblox', 'short_text', 'Contoh: PlayerName_123', 1, 3, 20, '^[A-Za-z0-9_]{3,20}$', '[]', 1, 1),
  ('jasa_ugc', 'ugc_service_type', 'Jenis jasa UGC', 'select', 'Contoh: Custom Aksesoris', 1, 2, 100, '', '["Custom Aksesoris","Upload UGC","Revisi/Texture","Lainnya"]', 2, 1),
  ('jasa_ugc', 'reference_link', 'Link referensi', 'link', 'https://...', 1, 8, 300, '', '[]', 3, 1),
  ('jasa_ugc', 'job_description', 'Deskripsi pekerjaan', 'long_text', 'Jelaskan konsep, warna, ukuran, deadline...', 1, 5, 1000, '', '[]', 4, 1),
  ('jasa_ugc', 'notes', 'Catatan tambahan (opsional)', 'short_text', 'Info tambahan...', 0, 0, 300, '', '[]', 5, 1),

  -- 7. Fee Rekber MM (5 fields)
  ('fee_rekber_mm', 'party_one_discord_id', 'Discord ID pihak pertama', 'short_text', 'Contoh: 123456789012345678', 1, 15, 22, '^[0-9]{15,22}$', '[]', 1, 1),
  ('fee_rekber_mm', 'party_two_discord_id', 'Discord ID pihak kedua', 'short_text', 'Contoh: 987654321098765432', 1, 15, 22, '^[0-9]{15,22}$', '[]', 2, 1),
  ('fee_rekber_mm', 'transaction_amount_idr', 'Nominal transaksi (Rp)', 'number', 'Contoh: 500000', 1, 1, 100000000000, '', '[]', 3, 1),
  ('fee_rekber_mm', 'transaction_description', 'Deskripsi transaksi', 'long_text', 'Barang/jasa yang ditransaksikan...', 1, 5, 1000, '', '[]', 4, 1),
  ('fee_rekber_mm', 'notes', 'Catatan tambahan (opsional)', 'short_text', 'Info tambahan...', 0, 0, 300, '', '[]', 5, 1);

-- Default Control Panel V2 settings
INSERT OR IGNORE INTO settings(key, value) VALUES
  ('ticket_close_require_confirm', '1'),
  ('ticket_rating_via_dm', '1'),
  ('ticket_admin_only_claimer_and_owner', '1');
