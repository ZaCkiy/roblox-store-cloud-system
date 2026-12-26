PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS storefront_tickets (
  id TEXT PRIMARY KEY,
  buyer_id TEXT NOT NULL,
  buyer_name TEXT NOT NULL DEFAULT '',
  ticket_channel_id TEXT NOT NULL UNIQUE,
  ticket_type TEXT NOT NULL CHECK(ticket_type IN ('robux','limited_item')),
  roblox_username TEXT NOT NULL DEFAULT '',
  item_name TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0),
  robux_amount INTEGER NOT NULL DEFAULT 0 CHECK(robux_amount >= 0),
  unit_price_idr INTEGER NOT NULL DEFAULT 0 CHECK(unit_price_idr >= 0),
  subtotal_idr INTEGER NOT NULL DEFAULT 0 CHECK(subtotal_idr >= 0),
  discount_code TEXT NOT NULL DEFAULT '',
  code_discount_percent REAL NOT NULL DEFAULT 0 CHECK(code_discount_percent >= 0 AND code_discount_percent <= 90),
  code_discount_idr INTEGER NOT NULL DEFAULT 0 CHECK(code_discount_idr >= 0),
  total_idr INTEGER NOT NULL DEFAULT 0 CHECK(total_idr >= 0),
  status TEXT NOT NULL DEFAULT 'awaiting_claim'
    CHECK(status IN ('awaiting_claim','awaiting_price','awaiting_buyer_confirmation','pending_payment','proof_submitted','completed','cancelled')),
  claimed_by TEXT,
  claimed_at TEXT,
  proof_url TEXT NOT NULL DEFAULT '',
  owner_decision_by TEXT,
  owner_decision_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_storefront_tickets_buyer
  ON storefront_tickets(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_storefront_tickets_status
  ON storefront_tickets(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_storefront_tickets_claim
  ON storefront_tickets(ticket_channel_id, claimed_by);

CREATE TABLE IF NOT EXISTS storefront_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL UNIQUE,
  buyer_id TEXT NOT NULL,
  buyer_name TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  published_message_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(ticket_id) REFERENCES storefront_tickets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_storefront_reviews_created
  ON storefront_reviews(created_at DESC);
