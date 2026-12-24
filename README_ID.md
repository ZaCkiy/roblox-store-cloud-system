# Roblox Store Cloud System v1.1

Cloud-first Discord sales bot + Admin Control Panel. Target biaya hosting Rp0 menggunakan Cloudflare Workers Free dan D1 Free.

## Isi paket
- `src/index.js`: Worker API, Discord HTTP Interactions, Admin API.
- `src/security.js`: verifikasi Ed25519 Discord dan sesi admin HMAC.
- `src/users.js`: akun website dan verifikasi password PBKDF2-SHA256.
- `src/store.js`: dashboard dan query transaksi.
- `src/discord.js`: Discord REST API dan pengelolaan dashboard message.
- `public/index.html`: website Admin Control Panel.
- `migrations/0001_init.sql`: skema database.
- `.github/workflows/deploy.yml`: deploy otomatis dari GitHub Actions.

## Fitur v1.1
- Login website menggunakan username + password.
- Akun owner/staff dikelola melalui `src/users.js`, password disimpan sebagai hash PBKDF2-SHA256 dengan salt unik.
- Tambah akun staff dengan helper `npm run user:hash -- <username> <password> <role>`.
- Pengaturan isi Embed dashboard Discord.
- Command Builder dengan aksi yang diizinkan.
- Sinkronisasi slash command ke Discord.
- Manajemen produk dan stok.
- Input transaksi manual dari website.
- `/trx add` untuk mencatat transaksi dari Discord.
- `/sales`, `/topbuyer`, `/stock`, `/dashboard`.
- Dashboard diperbarui setelah transaksi.

## Batasan
1. HTTP Interactions hanya menangani slash command dan komponen interaktif. Tidak menerima event member join/presence/pesan biasa. Gunakan Koya untuk fitur tersebut.
2. Perintah `/trx refund` belum aktif.
3. Command Builder hanya memilih aksi bawaan. Tidak menjalankan JavaScript arbitrer dari panel.
4. Penghitungan anggota belum otomatis.
5. Role staff Discord memakai allowlist `ADMIN_DISCORD_IDS`.
6. Belum ada pengujian langsung ke server Discord pengguna karena kredensial dan server ID belum diberikan.
7. Paket ini source siap deploy, bukan bot yang sudah online.

## Setup Cloudflare
1. Install Node.js LTS untuk setup awal.
2. Jalankan `npm install`, `npx wrangler login`, lalu `npx wrangler d1 create roblox-store-db`.
3. Salin `database_id` ke `wrangler.toml`, menggantikan placeholder.
4. Tambahkan GitHub Actions secrets `CLOUDFLARE_API_TOKEN` dan `CLOUDFLARE_ACCOUNT_ID`.
5. Push ke branch `main` untuk menjalankan migrasi dan deployment.

## Worker secrets
Tambahkan `DISCORD_PUBLIC_KEY`, `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `ADMIN_SESSION_SECRET` (acak minimal 32 karakter), dan `ADMIN_DISCORD_IDS`.

## Akun website
Akun disimpan di `src/users.js`. Password tidak disimpan dalam teks biasa. Buat hash akun tambahan melalui:

```bash
npm run user:hash -- namauser password-yang-kuat staff
```

Salin objek hasil perintah ke array `USERS` di `src/users.js`, lalu commit dan deploy. Password minimal 12 karakter. Akun awal: username `jackiy`. Password awal yang pernah ditentukan perlu diganti menjadi password kuat sebelum produksi. Karena repository Public, hash yang tersimpan tetap dapat diuji secara offline.

## Discord
1. Buat Discord Application dan bot.
2. Undang bot dengan scope `applications.commands` dan izin Send Messages, Embed Links, View Channels.
3. Set Interactions Endpoint URL ke `https://NAMA-WORKER.SUBDOMAIN.workers.dev/discord/interactions`.
4. Setelah endpoint diterima Discord, buka website Worker, login, atur Channel ID dashboard, lalu sinkronkan commands.

## Keamanan dan biaya
Jangan commit token, password asli, API token, atau session secret. Workers Free dan D1 Free memiliki kuota. Penggunaan di atas kuota dapat menghentikan request sampai kuota reset atau memerlukan upgrade. Pastikan billing/upgrade otomatis tidak diaktifkan.
Dokumentasi: https://developers.cloudflare.com/workers/platform/limits/ dan https://developers.cloudflare.com/d1/platform/pricing/
