-- supabase/migrations/20261023130000_products_images_max12.sql
-- Galeri foto produk boleh sampai 12 foto (sebelumnya 9).
--
-- Slide KV benih tim sales sampai S10–S12 (impor 23 Okt 2026). Batas aplikasi sudah dinaikkan
-- (MAX_PRODUCT_IMAGES = 12 di src/lib/product-validation.ts: form OMS, API produk, impor massal,
-- slider toko), tetapi database punya CHECK `products_images_max9` yang menolak galeri > 9 —
-- terbukti 23 Okt: impor BCA-TMN-BABYCUKE (10 foto) ditolak "violates check constraint
-- products_images_max9". Constraint itu dibuat langsung di Supabase dan tak pernah tercatat di
-- migrations; file ini sekaligus mencatat batas yang berlaku.
--
-- Idempoten: aman dijalankan ulang.

alter table public.products drop constraint if exists products_images_max9;
alter table public.products drop constraint if exists products_images_max12;

-- Hanya membatasi JUMLAH bila kolomnya array; bentuk lain (mis. null pada baris lama) tidak ditolak di
-- sini supaya migration tak gagal di data yang tak pernah diperiksa constraint lama.
alter table public.products
  add constraint products_images_max12
  check (jsonb_typeof(images) <> 'array' or jsonb_array_length(images) <= 12);

comment on column public.products.images is
  'Galeri foto produk (array URL, maks 12). images[0] = foto utama (mirror image_url).';
