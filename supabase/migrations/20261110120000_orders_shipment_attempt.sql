-- supabase/migrations/20261110120000_orders_shipment_attempt.sql
-- Menambahkan `orders.shipment_attempt`: nomor percobaan booking kurir, bagian dari kunci
-- idempotensi POST /order Mengantar (src/lib/mengantar-idempotency.ts).
--
-- ── Kenapa perlu ──
-- Sejak Nov 2026 Mengantar menerima header `idempotencyKey`: permintaan dengan kunci & isi yang sama
-- dalam 24 jam mengembalikan order lama, bukan membuat order kedua. Ini menutup booking ganda saat
-- booking pertama timeout padahal resinya sudah terbit di Mengantar, lalu admin menekan
-- "Booking ulang".
--
-- Kuncinya = nomor invoice (+ akhiran `-u<n>` untuk percobaan ke-n). Nomor percobaan HANYA naik
-- setelah penolakan yang PASTI (kurir menolak rute, 4xx) — karena Mengantar juga mengingat jawaban
-- penolakan, dan booking ulang dengan kunci yang sama hanya akan memutar ulang penolakan itu.
--
-- ── Kalau migration ini belum dijalankan ──
-- Kode membaca nilainya sebagai 0 dan tetap mengirim kunci (nomor invoice). Booking ganda tetap
-- tercegah; yang hilang hanya penggantian kunci setelah penolakan pasti.

alter table public.orders
  add column if not exists shipment_attempt smallint not null default 0;

comment on column public.orders.shipment_attempt is
  'Nomor percobaan booking kurir untuk kunci idempotensi Mengantar (invoice, lalu invoice-u1, -u2, ...). '
  'Naik hanya setelah penolakan PASTI; timeout/5xx tidak menaikkannya supaya booking ulang '
  'mengembalikan order yang mungkin sudah terbentuk, bukan membuat order kedua.';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261110120000_orders_shipment_attempt', 'orders.shipment_attempt untuk kunci idempotensi booking Mengantar')
--     on conflict (version) do nothing;
