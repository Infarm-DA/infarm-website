-- supabase/migrations/20261127120000_harga_normal_produk_paket.sql
-- Harga normal PRODUK PAKET = jumlah harga isinya (uji preview PR #143, 27 Nov 2026).
--
-- ── Masalah ──
-- Migration 20261126130000 memotret harga_normal = harga jual produk itu sendiri. Untuk produk paket
-- (mis. "Paket 5 Benih" Rp9.000 berisi INF-SM-030 ×3 + INF-SM-020 ×2) itu sama dengan harga
-- bayarnya, sehingga kolom Diskon Barang di ekspor selalu 0 — padahal "diskon barang" menurut
-- pemilik = potongan harga paket: harga isi bila dibeli satuan dikurangi harga paket.
--
-- ── Isi ──
-- 1. Trigger order_items_isi_ppn diganti: baris ber-komponen_paket (produk paket) memotret
--    harga_normal = Σ (harga isi saat beli × jumlah isi per paket), memakai harga varian bila isi
--    bervarian. Bila jumlah itu LEBIH KECIL dari harga paket (mis. isi khusus-paket berharga 0),
--    dipakai harga paket — Diskon Barang tak pernah negatif dan Harga Normal tak menyesatkan.
-- 2. Baris lama ber-komponen_paket diisi ulang dari harga isi yang berlaku sekarang (harga isi saat
--    beli tak tercatat di mana pun).
--
-- komponen_paket ikut di INSERT order_items oleh RPC create_order_with_items (20261027120000), jadi
-- trigger BEFORE INSERT sudah bisa membacanya. Idempoten: aman dijalankan ulang.

-- === 1. Trigger ===

create or replace function public.order_items_isi_ppn()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  harga_isi integer;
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

  -- Produk paket: harga normal = jumlah harga isinya (per SATU paket).
  if jsonb_typeof(new.komponen_paket) = 'array' and jsonb_array_length(new.komponen_paket) > 0 then
    select sum(coalesce(v.harga, p.promo_price, 0) * (k ->> 'quantity')::integer)::integer
      into harga_isi
      from jsonb_array_elements(new.komponen_paket) k
      left join public.products p on p.id = (k ->> 'product_id')::uuid
      left join public.product_variants v on v.id = nullif(k ->> 'variant_id', '')::uuid;
    new.harga_normal := greatest(coalesce(harga_isi, 0), coalesce(new.harga_normal, 0));
  end if;

  return new;
end;
$$;

-- Trigger-nya sendiri sudah dibuat 20261126130000; dipasang ulang supaya file ini juga berdiri sendiri.
drop trigger if exists order_items_isi_ppn on public.order_items;
create trigger order_items_isi_ppn
  before insert on public.order_items
  for each row execute function public.order_items_isi_ppn();

-- === 2. Isi ulang baris produk paket yang sudah ada ===

update public.order_items oi
set harga_normal = greatest(isi.total, coalesce(oi.harga_normal, 0))
from (
  select oi2.id,
         sum(coalesce(v.harga, p.promo_price, 0) * (k ->> 'quantity')::integer)::integer as total
    from public.order_items oi2
    cross join lateral jsonb_array_elements(oi2.komponen_paket) k
    left join public.products p on p.id = (k ->> 'product_id')::uuid
    left join public.product_variants v on v.id = nullif(k ->> 'variant_id', '')::uuid
   where jsonb_typeof(oi2.komponen_paket) = 'array'
   group by oi2.id
) isi
where oi.id = isi.id;

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261127120000_harga_normal_produk_paket', 'order_items.harga_normal produk paket = jumlah harga isi (Diskon Barang ekspor FAT)')
--     on conflict (version) do nothing;
