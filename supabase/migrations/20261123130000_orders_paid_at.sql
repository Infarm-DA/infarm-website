-- supabase/migrations/20261123130000_orders_paid_at.sql
-- Menambahkan `orders.paid_at`: kapan uang pembeli benar-benar masuk. Persiapan laporan tim FAT
-- (briefing 26 Nov 2026).
--
-- ── Kenapa perlu ──
-- Selama ini toko hanya tahu sebuah pesanan SUDAH Lunas, bukan KAPAN. Satu-satunya tanggal adalah
-- created_at (pesanan dibuat), jadi pesanan yang dibuat 31 Okt dan dibayar 1 Nov masuk laporan
-- Oktober, dan rekonsiliasi dengan laporan Midtrans (berbasis waktu settlement) menghasilkan selisih
-- palsu di pergantian bulan. PostgreSQL tak menyimpan riwayat perubahan baris, jadi waktunya tak bisa
-- ditarik ulang dari database — harus dicatat saat terjadi.
--
-- ── Isi kolom ──
-- Ditulis saat status_pembayaran berpindah ke PAID (lib/mock-db/orders-write.ts: claimPaidTransition,
-- recordPaymentAfterCancel). Nilainya `settlement_time` dari Midtrans bila ada; selain itu waktu
-- server. Hanya perpindahan PERTAMA yang menulis (ikut syarat compare-and-swap).
--
-- ── Pesanan lama ──
-- Dibiarkan NULL — sengaja TIDAK diisi dari created_at, karena itu tanggal lain dan laporan yang
-- memakainya akan tampak lengkap padahal salah. Bila kelak perlu, isi dari waktu settlement di
-- Get Status / laporan ekspor Midtrans. Per 23 Nov 2026 semua pesanan masih data uji sandbox.
--
-- ── Kalau migration ini belum dijalankan ──
-- Kode melepas paid_at dari penulisan dan mencatat peringatan di log; status Lunas tetap tersimpan.

alter table public.orders
  add column if not exists paid_at timestamptz;

comment on column public.orders.paid_at is
  'Waktu uang masuk (settlement_time Midtrans; cadangan: waktu server saat ditandai Lunas). NULL untuk '
  'pesanan yang belum dibayar atau lunas sebelum 23 Nov 2026. Dipakai laporan bulanan tim FAT.';

-- Laporan FAT menyaring per bulan berdasarkan kolom ini.
create index if not exists orders_paid_at_idx on public.orders (paid_at) where paid_at is not null;

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261123130000_orders_paid_at', 'orders.paid_at: tanggal lunas untuk laporan tim FAT')
--     on conflict (version) do nothing;
