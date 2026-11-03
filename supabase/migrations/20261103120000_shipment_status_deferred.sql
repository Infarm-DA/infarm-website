-- supabase/migrations/20261103120000_shipment_status_deferred.sql
-- Menambahkan nilai DEFERRED ke `orders.shipment_status`: booking kurir DITUNDA karena tanggal
-- jemputnya masih di luar jendela Mengantar (H+0 sampai H+2).
--
-- ── Kenapa perlu ──
-- Mengantar hanya menerima penjemputan hari ini, besok, atau lusa. Bila libur admin + Minggu
-- mendorong tanggal jemput ke H+3 atau lebih (Jumat sore + Sabtu libur, cuti bersama, Lebaran),
-- POST /order ditolak 400 dan SEMUA pesanan lunas sore itu jatuh ke "Booking gagal" (MGT-85,
-- INV-20261009-GF0NDJSZ) — admin harus membooking satu per satu.
--
-- Sekarang pesanan seperti itu tidak dibooking saat dibayar: shipment_status = 'DEFERRED' dan
-- pickup_date = tanggal jemput tujuan. Cron mengantar-pickup (06.00 WIB, Senin–Sabtu) membookingnya
-- begitu tanggal itu masuk jendela (src/lib/shipment-booking.ts).
--
-- ── Kalau migration ini belum dijalankan ──
-- Penulisan 'DEFERRED' ditolak (SQLSTATE 23514). Kode menanganinya: booking DILANJUTKAN seperti
-- sebelum perbaikan ini (bisa ditolak Mengantar → "Booking gagal"). Tak ada pesanan yang hilang.
--
-- ── Pesanan DEFERRED yang tak kunjung dibooking ──
-- Bila tanggal jemputnya sudah lewat dan masih DEFERRED (cron mati, slot gagal), pesanan muncul di
-- daftar masalah OMS sebagai "Lunas tapi belum ada resi" (order-issues.ts).

alter table public.orders
  drop constraint if exists orders_shipment_status_check;

alter table public.orders
  add constraint orders_shipment_status_check
  check (
    shipment_status is null
    or shipment_status in ('DEFERRED', 'BOOKING', 'BOOKED', 'FAILED', 'CANCELLED', 'CANCEL_FAILED')
  );

comment on column public.orders.shipment_status is
  'Status pengiriman Mengantar. NULL = booking belum pernah dicoba; '
  'DEFERRED = booking ditunda karena tanggal jemput (pickup_date) di luar jendela H+0..H+2 Mengantar — '
  'dibooking otomatis oleh cron mengantar-pickup; '
  'BOOKING = POST /order sedang berjalan (kunci anti booking ganda); '
  'BOOKED = resi terbit; '
  'FAILED = booking gagal dan PERLU DIBOOKING ULANG (pembayaran sudah masuk); '
  'CANCELLED = penjemputan berhasil dihapus di Mengantar (ongkir kembali ke saldo); '
  'CANCEL_FAILED = pesanan sudah dibatalkan tapi penghapusan penjemputan GAGAL — '
  'PERLU DIHAPUS MANUAL di dashboard Mengantar, kalau tidak kurir tetap datang menjemput.';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261103120000_shipment_status_deferred', 'shipment_status menerima DEFERRED (booking kurir ditunda sampai H+2)')
--     on conflict (version) do nothing;
