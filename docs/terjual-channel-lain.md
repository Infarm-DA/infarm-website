# Terjual di channel lain ("N terjual" gabungan)

Angka **"N terjual"** di kartu produk dan halaman detail bisa ditambah penjualan **nyata** produk
yang sama di channel lain (marketplace, toko mitra). Data penjualan website tidak diubah. Ditambahkan
2026-10-22 atas permintaan pemilik.

- **Saklar** `store_settings.tampilkan_terjual_channel_lain`: `'true'` = tampil gabungan, nilai
  lain/kosong/gagal dibaca = website saja. Tidak ada di OMS — diubah lewat SQL.
- **Data** tabel `terjual_channel_lain (product_id, terjual, updated_at)` — RLS tanpa policy, hanya
  server. Migration `20261022120000_terjual_channel_lain.sql`.
- **Yang terpengaruh** HANYA angka tampilan (`getCachedDisplaySoldCounts`, `lib/sold-display.ts`).
  Urutan Katalog Terlaris, dashboard OMS, laporan, dan kolom terjual di OMS Produk tetap website saja.
- Perubahan tampil di toko setelah cache storefront habis (±30 detik; beranda ISR ±60 detik).

> Angka di CSV **wajib dari laporan penjualan nyata**. Angka karangan = informasi menyesatkan bagi
> konsumen (UU 8/1999 Pasal 9–10) dan melanggar kebijakan iklan Meta.

## Mengisi / memperbarui angka

1. Siapkan CSV (`;` atau `,`) dengan kolom `sku;terjual` — contoh
   `scripts/templates/template-terjual-channel-lain.csv`. SKU = SKU produk di OMS.
2. `node scripts/impor-terjual.mjs "D:\laporan\terjual-oktober.csv"` → menulis `terjual-oktober.sql`
   di sebelahnya. Skrip menolak CSV yang salah format (SKU kosong/ganda, angka bukan bulat ≥ 0).
3. Supabase → SQL Editor → tempel isi `.sql` → Run. Hasil SELECT terakhir = SKU yang tidak
   ditemukan (tidak diisi). Produk yang tidak ada di CSV **tidak berubah**.

Angka di tabel adalah **total** per produk (bukan tambahan): CSV berikutnya menimpanya.

## Saklar

```sql
-- Nyalakan (tampil gabungan)
update public.store_settings set value = 'true', updated_at = now() where key = 'tampilkan_terjual_channel_lain';

-- Matikan (website saja)
update public.store_settings set value = 'false', updated_at = now() where key = 'tampilkan_terjual_channel_lain';

-- Cek
select key, value, updated_at from public.store_settings where key = 'tampilkan_terjual_channel_lain';
select p.sku, p.name, t.terjual, t.updated_at
from public.terjual_channel_lain t join public.products p on p.id = t.product_id order by t.terjual desc;
```

Menghapus angka satu produk: `delete from public.terjual_channel_lain where product_id = (select id from public.products where sku = 'SKU');`
