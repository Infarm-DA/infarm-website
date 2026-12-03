-- supabase/migrations/20261123120000_product_combos_periode.sql
-- Periode berlaku paket combo: `product_combos.start_at` & `end_at` (keduanya opsional).
--
-- ── Perilaku ──
-- Paket tayang di toko dan bisa dibeli hanya bila is_active = true DAN "sekarang" berada di dalam
-- periodenya. NULL di salah satu sisi = tanpa batas di sisi itu, jadi seluruh paket lama (keduanya
-- NULL) berperilaku persis seperti sebelum migration ini. Status Terjadwal / Berlaku / Berakhir
-- tidak disimpan — dihitung dari kedua kolom (types/combo.ts → comboPeriodStatus), sama seperti promo.
--
-- Penyaringannya di KODE (mock-db/combos.ts untuk etalase, lib/order-create-pricing.ts untuk
-- checkout), bukan di policy RLS: policy anon tetap hanya memeriksa is_active. Pola yang sama
-- dengan promotions.start_at/end_at.
--
-- ── Kalau migration ini belum dijalankan ──
-- Paket tanpa periode tetap bisa dibuat/diedit (kode mengulang simpan tanpa kedua kolom). Paket
-- yang DIBERI periode ditolak dengan pesan yang menyebut migration ini, supaya tak tersimpan diam-
-- diam tanpa batas waktu.

alter table public.product_combos
  add column if not exists start_at timestamptz,
  add column if not exists end_at timestamptz;

-- Berakhir harus setelah mulai bila keduanya diisi. Validasi server sudah menolaknya; constraint
-- ini lapis kedua untuk tulisan yang tak lewat API (SQL manual, skrip).
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'product_combos_periode_urut'
  ) then
    alter table public.product_combos
      add constraint product_combos_periode_urut
      check (start_at is null or end_at is null or end_at > start_at);
  end if;
end $$;

comment on column public.product_combos.start_at is
  'Awal periode berlaku paket (opsional, timestamptz; dari OMS = 00.00 WIB tanggal mulai). NULL = berlaku sejak dibuat.';
comment on column public.product_combos.end_at is
  'Akhir periode berlaku paket (opsional; dari OMS = 23.59.59 WIB tanggal berakhir). NULL = tanpa tanggal berakhir.';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261123120000_product_combos_periode', 'periode berlaku paket combo: product_combos.start_at & end_at')
--     on conflict (version) do nothing;
