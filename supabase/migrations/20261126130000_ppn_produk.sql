-- supabase/migrations/20261126130000_ppn_produk.sql
-- Penanda PPN per produk untuk EKSPOR tim FAT (masukan FAT 26 Nov 2026).
--
-- ── Batasan yang disengaja ──
-- Harga jual di toko SUDAH TERMASUK PPN (keputusan pemilik 26 Nov 2026). Kolom ini TIDAK mengubah
-- harga, checkout, tagihan Midtrans, maupun email — hanya dibaca ekspor CSV Pesanan untuk memecah
-- harga menjadi DPP + PPN (lib/ppn.ts). Ongkir tidak dikenai PPN.
--
-- ── Isi ──
-- 1. products.kena_ppn — switch di form produk OMS, filter & aksi massal tabel Produk, kolom
--    opsional `kena_ppn` di skrip impor produk. Bawaan false: belum ada produk yang ditandai.
-- 2. order_items.kena_ppn & harga_normal — POTRET saat beli, diisi trigger BEFORE INSERT (pola sama
--    dengan order_items_isi_nama, 20261116140000): RPC create_order_with_items TIDAK diubah.
--    Tanpa potret, mengubah status PPN sebuah produk bulan depan ikut mengubah ekspor bulan lalu.
--    harga_normal = harga jual satuan produk/varian saat beli; selisihnya dengan price_at_purchase
--    pada baris paket/combo adalah "potongan harga paket" (kolom Diskon Barang di ekspor).
-- 3. Baris lama: kena_ppn = false (memang belum ada produk ber-PPN), harga_normal dari harga yang
--    berlaku sekarang — harga asli saat beli tak tercatat di mana pun.
--
-- Idempoten: aman dijalankan ulang. Satu file = satu transaksi di SQL Editor.

-- === 1. Penanda PPN di produk ===

alter table public.products
  add column if not exists kena_ppn boolean not null default false;

comment on column public.products.kena_ppn is
  'Produk dikenai PPN (harga jual sudah termasuk PPN). Hanya untuk ekspor FAT; tak mengubah harga.';

-- === 2. Potret di order_items ===

alter table public.order_items
  add column if not exists kena_ppn boolean not null default false,
  add column if not exists harga_normal integer;

comment on column public.order_items.kena_ppn is
  'Potret products.kena_ppn saat beli. Diisi trigger order_items_isi_ppn.';
comment on column public.order_items.harga_normal is
  'Potret harga jual satuan produk/varian saat beli (sebelum potongan paket). Diisi trigger order_items_isi_ppn.';

create or replace function public.order_items_isi_ppn()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.product_id is not null then
    select p.kena_ppn, coalesce(new.harga_normal, p.promo_price)
      into new.kena_ppn, new.harga_normal
      from public.products p
     where p.id = new.product_id;
    new.kena_ppn := coalesce(new.kena_ppn, false);
  end if;
  if new.variant_id is not null then
    select coalesce(v.harga, new.harga_normal) into new.harga_normal
      from public.product_variants v
     where v.id = new.variant_id;
  end if;
  return new;
end;
$$;

drop trigger if exists order_items_isi_ppn on public.order_items;
create trigger order_items_isi_ppn
  before insert on public.order_items
  for each row execute function public.order_items_isi_ppn();

-- === 3. Isi baris lama ===

update public.order_items oi
set harga_normal = p.promo_price
from public.products p
where oi.harga_normal is null and oi.variant_id is null and p.id = oi.product_id;

update public.order_items oi
set harga_normal = v.harga
from public.product_variants v
where oi.harga_normal is null and v.id = oi.variant_id;

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261126130000_ppn_produk', 'products.kena_ppn + potret order_items.kena_ppn/harga_normal untuk ekspor FAT')
--     on conflict (version) do nothing;
