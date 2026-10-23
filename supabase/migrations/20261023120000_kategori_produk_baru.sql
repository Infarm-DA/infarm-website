-- supabase/migrations/20261023120000_kategori_produk_baru.sql
-- Mengganti 6 kategori produk lama dengan 8 kategori baru (permintaan tim, 23 Okt 2026).
-- Harus sama dengan ProductCategory (src/types/product.ts) & PRODUCT_CATEGORIES (src/lib/data/categories.ts).
--
-- Pemetaan kategori lama → baru (produk yang sudah ada ikut dipindah):
--   paket-berkebun     → paket
--   media-tanam        → media-tanam   (tetap)
--   pupuk-nutrisi      → fertilizer
--   peralatan-berkebun → garden-tools
--   pot-polybag        → pot
--   benih-premium      → benih-bca
--   (baru)             → hidroponik, bag
--
-- Hanya mengganti aturan CHECK + memperbarui nilai kolom; tidak menambah kolom/tabel.
-- Jalankan sekali di Supabase SQL Editor SETELAH PR-nya di-merge & ter-deploy.

begin;

-- 1. Lepas aturan lama dulu: nilai baru belum diizinkan olehnya.
alter table public.products drop constraint if exists products_category_check;

-- 2. Pindahkan produk yang ada ke slug baru.
update public.products set category = case category
  when 'paket-berkebun'     then 'paket'
  when 'pupuk-nutrisi'      then 'fertilizer'
  when 'peralatan-berkebun' then 'garden-tools'
  when 'pot-polybag'        then 'pot'
  when 'benih-premium'      then 'benih-bca'
  else category
end
where category in ('paket-berkebun', 'pupuk-nutrisi', 'peralatan-berkebun', 'pot-polybag', 'benih-premium');

-- 3. Pasang aturan baru (8 kategori).
alter table public.products add constraint products_category_check check (
  category in (
    'paket',
    'media-tanam',
    'fertilizer',
    'garden-tools',
    'hidroponik',
    'bag',
    'benih-bca',
    'pot'
  )
);

commit;
