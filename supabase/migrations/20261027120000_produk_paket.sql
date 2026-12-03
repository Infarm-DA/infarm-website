-- supabase/migrations/20261027120000_produk_paket.sql
-- Produk paket (bundle): satu baris products biasa (SKU, nama, harga, foto, kategori, kartu katalog,
-- halaman sendiri) yang TIDAK punya stok sendiri — isinya produk lain.
--
-- ATURAN (keputusan pemilik 26 Okt 2026)
--   - Isi paket = 1+ komponen. Tiap komponen = produk tanpa varian ATAU satu varian tertentu, dengan
--     jumlah bulat >= 1. Paket tidak boleh berisi paket (tak bersarang) dan tidak punya varian.
--   - Stok paket DITURUNKAN, tak disimpan: min atas komponen dari floor(stok komponen / jumlah).
--     Dihitung aplikasi (src/lib/paket.ts) — baris stok milik paket sendiri tak pernah dibaca/ditulis.
--   - Berat paket (products.berat) = Σ berat komponen × jumlah, dihitung & disimpan aplikasi.
--   - Pesanan tetap mencatat SATU baris order_items untuk paket. create_order_with_items memotong
--     stok KOMPONEN di transaksi yang sama, lalu menyimpan potret isinya di
--     order_items.komponen_paket supaya pembatalan/kedaluwarsa mengembalikan stok komponen yang
--     BENAR-BENAR dipotong, walau isi paketnya diubah admin sesudah pesanan dibuat.
--   - "Paket Combo" lama (product_combos) tidak tersentuh — itu potongan harga beberapa produk,
--     bukan produk tersendiri.
--
-- AMAN DIJALANKAN SEBELUM KODE APLIKASINYA DI-MERGE
--   Semua perubahan ADITIF: tabel baru (kosong), kolom baru nullable, dan create_order_with_items
--   diganti dengan tanda tangan IDENTIK (22 parameter). Selama product_paket_items kosong — dan tabel
--   itu baru bisa diisi lewat formulir OMS setelah kodenya di-merge — cabang paket di RPC tak pernah
--   aktif dan komponen_paket selalu NULL. Satu-satunya perubahan perilaku untuk pesanan biasa: baris
--   stok gudang & baris products seluruh item dikunci lebih dulu dengan urutan id (lihat KUNCI AWAL),
--   yang hanya mengubah urutan penguncian, bukan hasilnya.
--
-- IDEMPOTEN: aman dijalankan ulang (if not exists, drop trigger if exists, create or replace).
--
-- JALANKAN DI: Supabase PREVIEW dulu (uji), lalu PRODUKSI sebelum PR di-merge.

-- === 1. Tabel isi paket ===

create table if not exists public.product_paket_items (
  id                   uuid primary key default gen_random_uuid(),
  paket_id             uuid not null references public.products (id) on delete cascade,
  -- RESTRICT: produk/varian yang masih menjadi isi paket tak bisa dihapus (admin diberi tahu
  -- "dipakai di paket"). Arsipkan saja — komponen arsip dihitung stok 0.
  component_product_id uuid not null references public.products (id) on delete restrict,
  component_variant_id uuid references public.product_variants (id) on delete restrict,
  quantity             integer not null check (quantity >= 1),
  created_at           timestamptz not null default now(),
  constraint product_paket_items_bukan_diri_sendiri check (paket_id <> component_product_id)
);

-- Satu komponen hanya satu baris per paket. Dua index partial (pola sama dengan
-- product_stock_per_warehouse) karena NULL tak pernah bentrok di unique index biasa.
create unique index if not exists product_paket_items_produk_uniq
  on public.product_paket_items (paket_id, component_product_id)
  where component_variant_id is null;

create unique index if not exists product_paket_items_varian_uniq
  on public.product_paket_items (paket_id, component_variant_id)
  where component_variant_id is not null;

-- "Paket mana saja yang memakai produk ini?" — dipakai saat berat komponen berubah.
create index if not exists product_paket_items_component_idx
  on public.product_paket_items (component_product_id);

-- RLS dikunci dari publik (sama dengan product_stock_per_warehouse): dibaca lewat server
-- (service_role) saja.
alter table public.product_paket_items enable row level security;
revoke all on table public.product_paket_items from anon, authenticated;
-- Izin server DITULIS EKSPLISIT: production tak memberi service_role akses otomatis ke tabel baru
-- (27 Okt 2026: SELECT dari aplikasi ditolak 42501 walau migration sudah jalan). Preview memberi
-- otomatis, jadi baris ini tak mengubah apa pun di sana.
grant select, insert, update, delete on table public.product_paket_items to service_role;

