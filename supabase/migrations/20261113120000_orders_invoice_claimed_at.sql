-- supabase/migrations/20261113120000_orders_invoice_claimed_at.sql
-- Menambahkan `orders.invoice_claimed_at`: penanda bahwa sebuah permintaan SEDANG menerbitkan
-- tagihan pembayaran untuk pesanan ini (audit kualitas kode 6 Nov 2026, temuan U11).
--
-- ── Kenapa perlu ──
-- POST /api/payments/invoice memeriksa "sudah ada tagihan hidup?" lalu menerbitkan yang baru, tanpa
-- kunci di antara keduanya. Dua permintaan serentak (klik ganda, dua tab, retry jaringan) sama-sama
-- melihat "belum ada" dan sama-sama menerbitkan: Xendit bisa punya dua sesi hidup untuk satu
-- pesanan, Midtrans menolak order_id yang kedua. Dengan kolom ini hanya satu permintaan yang boleh
-- menerbitkan; yang lain menunggu sebentar lalu memakai ulang tagihan pemenangnya.
--
-- Klaim dianggap basi setelah 60 detik (diatur di kode), supaya permintaan yang mati di tengah
-- jalan tak mengunci pesanan selamanya.
--
-- ── Kalau migration ini belum dijalankan ──
-- Kode tetap jalan tanpa kunci (perilaku lama), dan mencatatnya di log.

alter table public.orders
  add column if not exists invoice_claimed_at timestamptz;

comment on column public.orders.invoice_claimed_at is
  'Waktu sebuah permintaan mulai menerbitkan tagihan pembayaran (audit U11). Klaim > 60 detik '
  'dianggap basi. Mencegah dua tagihan terbit serentak untuk satu pesanan.';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261113120000_orders_invoice_claimed_at', 'orders.invoice_claimed_at untuk kunci penerbitan tagihan (audit U11)')
--     on conflict (version) do nothing;
