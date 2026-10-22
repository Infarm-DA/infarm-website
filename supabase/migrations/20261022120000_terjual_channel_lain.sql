-- 20261022120000_terjual_channel_lain.sql
-- Jumlah terjual produk di CHANNEL LAIN (marketplace, toko mitra), diisi pemilik dari CSV laporan
-- penjualan nyata. Dipakai HANYA untuk angka "N terjual" yang tampil di toko, dan HANYA saat
-- saklar `tampilkan_terjual_channel_lain` = 'true'. Data penjualan website (orders/order_items)
-- tidak disentuh, dan laporan OMS / urutan Katalog Terlaris tetap memakai data website saja.
--
-- Tabel terpisah (bukan kolom di products) supaya angka ini tak ikut terbawa ke form produk OMS,
-- ekspor, dan seluruh pembaca products lainnya.
--
-- RLS aktif TANPA policy: hanya service role (server) yang membaca. Angka ini sampai ke pembeli
-- lewat server, sudah dijumlahkan dengan data website.
--
-- IDEMPOTEN.

create table if not exists public.terjual_channel_lain (
  product_id  uuid primary key references public.products (id) on delete cascade,
  terjual     integer not null default 0 check (terjual >= 0),
  updated_at  timestamptz not null default now()
);

comment on table public.terjual_channel_lain is
  'Unit terjual per produk di channel lain (marketplace dll.), dari CSV pemilik. Hanya untuk tampilan "N terjual" saat saklar tampilkan_terjual_channel_lain = true.';

alter table public.terjual_channel_lain enable row level security;

-- Saklar tampilan: default MATI. Menyalakan/mematikan = satu UPDATE (lihat docs/terjual-channel-lain.md).
insert into public.store_settings (key, value)
values ('tampilkan_terjual_channel_lain', 'false')
on conflict (key) do nothing;
