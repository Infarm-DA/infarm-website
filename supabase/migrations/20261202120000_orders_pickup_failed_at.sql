-- supabase/migrations/20261202120000_orders_pickup_failed_at.sql
-- Menambahkan `orders.pickup_failed_at`: kapan kurir melaporkan paket GAGAL DIJEMPUT. Sumber
-- notifikasi "Gagal pickup" di lonceng OMS (permintaan tim sales 2 Des 2026 — tim sales tak membuka
-- dashboard Mengantar, jadi kabar gagal pickup harus sampai ke OMS).
--
-- ── Kenapa kolom, bukan dihitung saat lonceng dibaca ──
-- Kabar gagal pickup hanya ada di riwayat pelacakan Mengantar ("Pesanan gagal di-pick up . Segera
-- jadwalkan ulang pick up pesanan.", SPX 1 Des 2026 13.03) — webhook-nya sendiri hanya mengirim
-- PENDING PICKUP. Lonceng dihitung dari DATABASE tiap polling; menarik riwayat kurir untuk setiap
-- pesanan di setiap polling terlalu mahal. Jadi kabarnya dicatat sekali saat diketahui.
--
-- ── Siapa yang menulis ──
-- lib/courier-status-sync.ts (satu pintu): webhook Mengantar (PENDING PICKUP → baca riwayat), sinkron
-- halaman Pesanan OMS. Hanya mengisi bila masih NULL. Notifikasi hilang sendiri begitu pesanan bukan
-- lagi Diproses (kurir memindai paket → Dikirim, atau dibatalkan); kolomnya tetap sebagai jejak.
--
-- ── Kalau migration ini belum dijalankan ──
-- Penulisan dilewati dengan peringatan di log, dan lonceng membaca tanpa kolom ini (alarm gagal
-- pickup nonaktif, alarm lain tetap jalan).

alter table public.orders
  add column if not exists pickup_failed_at timestamptz;

comment on column public.orders.pickup_failed_at is
  'Waktu pertama kali riwayat kurir menyatakan paket gagal dijemput. NULL = belum pernah gagal. '
  'Notifikasi "Gagal pickup" di OMS aktif selama pesanan masih Diproses.';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261202120000_orders_pickup_failed_at', 'orders.pickup_failed_at: notifikasi gagal pickup di OMS')
--     on conflict (version) do nothing;
