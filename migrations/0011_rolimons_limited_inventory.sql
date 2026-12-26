-- Rolimons-only limited inventory and Discord listing.
CREATE TABLE IF NOT EXISTS rolimons_item_catalog (
  item_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  acronym TEXT NOT NULL DEFAULT '',
  rap INTEGER NOT NULL DEFAULT 0,
  value INTEGER NOT NULL DEFAULT 0,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  refreshed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS limited_inventory_items (
  item_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  acronym TEXT NOT NULL DEFAULT '',
  rap INTEGER NOT NULL DEFAULT 0,
  value INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  price_idr INTEGER NOT NULL DEFAULT 0,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  collection_name TEXT NOT NULL DEFAULT 'LIVE',
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS limited_inventory_sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL DEFAULT 'rolimons',
  status TEXT NOT NULL,
  item_count INTEGER NOT NULL DEFAULT 0,
  changed_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO settings(key,value,updated_at) VALUES
 ('rolimons_user_id','3181935827',CURRENT_TIMESTAMP),
 ('limited_listing_channel_id','',CURRENT_TIMESTAMP),
 ('limited_listing_message_id','',CURRENT_TIMESTAMP),
 ('limited_listing_last_published_at','',CURRENT_TIMESTAMP),
 ('rolimons_inventory_last_updated_at','',CURRENT_TIMESTAMP),
 ('rolimons_catalog_last_updated_at','',CURRENT_TIMESTAMP),
 ('rolimons_inventory_last_request_at','0',CURRENT_TIMESTAMP);

-- Products previously archived in the old Active/Nonaktif UI become ordinary manual listings.
UPDATE products SET active=1 WHERE active=0;
