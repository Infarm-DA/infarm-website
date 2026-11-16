-- supabase/migrations/20261116140000_lindungi_riwayat_pesanan.sql
-- Fase 2 audit database (7 Okt 2026), disetujui pemilik 16 Nov 2026: lindungi riwayat pesanan,
-- paket/combo, dan ulasan dari penghapusan atau penggantian nama produk.
--
-- ── Isi ──
-- 1. order_items.product_name & variant_name — POTRET nama saat beli. Diisi otomatis oleh trigger
--    BEFORE INSERT (bukan oleh RPC create_order_with_items), jadi RPC checkout TIDAK diubah dan
--    urutan pemasangan kode ↔ migration tak bisa membuat checkout gagal. Baris lama diisi dari nama
--    yang berlaku sekarang (backfill) — nama aslinya saat beli memang sudah tak tercatat di mana pun.
-- 2. reviews.product_id & product_combo_items.product_id: CASCADE → RESTRICT. Produk yang punya
--    ulasan atau masih dipakai paket kini DITOLAK dihapus (dulu ulasan & isi paketnya ikut lenyap
--    diam-diam). OMS sudah menangani penolakan ini: pesan "Arsipkan saja" (kode 23503 →
--    PRODUCT_IN_USE di lib/mock-db/products.ts).
-- 3. order_items.combo_id → product_combos ON DELETE RESTRICT, NOT VALID. Paket yang pernah terjual
--    kini ditolak dihapus (dinonaktifkan saja) — dulu penghapusannya memutus hitungan "paket
--    terjual" di lib/mock-db/combos.ts. NOT VALID karena 12 baris lama (production, 16 Nov 2026)
--    merujuk paket uji yang sudah dihapus 23 Okt: baris itu dibiarkan apa adanya, sedangkan baris
--    BARU dan penghapusan paket tetap diperiksa.
-- 4. products.image_url diturunkan dari images[0] oleh trigger — dulu keduanya ditulis terpisah dan
--    2 produk sudah tak sinkron (foto utama ≠ foto pertama galeri). Produk tanpa galeri (images
--    kosong; 112 produk di production) TIDAK diubah: image_url-nya tetap satu-satunya foto.
--
-- ── Aman dijalankan ulang & di database mana pun ──
-- Kolom/indeks memakai `if not exists`, FK lama dicari berdasarkan KOLOMNYA (nama constraint di
-- production berbeda dari file migration karena sebagian dibuat manual), trigger memakai
-- `create or replace` + `drop trigger if exists`. Satu file = satu transaksi di SQL Editor.

-- === 1. Potret nama di order_items ===

alter table public.order_items
  add column if not exists product_name text,
  add column if not exists variant_name text;

comment on column public.order_items.product_name is
  'Potret nama produk saat beli (fase 2 audit DB). Diisi trigger order_items_isi_nama. Baris sebelum '
  '16 Nov 2026 diisi dari nama yang berlaku saat migration dijalankan.';
comment on column public.order_items.variant_name is
  'Potret nama varian saat beli; NULL untuk produk tanpa varian. Diisi trigger order_items_isi_nama.';

create or replace function public.order_items_isi_nama()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.product_name is null and new.product_id is not null then
    select p.name into new.product_name from public.products p where p.id = new.product_id;
  end if;
  if new.variant_name is null and new.variant_id is not null then
    select v.nama_varian into new.variant_name from public.product_variants v where v.id = new.variant_id;
  end if;
  return new;
end;
$$;

drop trigger if exists order_items_isi_nama on public.order_items;
create trigger order_items_isi_nama
  before insert on public.order_items
  for each row execute function public.order_items_isi_nama();

update public.order_items oi
set product_name = p.name
from public.products p
where oi.product_name is null and p.id = oi.product_id;

update public.order_items oi
set variant_name = v.nama_varian
from public.product_variants v
where oi.variant_name is null and v.id = oi.variant_id;

-- === 2. Ulasan & isi combo: CASCADE → RESTRICT ===

do $$
declare
  fk record;
begin
  for fk in
    select c.conrelid::regclass as tabel, c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'f'
      and c.confrelid = 'public.products'::regclass
      and a.attname = 'product_id'
      and c.conrelid in ('public.reviews'::regclass, 'public.product_combo_items'::regclass)
  loop
    execute format('alter table %s drop constraint %I', fk.tabel, fk.conname);
  end loop;
end $$;

alter table public.reviews
  add constraint reviews_product_id_fkey
  foreign key (product_id) references public.products (id) on delete restrict;

alter table public.product_combo_items
  add constraint product_combo_items_product_id_fkey
  foreign key (product_id) references public.products (id) on delete restrict;

-- === 3. order_items.combo_id → product_combos (NOT VALID) ===

alter table public.order_items drop constraint if exists order_items_combo_id_fkey;
alter table public.order_items
  add constraint order_items_combo_id_fkey
  foreign key (combo_id) references public.product_combos (id) on delete restrict
  not valid;

create index if not exists order_items_combo_id_idx on public.order_items (combo_id)
  where combo_id is not null;

-- === 4. Foto utama = foto pertama galeri ===

create or replace function public.products_foto_utama_dari_galeri()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Diperiksa bertingkat: jsonb_array_length() melempar galat bila images bukan array, dan
  -- AND di Postgres tidak dijamin berhenti di syarat pertama.
  if jsonb_typeof(new.images) = 'array' then
    if jsonb_typeof(new.images -> 0) = 'string' then
      new.image_url := new.images ->> 0;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists products_foto_utama_dari_galeri on public.products;
create trigger products_foto_utama_dari_galeri
  before insert or update of images, image_url on public.products
  for each row execute function public.products_foto_utama_dari_galeri();

-- Sinkronkan produk yang sudah tak sejalan (production 16 Nov 2026: 2 produk).
update public.products
set image_url = images ->> 0
where (case when jsonb_typeof(images) = 'array' then jsonb_typeof(images -> 0) end) = 'string'
  and image_url is distinct from images ->> 0;

-- === Pemeriksaan sesudahnya (semuanya harus 0) ===
--   select count(*) from public.order_items where product_name is null and product_id is not null;
--   select count(*) from public.products
--     where (case when jsonb_typeof(images) = 'array' then jsonb_typeof(images -> 0) end) = 'string'
--       and image_url is distinct from images ->> 0;

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261116140000_lindungi_riwayat_pesanan', 'potret nama order_items, FK restrict ulasan/isi combo/combo_id, foto utama dari galeri (fase 2 audit DB)')
--     on conflict (version) do nothing;
