-- supabase/migrations/20261111130000_order_idempotency_keys.sql
-- Tabel `order_idempotency_keys`: kunci idempotensi pembuatan pesanan (audit kualitas kode
-- 6 Nov 2026, temuan U3).
--
-- ── Kenapa perlu ──
-- Bila respons POST /api/orders/create hilang di jalan (sinyal putus, tab di-refresh, gateway
-- timeout) padahal pesanannya SUDAH tersimpan, pembeli melihat "coba lagi" dan menekan bayar lagi.
-- Tanpa kunci, tekanan kedua membuat pesanan KEDUA: stok tertahan dua kali, dan pembeli bisa
-- membayar keduanya. PR #132 (ba1668b) menutup separuhnya — putus SETELAH respons create diterima.
-- Tabel ini menutup sisanya: putus SEBELUM respons create diterima.
--
-- ── Cara kerja ──
-- Checkout mengirim kunci acak per isi pesanan. Tepat sebelum pesanan disimpan, server MENGKLAIM
-- kunci (insert; primary key menolak klaim kedua), lalu mencatat nomor invoice setelah berhasil.
-- Permintaan ulang dengan kunci yang sama mendapat invoice yang sama, bukan pesanan baru.
-- `request_hash` = sidik isi permintaan: kunci yang sama dengan isi berbeda ditolak (422), supaya
-- satu kunci tak pernah menjawab untuk keranjang lain.
--
-- Sengaja TABEL TERPISAH, bukan kolom + parameter RPC create_order_with_items: RPC itu memikul
-- stok, kuota promo, dan item sekaligus; mengubah definisinya demi kunci ini membawa risiko yang
-- jauh lebih besar daripada manfaatnya. Celah yang tersisa (proses mati tepat di antara RPC sukses
-- dan pencatatan invoice, lalu diulang setelah klaim basi 2 menit) didokumentasikan di
-- src/lib/order-idempotency.ts.
--
-- ── Kalau migration ini belum dijalankan ──
-- Kode tetap jalan tanpa perlindungan ini (perilaku lama), dan mencatatnya di log.

create table if not exists public.order_idempotency_keys (
  key           text primary key,
  request_hash  text not null,
  invoice       text,                                  -- null = klaim sedang berjalan
  claimed_at    timestamptz not null default now(),
  created_at    timestamptz not null default now()
);

comment on table public.order_idempotency_keys is
  'Kunci idempotensi POST /api/orders/create (audit U3). invoice null = sedang diproses; '
  'terisi = permintaan ulang dengan kunci & isi yang sama dijawab invoice ini.';

-- Server-only (service_role). Tanpa policy publik: kunci + invoice tak boleh terbaca dari browser.
alter table public.order_idempotency_keys enable row level security;

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261111130000_order_idempotency_keys', 'tabel order_idempotency_keys untuk kunci idempotensi pembuatan pesanan (audit U3)')
--     on conflict (version) do nothing;
