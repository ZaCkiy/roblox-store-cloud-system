PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'Robux',
  price_idr INTEGER NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  buyer_id TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  product_id INTEGER,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  amount_idr INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  staff_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(product_id) REFERENCES products(id)
);

CREATE TABLE IF NOT EXISTS command_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  action TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  staff_only INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS dashboard_fields (
  field_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO settings(key,value) VALUES
 ('store_name','Roblox Store'),
 ('dashboard_channel_id',''),
 ('dashboard_message_id',''),
 ('dashboard_title','Roblox Store Dashboard'),
 ('dashboard_color','5865F2'),
 ('operational_status','OPEN'),
 ('top_buyer_limit','5'),
 ('timezone','Asia/Jakarta');

INSERT OR IGNORE INTO dashboard_fields(field_key,label,enabled,sort_order) VALUES
 ('members','Total Anggota',1,1),
 ('transactions','Total Transaksi',1,2),
 ('revenue','Total Omzet',1,3),
 ('products_sold','Produk Terjual',1,4),
 ('top_buyer','Top Buyer',1,5),
 ('status','Status Toko',1,6);

INSERT OR IGNORE INTO command_configs(name,description,action,enabled,staff_only) VALUES
 ('sales','Melihat ringkasan penjualan','sales_summary',1,0),
 ('topbuyer','Melihat Top Buyer','top_buyers',1,0),
 ('stock','Melihat stok produk','stock_list',1,0),
 ('dashboard','Memperbarui dashboard toko','dashboard_refresh',1,1);
