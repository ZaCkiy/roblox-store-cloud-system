ALTER TABLE transactions ADD COLUMN order_id TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_order_id
ON transactions(order_id) WHERE order_id <> '';

CREATE TABLE IF NOT EXISTS purchase_sessions (
  ticket_channel_id TEXT PRIMARY KEY,
  buyer_id TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  roblox_username TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
