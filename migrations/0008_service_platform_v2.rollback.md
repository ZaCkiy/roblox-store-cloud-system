# Rollback Strategy — `0008_service_platform_v2.sql`

Migrasi `0008_service_platform_v2.sql` bersifat **additive** (tidak menghapus tabel, kolom, atau constraint lama).

Jika perlu membatalkan migrasi secara darurat (sebelum ada transaksi V2 aktif di production):

1. Hapus tabel baru sesuai urutan foreign key:
   ```sql
   DROP TABLE IF EXISTS ticket_form_drafts;
   DROP TABLE IF EXISTS ticket_config_snapshots;
   DROP TABLE IF EXISTS ticket_activity_logs;
   DROP TABLE IF EXISTS ticket_price_offers;
   DROP TABLE IF EXISTS ticket_field_values;
   DROP TABLE IF EXISTS payment_methods;
   DROP TABLE IF EXISTS service_pricing_rules;
   DROP TABLE IF EXISTS service_fields;
   DROP TABLE IF EXISTS service_categories;
   ```
2. Kolom additive pada `storefront_tickets` (`service_slug`, `service_name_snapshot`, `pricing_mode`, `proposed_price_idr`, `counteroffer_price_idr`, `fee_idr`) dapat dibiarkan (tidak mengganggu kode V1) atau di-drop di SQLite >= 3.35.
3. Hapus setting V2 opsional:
   ```sql
   DELETE FROM settings WHERE key IN (
     'ticket_close_require_confirm',
     'ticket_rating_via_dm',
     'ticket_admin_only_claimer_and_owner'
   );
   ```
4. Pastikan `settings.payment_methods_json` tidak pernah dihapus selama migrasi agar Payment Panel V1/V2 tetap bekerja.