-- === 2. Penjaga isi paket ===
--
-- Aplikasi sudah memvalidasi (validatePaketComposition), tapi aturan struktural dijaga juga di sini
-- supaya skrip/SQL manual tak bisa membuat paket yang tak bisa dihitung stoknya.

create or replace function public.cek_komponen_paket()
returns trigger
language plpgsql
set search_path = public
as $fn$
begin
  -- Komponen tak boleh paket (tak bersarang).
  if exists (select 1 from public.product_paket_items where paket_id = new.component_product_id) then
    raise exception 'PAKET_BERSARANG: komponen % adalah produk paket', new.component_product_id;
  end if;

  -- Paket ini sendiri tak boleh sedang menjadi isi paket lain.
  if exists (
    select 1 from public.product_paket_items
    where component_product_id = new.paket_id
      and id is distinct from new.id
  ) then
    raise exception 'PAKET_BERSARANG: produk % dipakai sebagai isi paket lain', new.paket_id;
  end if;

  if new.component_variant_id is not null then
    -- Varian wajib milik produk komponennya.
    if not exists (
      select 1 from public.product_variants
      where id = new.component_variant_id and product_id = new.component_product_id
    ) then
      raise exception 'KOMPONEN_VARIAN_SALAH: varian % bukan milik produk %',
        new.component_variant_id, new.component_product_id;
    end if;
  elsif exists (select 1 from public.product_variants where product_id = new.component_product_id) then
    -- Produk bervarian: stoknya hanya ada per varian, jadi variannya wajib disebut.
    raise exception 'KOMPONEN_BUTUH_VARIAN: produk % punya varian — pilih variannya',
      new.component_product_id;
  end if;

  return new;
end;
$fn$;

drop trigger if exists trg_cek_komponen_paket on public.product_paket_items;
create trigger trg_cek_komponen_paket
  before insert or update on public.product_paket_items
  for each row execute function public.cek_komponen_paket();

-- === 3. Potret isi paket di baris pesanan ===
--
-- Per SATU paket: [{"product_id": "...", "variant_id": null | "...", "quantity": 2}, ...].
-- NULL untuk baris produk biasa (dan untuk semua baris pesanan sebelum migration ini).
alter table public.order_items
  add column if not exists komponen_paket jsonb;

-- === 4. create_order_with_items: potong stok komponen paket ===
--
-- Salinan PERSIS dari 20260928120000_promotions_kuota.sql, ditambah:
--   (a) blok "KUNCI AWAL" setelah kuota promo — mengunci baris stok gudang & products seluruh item
--       BESERTA komponen paketnya, berurutan id, supaya dua checkout yang berbagi komponen (mis.
--       paket A+B dan produk B satuan) tak bisa saling kunci (deadlock);
--   (b) cabang "PRODUK PAKET" di loop item, sebelum cabang varian;
--   (c) kolom komponen_paket di insert order_items.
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
-- a. Tabel, index, trigger, RLS:
--    select relname, relrowsecurity from pg_class where relname = 'product_paket_items';
--    select indexname from pg_indexes where tablename = 'product_paket_items' order by 1;
--    select tgname from pg_trigger where tgrelid = 'public.product_paket_items'::regclass and not tgisinternal;
--
-- b. Kolom potret di order_items:
--    select column_name, data_type from information_schema.columns
--    where table_schema = 'public' and table_name = 'order_items' and column_name = 'komponen_paket';
--
-- c. Tetap DUA overload create_order_with_items (19 & 22), bukan tiga:
--    select p.pronargs from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.proname = 'create_order_with_items' order by 1;
--
-- d. Cabang paket & kuota promo sama-sama terpasang di versi 22 parameter:
--    select position('PRODUK PAKET' in pg_get_functiondef(p.oid)) > 0 as paket_terpasang,
--           position('PROMO_QUOTA_EXHAUSTED' in pg_get_functiondef(p.oid)) > 0 as kuota_terpasang
--    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.proname = 'create_order_with_items' and p.pronargs = 22;
--
-- a2. Izin server (harus memuat SELECT, INSERT, UPDATE, DELETE):
--    select privilege_type from information_schema.role_table_grants
--    where table_name = 'product_paket_items' and grantee = 'service_role' order by 1;
--
-- e. Belum ada paket (tabel masih kosong sampai OMS dipakai):
--    select count(*) from public.product_paket_items;
