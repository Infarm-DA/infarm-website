-- supabase/migrations/20261111120000_orders_stock_restore_pending.sql
-- Menambahkan `orders.stock_restore_pending`: stok yang GAGAL dikembalikan saat pesanan dibatalkan
-- atau kedaluwarsa (audit kualitas kode 6 Nov 2026, temuan U4).
--
-- ── Kenapa perlu ──
-- Pembatalan menulis status Dibatalkan LEBIH DULU, baru mengembalikan stok. Urutan itu benar
-- (kebalikannya bisa oversell), tapi kalau penulisan stok gagal di tengah jalan, pembatalannya tak
-- bisa diulang — statusnya sudah Dibatalkan. Sebelum kolom ini ada, kegagalan itu hanya tercatat di
-- log Vercel: stok hilang permanen tanpa satu pun tanda di OMS.
--
-- Isinya JSON: { "warehouseId": "…", "items": [{ "productId", "variantId"?, "quantity" }],
--                "attempts": n, "at": "<iso>", "claimedAt"?: "<iso>" }
-- `items` = komponen stok yang BELUM kembali (bukan baris pesanan: isi paket sudah diurai).
-- NULL = tak ada yang tertunda. Kolom ini dikosongkan sendiri begitu percobaan ulang berhasil,
-- sehingga alarm "Stok gagal kembali" di OMS lenyap tanpa perlu ditutup manual.
--
-- ── Kalau migration ini belum dijalankan ──
-- Kode tetap jalan: penyimpanan tanda dilewati (dicatat di log seperti dulu), dan daftar masalah
-- OMS memakai penyaring lama. Yang hilang hanya alarm & percobaan ulang otomatisnya.

alter table public.orders
  add column if not exists stock_restore_pending jsonb;

comment on column public.orders.stock_restore_pending is
  'Stok yang gagal dikembalikan saat pesanan batal/kedaluwarsa (audit U4). NULL = tidak ada. '
  'Dicoba ulang oleh cron expire-orders dan tombol "Coba kembalikan stok" di OMS Pesanan; '
  'dikosongkan sendiri begitu berhasil.';

-- Daftar masalah OMS menyaring kandidat dengan `stock_restore_pending is not null`.
create index if not exists orders_stock_restore_pending_idx
  on public.orders ((stock_restore_pending is not null))
  where stock_restore_pending is not null;

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261111120000_orders_stock_restore_pending', 'orders.stock_restore_pending untuk stok gagal kembali (audit U4)')
--     on conflict (version) do nothing;
