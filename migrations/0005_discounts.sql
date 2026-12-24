PRAGMA foreign_keys = ON;

ALTER TABLE products ADD COLUMN discount_percent REAL NOT NULL DEFAULT 0 CHECK(discount_percent >= 0 AND discount_percent <= 99);
ALTER TABLE purchase_sessions ADD COLUMN discount_code TEXT NOT NULL DEFAULT '';
ALTER TABLE purchase_sessions ADD COLUMN discount_percent REAL NOT NULL DEFAULT 0;
ALTER TABLE purchase_orders ADD COLUMN product_discount_percent REAL NOT NULL DEFAULT 0;
ALTER TABLE purchase_orders ADD COLUMN discount_code TEXT NOT NULL DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN code_discount_percent REAL NOT NULL DEFAULT 0;
ALTER TABLE purchase_orders ADD COLUMN product_discount_idr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE purchase_orders ADD COLUMN code_discount_idr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN product_discount_percent REAL NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN discount_code TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN code_discount_percent REAL NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN product_discount_idr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transactions ADD COLUMN code_discount_idr INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS discount_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  discount_percent REAL NOT NULL CHECK(discount_percent > 0 AND discount_percent <= 90),
  starts_at TEXT,
  expires_at TEXT,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS discount_code_products (
  code_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  PRIMARY KEY(code_id, product_id),
  FOREIGN KEY(code_id) REFERENCES discount_codes(id) ON DELETE CASCADE,
  FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_discount_codes_active ON discount_codes(active, expires_at);
