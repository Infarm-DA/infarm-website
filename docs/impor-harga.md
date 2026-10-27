# Ubah Harga Massal (`npm run impor-harga`)

Skrip laptop untuk mengganti harga banyak produk sekaligus dari CSV yang diisi tim sales
(permintaan 26 Okt 2026). Kode: [`scripts/impor-harga.ts`](../scripts/impor-harga.ts),
aturan isian (murni, teruji): [`src/lib/price-import.ts`](../src/lib/price-import.ts).

## Alur

1. **Template terisi** — `npm run impor-harga -- --template "<folder>"` menulis
   `harga_masal_YYYYMMDD.csv` (pemisah `;`, BOM UTF-8, siap dibuka Excel). Isinya semua produk
   kecuali SKU `DUMMY-…`; produk arsip diawali `[arsip]`.
2. **Tim sales mengisi** dua kolom terakhir saja.
3. **Periksa** — `npm run impor-harga -- "<file.csv>"` tidak mengubah apa pun. Menampilkan
   perubahan, kesalahan, peringatan, dan menulis `laporan-harga-<waktu>.txt` di folder file.
4. **Simpan** (hanya dengan izin pemilik) — `npm run impor-harga -- "<file.csv>" --simpan`.
   Ada kesalahan → tak ada yang disimpan, kecuali ditambah `--lewati-salah`.
5. Skrip otomatis **mencatat log** (`admin_activity_log`, action `product.price_import`, pelaku
   "Skrip impor-harga", satu baris per produk) dan **menyegarkan cache toko**.

## Kolom

| Kolom | Arti |
|---|---|
| `sku`, `nama_produk`, `varian`, `kategori` | Bacaan. Sasaran ditentukan `sku` saja. |
| `harga_coret` | Harga dicoret sekarang (`products.original_price`, label "Harga Asli" di OMS). Kosong = tanpa diskon. |
| `harga_jual` | Harga yang dibayar pembeli (`products.promo_price`; varian: `product_variants.harga`). |
| `harga_coret_baru` | Kosong = coretan tetap · `0` = coretan dihapus · angka = coretan baru |
| `harga_jual_baru` | Kosong = tetap · angka = harga jual baru |

Aturan sama dengan form OMS: angka bulat tanpa titik, Rp 100 – Rp 99.999.999, harga coret wajib
di atas harga jual. Bila hanya harga jual diganti dan coretan lama jadi tidak di atas harga jual
baru, baris ditolak (isi `harga_coret_baru` atau `0`). Varian tak punya harga coret. Tanpa coretan,
`original_price` disimpan sama dengan `promo_price` (pola `/api/products/update`).

Peringatan (tetap disimpan): harga di database sudah berbeda dari kolom `harga_jual` di file
(diubah di OMS setelah template diunduh), perubahan > 50%, harga turun di bawah Rp 5.000.
Saat menyimpan, tiap baris hanya ditulis bila harganya masih sama dengan saat diperiksa — yang
berubah di tengah jalan dilaporkan gagal, bukan ditimpa.

## Penyegaran cache

Skrip menulis langsung ke Supabase, tanpa lewat route OMS yang biasanya memanggil
`revalidatePath`/`revalidateTag`. Karena itu setelah menyimpan skrip memanggil
`POST /api/revalidate/products` (Bearer `CRON_SECRET` dari `.env.local`, situs bawaan
`https://shop.infarm.co.id`, ganti dengan `--situs=`). Route itu menyegarkan `/`, `/products`,
semua `/produk/[id]`, dan tag `products` & `variants` — sama dengan aksi massal produk OMS.
Harga checkout tak bergantung cache (selalu dibaca server dari database).

Bila gagal (CRON_SECRET kosong/berbeda, route belum ter-deploy), harga tetap tersimpan; ulangi
dengan `npm run impor-harga -- --segarkan-saja`, atau simpan satu produk mana saja di OMS.

## Uji di preview dulu

Tambahkan `--preview --situs=<URL preview Vercel>` ke perintah mana pun. Database dibaca dari
`.env.migration.local` (`TARGET_SUPABASE_URL`, `TARGET_SERVICE_ROLE_KEY` = Supabase preview), jadi
production tak tersentuh. `--preview` tanpa `--situs` ditolak supaya penyegaran cache tak mengenai
production.

Penyegaran cache ke URL preview butuh dua isian di `.env.migration.local`:
- `VERCEL_AUTOMATION_BYPASS_SECRET` — Vercel → Settings → Deployment Protection → Protection Bypass
  for Automation (URL preview dilindungi Vercel Authentication; tanpa ini dijawab 302/401).
- `PREVIEW_CRON_SECRET` — nilai `CRON_SECRET` di env Preview Vercel. Boleh dilewati bila sama
  dengan `CRON_SECRET` di `.env.local`. Bila env Preview belum punya `CRON_SECRET`, tambahkan lalu redeploy.

## Melihat riwayat

```sql
select created_at at time zone 'Asia/Jakarta' as waktu, entity_label, details
from public.admin_activity_log
where action = 'product.price_import'
order by created_at desc;
```
