-- supabase/migrations/20261119120000_orders_shipment_booking_started_at.sql
-- Menambahkan `orders.shipment_booking_started_at`: kapan kunci booking kurir (shipment_status =
-- 'BOOKING') dipasang. Audit kualitas kode 6 Nov 2026, temuan U5.
--
-- ── Kenapa perlu ──
-- Webhook pembayaran menandai Lunas lalu membooking kurir SEBELUM membalas gateway. Bila fungsi mati
-- di tengah (batas durasi, cold start, galat platform), pesanan tertinggal di BOOKING tanpa resi.
-- Kunci itu dulu tak punya masa berlaku: booking ulang (webhook kiriman ulang maupun tombol OMS)
-- ditolak selamanya, dan satu-satunya jalan adalah memeriksa dashboard Mengantar lalu mencatat resi
-- manual. Dengan kolom ini kunci yang lebih tua dari 10 menit (diatur di kode,
-- SHIPMENT_BOOKING_STALE_MS) dianggap milik pemanggil yang sudah mati dan boleh diambil alih.
-- Mengambil alih aman dari resi ganda karena POST /order memakai kunci idempotensi yang sama
-- (invoice + shipment_attempt) selama percobaan sebelumnya tak berakhir dengan penolakan pasti.
--
-- ── Kalau migration ini belum dijalankan ──
-- Kode memakai kunci lama (tanpa masa berlaku) dan mencatatnya di log; booking tetap jalan.

alter table public.orders
  add column if not exists shipment_booking_started_at timestamptz;

comment on column public.orders.shipment_booking_started_at is
  'Waktu kunci booking kurir (shipment_status BOOKING) dipasang (audit U5). Kunci > 10 menit '
  'dianggap basi dan boleh diambil alih webhook kiriman ulang atau tombol Booking ulang OMS.';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261119120000_orders_shipment_booking_started_at', 'orders.shipment_booking_started_at untuk masa berlaku kunci booking kurir (audit U5)')
--     on conflict (version) do nothing;
