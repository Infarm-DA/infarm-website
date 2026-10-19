-- supabase/migrations/20261019120000_stok_menipis_persen.sql
-- Ambang "stok menipis" berubah dari JUMLAH (mis. < 10 pcs) menjadi PERSENTASE dari stok terakhir
-- diisi, dihitung PER GUDANG (masukan tim gudang, 19 Okt 2026).
--
-- ── Patokan 100% = "stok terakhir diisi" ──
-- Untuk setiap kombinasi produk/varian × gudang, patokannya adalah stok SESUDAH admin terakhir kali
-- MENAMBAH stok — baris stock_mutations dengan reason manual_update/product_form dan
-- stok_after > stok_before. Contoh: gudang mengisi jadi 100, ambang 20% → menipis saat < 20.
--
-- Sengaja TIDAK dihitung sebagai pengisian:
--   order_cancelled → stok kembali karena pembatalan, bukan barang baru datang;
--   pengurangan manual (koreksi stok turun) → bukan pengisian.
--
-- Kombinasi yang belum pernah diisi sejak stock_mutations ada (13 Agu 2026) tak punya patokan:
-- aplikasi hanya menandainya "habis" bila stoknya 0, tidak pernah "menipis". Begitu gudang
-- mengisinya sekali lewat OMS, patokannya terbentuk.
--
-- ── Kenapa view, bukan dihitung di aplikasi ──
-- Mengambil baris terbaru per kombinasi butuh DISTINCT ON; lewat PostgREST aplikasi harus menarik
-- SELURUH riwayat pengisian (dibatasi 1.000 baris per permintaan) lalu menyaringnya sendiri. View
-- ini mengembalikan satu baris per kombinasi saja. Aplikasi tetap punya jalur cadangan (membaca
-- tabel langsung) bila view belum dibuat, jadi urutan deploy vs migration tak menjadi masalah.

-- Index pendukung DISTINCT ON di bawah (urutan kunci + created_at desc).
create index if not exists stock_mutations_restock_idx
  on public.stock_mutations (product_id, variant_id, warehouse_id, created_at desc)
  where reason in ('manual_update', 'product_form') and stok_after > stok_before;

create or replace view public.stock_restock_baseline
with (security_invoker = true) as
select distinct on (product_id, variant_id, warehouse_id)
       product_id,
       variant_id,
       warehouse_id,
       stok_after as baseline,
       created_at as restocked_at
  from public.stock_mutations
 where reason in ('manual_update', 'product_form')
   and stok_after > stok_before
   and product_id is not null
   and warehouse_id is not null
 order by product_id, variant_id, warehouse_id, created_at desc;

comment on view public.stock_restock_baseline is
  'Patokan 100% ambang stok menipis: stok sesudah pengisian terakhir per produk/varian × gudang. Dipakai src/lib/mock-db/low-stock.ts.';

-- security_invoker → RLS stock_mutations berlaku (anon/authenticated tak bisa membaca apa pun).
-- Izin eksplisit untuk service_role wajib sejak SEC-055 (lihat supabase/README.md).
revoke all on public.stock_restock_baseline from anon, authenticated;
grant select on public.stock_restock_baseline to service_role;

-- Persentase bawaan 20%. Ambang lama (low_stock_threshold, satuan pcs) dibiarkan di tabel tapi
-- tak dibaca lagi oleh aplikasi.
insert into public.store_settings (key, value)
values ('low_stock_percent', '20')
on conflict (key) do nothing;

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261019120000_stok_menipis_persen', 'view stock_restock_baseline + setting low_stock_percent (ambang stok menipis persen per gudang)')
--     on conflict (version) do nothing;
