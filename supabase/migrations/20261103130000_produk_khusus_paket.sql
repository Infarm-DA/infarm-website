-- supabase/migrations/20261103130000_produk_khusus_paket.sql
-- Status produk "Khusus Isi Paket" (products.khusus_paket) — disetujui pemilik 3 Nov 2026.
--
-- ── Kenapa ──
-- Sebagian isi paket tidak dijual satuan (permintaan tim sales). SKU-nya tetap harus terdaftar supaya
-- stok & berat paket terhitung, tapi tidak boleh tampil atau dibeli satuan di toko.
-- Arsip TIDAK bisa dipakai: isi yang diarsipkan dihitung stok 0 (aplikasi & RPC di bawah) — arsip
-- berarti berhenti dijual, termasuk di dalam paket. Perilaku arsip TIDAK diubah.
--
--   archived = true      → hilang dari toko; paket yang memakainya ikut berhenti (stok 0)
--   khusus_paket = true  → hilang dari toko & tak bisa dibeli satuan; stok & berat tetap dihitung paket
--
-- Penyaringan toko (katalog, pencarian, beranda, halaman produk, sitemap, keranjang) ada di aplikasi:
-- src/lib/khusus-paket.ts. Di database hanya dua hal: kolomnya, dan penolakan beli satuan di RPC.
--
-- ── Urutan rilis ──
-- Preview dulu → uji → production SEBELUM/SAAT merge. Aman dijalankan sebelum kode baru: kolom bernilai
-- false untuk semua produk lama, dan RPC hanya menambah satu cabang penolakan.
-- Kolom baru di tabel LAMA (products) — tak perlu grant baru, tapi cek akses dari APLIKASI (OMS →
-- Produk → edit & simpan satu produk), bukan hanya dari SQL Editor (pelajaran PR #117).

alter table public.products
  add column if not exists khusus_paket boolean not null default false;

comment on column public.products.khusus_paket is
  'true = produk KHUSUS ISI PAKET: tidak tampil di toko & tidak bisa dibeli satuan, tapi stok & berat '
  'tetap dihitung untuk paket yang memakainya (BEDA dengan archived). Harga/deskripsi/foto boleh kosong. '
  'Ditayangkan satuan dengan melepas centang di OMS (syarat tayang divalidasi aplikasi).';

-- =================================================================================================
-- create_order_with_items — diganti UTUH (create or replace)
-- =================================================================================================
-- Salinan PERSIS dari 20261027120000_produk_paket.sql (versi terbaru: kuota promo + produk paket),
-- ditambah SATU cabang "KHUSUS ISI PAKET" di loop item, setelah cabang paket & sebelum cabang varian:
-- produk khusus isi paket yang dibeli SATUAN (termasuk variannya) ditolak. Cabang paket TIDAK diubah,
-- jadi paket tetap memotong stok isinya walau isinya khusus isi paket.
-- Tanda tangan 22 parameter identik → create or replace mengganti fungsi yang ada.

create or replace function public.create_order_with_items(
  p_nomor_invoice    text,
  p_email            text,
  p_no_telepon       text,
  p_nama_customer    text,
  p_jumlah_total     integer,
  p_shipping_address text,
  p_provinsi         text,
  p_kota             text,
  p_kecamatan        text,
  p_kelurahan        text,
  p_kodepos          text,
  p_nama_ekspedisi   text,
  p_jenis_layanan    text,
  p_status_pembayaran text,
  p_order_status     text,
  p_destination_id   text,
  p_items            jsonb,
  p_warehouse_id     uuid    default null,
  p_ongkos_kirim     integer default null,
  p_diskon           integer default 0,
  p_ongkos_kirim_ditanggung integer default 0,
  p_promo_terpakai   jsonb   default '[]'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_order_id   uuid;
  v_item       jsonb;
  v_pid        uuid;
  v_qty        integer;
  v_price      integer;
  v_stock      integer;
  v_name       text;
  v_is_promo   boolean;
  v_promo_id   uuid;
  v_variant_id uuid;
  v_combo_id   uuid;
  v_wh_stock   integer;
  v_wh_row_id  uuid;
  v_kuota_id    uuid;
  v_kuota_nama  text;
  v_kuota_batas integer;
  v_kuota_pakai integer;
  v_lock_ids    uuid[];
  v_comp        record;
  v_need        integer;
  v_komponen    jsonb;
  v_comp_arsip  boolean;
begin
  insert into public.orders (
    nomor_invoice, email, no_telepon, nama_customer, jumlah_total,
    shipping_address, provinsi, kota, kecamatan, kelurahan, kodepos,
    nama_ekspedisi, jenis_layanan, no_tracking, status_pembayaran,
    id_transaksi, order_status, destination_id, warehouse_id, ongkos_kirim,
    diskon, ongkos_kirim_ditanggung, promo_terpakai
  ) values (
    p_nomor_invoice, p_email, p_no_telepon, p_nama_customer, p_jumlah_total,
    p_shipping_address, p_provinsi, p_kota, p_kecamatan, p_kelurahan, p_kodepos,
    p_nama_ekspedisi, p_jenis_layanan, null, p_status_pembayaran,
    null, p_order_status, p_destination_id, p_warehouse_id, p_ongkos_kirim,
    coalesce(p_diskon, 0), coalesce(p_ongkos_kirim_ditanggung, 0),
    coalesce(p_promo_terpakai, '[]'::jsonb)
  ) returning id into v_order_id;

  -- === KUOTA PROMO ===
  -- Setiap promo yang dipakai pesanan ini: kunci barisnya, tolak bila kuotanya penuh, lalu tambah
  -- pemakaiannya. Diurutkan menurut id supaya dua transaksi yang memakai promo yang sama selalu
  -- mengunci dengan urutan sama (tak bisa saling kunci/deadlock). Gagal di sini → seluruh
  -- transaksi (termasuk insert orders di atas) dibatalkan.
  for v_kuota_id in
    select distinct (x->>'id')::uuid
    from jsonb_array_elements(coalesce(p_promo_terpakai, '[]'::jsonb)) x
    where (x->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    order by 1
  loop
    select name, usage_limit, usage_count
      into v_kuota_nama, v_kuota_batas, v_kuota_pakai
    from public.promotions
    where id = v_kuota_id
    for update;

    if not found then
      continue; -- promo sudah dihapus admin: tak ada kuota yang bisa dijaga
    end if;

    if v_kuota_batas is not null and v_kuota_pakai >= v_kuota_batas then
      raise exception 'PROMO_QUOTA_EXHAUSTED:%', coalesce(v_kuota_nama, 'promo');
    end if;

    update public.promotions set usage_count = usage_count + 1 where id = v_kuota_id;
  end loop;

  -- === KUNCI AWAL (PRODUK PAKET) ===
  -- Seluruh produk di pesanan + seluruh komponen paketnya dikunci SEKALIGUS, berurutan id, sebelum
  -- satu stok pun dipotong. Tanpa ini, checkout "paket A+B" dan checkout "B lalu A" mengunci baris
  -- dengan urutan berbeda dan bisa saling menunggu selamanya (deadlock). Dengan urutan yang sama,
  -- yang datang belakangan cukup menunggu yang pertama selesai.
  select coalesce(array_agg(distinct pid order by pid), '{}'::uuid[])
    into v_lock_ids
  from (
    select (i->>'product_id')::uuid as pid
    from jsonb_array_elements(p_items) i
    where (i->>'product_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) s;

  select coalesce(array_agg(distinct pid order by pid), '{}'::uuid[])
    into v_lock_ids
  from (
    select unnest(v_lock_ids) as pid
    union
    select ppi.component_product_id
    from public.product_paket_items ppi
    where ppi.paket_id = any(v_lock_ids)
  ) s;

  if p_warehouse_id is not null then
    perform 1
    from public.product_stock_per_warehouse
    where warehouse_id = p_warehouse_id and product_id = any(v_lock_ids)
    order by id
    for update;
  end if;

  perform 1
  from public.products
  where id = any(v_lock_ids)
  order by id
  for update;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty   := (v_item->>'quantity')::integer;
    v_price := (v_item->>'price_at_purchase')::integer;
    v_is_promo := coalesce((v_item->>'is_promo_item')::boolean, false);
    begin v_promo_id   := (v_item->>'promotion_id')::uuid; exception when others then v_promo_id := null; end;
    begin v_variant_id := (v_item->>'variant_id')::uuid;   exception when others then v_variant_id := null; end;
    begin v_pid        := (v_item->>'product_id')::uuid;   exception when others then v_pid := null; end;
    begin v_combo_id   := (v_item->>'combo_id')::uuid;     exception when others then v_combo_id := null; end;
    v_komponen := null;

    if v_variant_id is null and v_pid is not null
       and exists (select 1 from public.product_paket_items where paket_id = v_pid) then
      -- === PRODUK PAKET ===
      -- Paket tak punya stok sendiri: yang dipotong stok tiap KOMPONEN sebanyak
      -- (jumlah komponen per paket × jumlah paket). Baris stok milik paket TIDAK disentuh.
      -- Pesan kekurangan stok memakai nama PAKET — itulah yang dilihat & dibeli pembeli.
      select name into v_name from public.products where id = v_pid;
      v_komponen := '[]'::jsonb;

      for v_comp in
        select component_product_id, component_variant_id, quantity
        from public.product_paket_items
        where paket_id = v_pid
        order by component_product_id, component_variant_id nulls first
      loop
        v_need := v_comp.quantity * v_qty;

        -- Komponen yang diarsipkan dihitung stok 0 (sama dengan perhitungan stok di aplikasi).
        select archived into v_comp_arsip from public.products where id = v_comp.component_product_id;
        if coalesce(v_comp_arsip, false) then
          raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'paket');
        end if;

        if v_comp.component_variant_id is not null then
          if p_warehouse_id is not null then
            select id, stok into v_wh_row_id, v_wh_stock
            from public.product_stock_per_warehouse
            where product_id = v_comp.component_product_id
              and variant_id = v_comp.component_variant_id
              and warehouse_id = p_warehouse_id
            for update;
          else
            v_wh_row_id := null;
          end if;

          if v_wh_row_id is not null then
            if v_wh_stock < v_need then
              raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'paket');
            end if;
            update public.product_stock_per_warehouse set stok = stok - v_need where id = v_wh_row_id;
            update public.product_variants set stok = greatest(0, stok - v_need)
            where id = v_comp.component_variant_id;
          else
            select stok into v_stock from public.product_variants
            where id = v_comp.component_variant_id for update;
            if found then
              if v_stock < v_need then
                raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'paket');
              end if;
              update public.product_variants set stok = stok - v_need
              where id = v_comp.component_variant_id;
            end if;
          end if;
        else
          if p_warehouse_id is not null then
            select id, stok into v_wh_row_id, v_wh_stock
            from public.product_stock_per_warehouse
            where product_id = v_comp.component_product_id
              and warehouse_id = p_warehouse_id
              and variant_id is null
            for update;
          else
            v_wh_row_id := null;
          end if;

          if v_wh_row_id is not null then
            if v_wh_stock < v_need then
              raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'paket');
            end if;
            update public.product_stock_per_warehouse set stok = stok - v_need where id = v_wh_row_id;
            update public.products set stock = greatest(0, stock - v_need)
            where id = v_comp.component_product_id;
          else
            select stock into v_stock from public.products
            where id = v_comp.component_product_id for update;
            if found then
              if v_stock < v_need then
                raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'paket');
              end if;
              update public.products set stock = stock - v_need
              where id = v_comp.component_product_id;
            end if;
          end if;
        end if;

        -- Potret isi per SATU paket (bukan × jumlah paket) — pengembalian stok mengalikannya
        -- dengan quantity baris pesanan.
        v_komponen := v_komponen || jsonb_build_array(jsonb_build_object(
          'product_id', v_comp.component_product_id,
          'variant_id', v_comp.component_variant_id,
          'quantity',   v_comp.quantity
        ));
      end loop;
    elsif v_pid is not null
          and exists (select 1 from public.products where id = v_pid and khusus_paket) then
      -- === KHUSUS ISI PAKET ===
      -- Tidak dijual satuan (products.khusus_paket). API /api/orders/create sudah menolaknya lebih
      -- dulu; ini lapis kedua. Kode INSUFFICIENT_STOCK dipakai supaya pembeli menerima pesan
      -- "produk tidak tersedia" yang sama, bukan galat umum.
      select name into v_name from public.products where id = v_pid;
      raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'produk');
    elsif v_variant_id is not null then
      select nama_varian into v_name from public.product_variants where id = v_variant_id;

      if p_warehouse_id is not null and v_pid is not null then
        select id, stok into v_wh_row_id, v_wh_stock
        from public.product_stock_per_warehouse
        where product_id = v_pid and variant_id = v_variant_id and warehouse_id = p_warehouse_id
        for update;
      else
        v_wh_row_id := null;
      end if;

      if v_wh_row_id is not null then
        if v_wh_stock < v_qty then
          raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'varian');
        end if;
        update public.product_stock_per_warehouse set stok = stok - v_qty where id = v_wh_row_id;
        update public.product_variants set stok = greatest(0, stok - v_qty) where id = v_variant_id;
      else
        select stok into v_stock from public.product_variants where id = v_variant_id for update;
        if found then
          if v_stock < v_qty then
            raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'varian');
          end if;
          update public.product_variants set stok = stok - v_qty where id = v_variant_id;
        end if;
      end if;
    elsif v_pid is not null then
      select name into v_name from public.products where id = v_pid;

      if p_warehouse_id is not null then
        select id, stok into v_wh_row_id, v_wh_stock
        from public.product_stock_per_warehouse
        where product_id = v_pid and warehouse_id = p_warehouse_id and variant_id is null
        for update;
      else
        v_wh_row_id := null;
      end if;

      if v_wh_row_id is not null then
        if v_wh_stock < v_qty then
          raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'produk');
        end if;
        update public.product_stock_per_warehouse set stok = stok - v_qty where id = v_wh_row_id;
        update public.products set stock = greatest(0, stock - v_qty) where id = v_pid;
      else
        select stock into v_stock from public.products where id = v_pid for update;
        if found then
          if v_stock < v_qty then
            raise exception 'INSUFFICIENT_STOCK:%', coalesce(v_name, 'produk');
          end if;
          update public.products set stock = stock - v_qty where id = v_pid;
        end if;
      end if;
    end if;

    insert into public.order_items (
      order_id, product_id, quantity, price_at_purchase,
      is_promo_item, promotion_id, variant_id, combo_id, komponen_paket
    ) values (
      v_order_id, v_pid, v_qty, v_price,
      v_is_promo, v_promo_id, v_variant_id, v_combo_id, v_komponen
    );
  end loop;

  return v_order_id;
