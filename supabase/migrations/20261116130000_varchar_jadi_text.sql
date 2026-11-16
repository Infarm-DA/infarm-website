-- supabase/migrations/20261116130000_varchar_jadi_text.sql
-- Fase 4 audit database (7 Okt 2026): seragamkan kolom `varchar` menjadi `text`. Kosmetik, tanpa
-- perubahan perilaku.
--
-- ── Dasar keputusan (dicek di production 16 Nov 2026, hanya baca information_schema) ──
-- 19 kolom varchar: orders (13), product_variants (2), store_settings (1), warehouses (3).
-- SEMUANYA tanpa batas panjang (character_maximum_length NULL), jadi tak ada batas yang perlu
-- dipertahankan lewat check constraint. Tak ada view yang bergantung pada kolom-kolom itu.
--
-- varchar tanpa batas → text bersifat binary-coercible di Postgres: hanya katalog yang berubah,
-- tabel tidak ditulis ulang dan indeks tidak dibangun ulang. Kunci tabel tetap diambil sesaat
-- (ACCESS EXCLUSIVE), jadi jalankan di luar jam ramai.
--
-- Blok di bawah hanya mengubah kolom yang MASIH varchar dan memang ada, sehingga aman dijalankan
-- ulang dan tak gagal di database yang skemanya sedikit tertinggal (mis. preview).

do $$
declare
  target record;
begin
  for target in
    select c.table_name, c.column_name
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.data_type = 'character varying'
      and c.character_maximum_length is null
      and (c.table_name, c.column_name) in (
        ('orders', 'destination_id'), ('orders', 'email'), ('orders', 'id_transaksi'),
        ('orders', 'jenis_layanan'), ('orders', 'kecamatan'), ('orders', 'kelurahan'),
        ('orders', 'kodepos'), ('orders', 'kota'), ('orders', 'nama_ekspedisi'),
        ('orders', 'nomor_invoice'), ('orders', 'order_status'), ('orders', 'provinsi'),
        ('orders', 'status_pembayaran'),
        ('product_variants', 'nama_varian'), ('product_variants', 'sku'),
        ('store_settings', 'key'),
        ('warehouses', 'mengantar_address_id'), ('warehouses', 'mengantar_origin_id'),
        ('warehouses', 'nama')
      )
  loop
    execute format('alter table public.%I alter column %I type text', target.table_name, target.column_name);
    raise notice 'diubah ke text: %.%', target.table_name, target.column_name;
  end loop;
end $$;

-- Pemeriksaan sesudahnya (harus 0 baris):
--   select table_name, column_name from information_schema.columns
--   where table_schema = 'public' and data_type = 'character varying';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261116130000_varchar_jadi_text', 'seragamkan 19 kolom varchar jadi text (fase 4 audit DB)')
--     on conflict (version) do nothing;
