PRAGMA foreign_keys = ON;

ALTER TABLE products ADD COLUMN icon_data TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN roblox_username TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN proof_url TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN ticket_channel_id TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN completed_by TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN completed_at TEXT;

CREATE TABLE IF NOT EXISTS store_admins (
  discord_id TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS command_permissions (
  command_name TEXT PRIMARY KEY,
  access_type TEXT NOT NULL DEFAULT 'everyone',
  user_ids TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS text_templates (
  template_key TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO settings(key,value) VALUES
 ('ticket_channel_id',''),
 ('buyer_list_channel_id',''),
 ('payment_instructions','Silakan lakukan pembayaran sesuai instruksi admin toko.'),
 ('ticket_category_id','');

INSERT OR IGNORE INTO command_permissions(command_name,access_type,user_ids) VALUES
 ('sales','admin','[]'),
 ('dashboard','admin','[]'),
 ('tiket','everyone','[]'),
 ('historis','everyone','[]'),
 ('log','admin','[]');

INSERT OR IGNORE INTO text_templates(template_key,content) VALUES
 ('ticket_welcome','Halo {user}, selamat datang di tiket pembelian {server}.'),
 ('payment_prompt','Hai {user}, silakan bayar sebesar {price} untuk {product}. Setelah itu upload screenshot pembayaran di thread ini, lalu tekan tombol Kirim Bukti.'),
 ('order_received','Pesanan {order_id} dari {user} sudah diterima.'),
 ('order_done','Pembelian berhasil diproses. Username Roblox: {roblox_username}. Produk: {product}. Terima kasih, {user}.');