end;
$fn$;

grant execute on function public.create_order_with_items(
  text, text, text, text, integer, text, text, text, text, text, text,
  text, text, text, text, text, jsonb, uuid, integer, integer, integer, jsonb
) to service_role;

-- =================================================================================================
-- VERIFIKASI SESUDAH MENJALANKAN
-- =================================================================================================
--
-- a. Kolom ada, default false, semua produk lama false:
--    select column_name, data_type, column_default, is_nullable from information_schema.columns
--    where table_schema = 'public' and table_name = 'products' and column_name = 'khusus_paket';
--    select khusus_paket, count(*) from public.products group by 1;
--
-- b. Tetap DUA overload create_order_with_items (19 & 22), bukan tiga:
--    select p.pronargs from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.proname = 'create_order_with_items' order by 1;
--
-- c. Cabang paket, kuota promo, dan khusus isi paket terpasang di versi 22 parameter:
--    select position('PRODUK PAKET' in pg_get_functiondef(p.oid)) > 0 as paket_terpasang,
--           position('PROMO_QUOTA_EXHAUSTED' in pg_get_functiondef(p.oid)) > 0 as kuota_terpasang,
--           position('KHUSUS ISI PAKET' in pg_get_functiondef(p.oid)) > 0 as khusus_terpasang
--    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.proname = 'create_order_with_items' and p.pronargs = 22;
--
-- d. Catat di ledger (SEC-036):
--    insert into public.schema_migrations (version, note) values
--      ('20261103130000_produk_khusus_paket', 'products.khusus_paket + RPC tolak beli satuan khusus isi paket')
--    on conflict (version) do nothing;
