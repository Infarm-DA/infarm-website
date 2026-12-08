# Terjual di channel lain ("N terjual" gabungan)

Angka **"N terjual"** di kartu beranda, kartu katalog `/products`, dan halaman detail bisa ditambah penjualan **nyata** produk
yang sama di channel lain (marketplace, toko mitra). Ditambahkan 2026-10-22 atas permintaan pemilik.

**Tidak ada apa pun di database atau OMS.** Data dan saklarnya ada di satu file kode:
`src/data/terjual-channel-lain.json`

```json
{ "tampilkan": false, "diperbarui": "2026-10-22", "terjual": { "SKU-A": 117, "SKU-B": 20 } }
```

- `tampilkan: true` → toko menampilkan website + angka di `terjual`; `false` → website saja.
- `terjual` = **total** unit per SKU (bukan tambahan). SKU yang tak ada di produk diabaikan.
- **SKU varian boleh dipakai** (mis. Polybag `INF-150`, `INF-225`, `INF-400`): angkanya
  **dijumlahkan ke produk induknya**, jadi kartu Polybag menampilkan satu angka gabungan (keputusan
  pemilik 2026-12-03). Tim sales tak perlu menjumlahkan sendiri. Jangan menulis angka yang sama di
  SKU induk DAN di SKU varian — keduanya akan ikut terjumlah.
- Yang terpengaruh HANYA angka tampilan (`getCachedDisplaySoldCounts`, `lib/sold-display.ts`).
  Urutan Katalog Terlaris, dashboard OMS, laporan, dan kolom terjual di OMS Produk tetap website saja.
- Berlaku setelah perubahan file di-commit, di-merge, dan di-deploy (±2–3 menit setelah merge).

> Angka wajib dari **laporan penjualan nyata**. Angka karangan = informasi menyesatkan bagi konsumen
> (UU 8/1999 Pasal 9–10) dan melanggar kebijakan iklan Meta.

## Riwayat isi data

| Diperbarui | SKU | Sumber & sifat angka |
|---|---|---|
| 2026-12-04 | 351 (semua SKU **aktif**) | **Batas bawah** penjualan marketplace per SKU, ditetapkan per kategori: Benih BCA 100, Fertilizer 200, Garden Tools & Hidroponik 150, Media Tanam/Pot/Paket 50, Bag 500. Pemilik menyatakan setiap SKU aktif terjual **minimal** sebanyak itu di marketplace (Shopee Infarm menampilkan 1RB+–10RB+ per listing). Toko menulisnya dengan `formatSold` sebagai "100+", "500+" = "paling sedikit". SKU arsip & khusus isi paket sengaja tak diisi. Sumber file: `READY TO UPLOAD DATABASE - Terjual.csv` dari pemilik. |

Bila produk baru ditayangkan dan BELUM pernah terjual di marketplace, JANGAN ikut diberi angka
kategori — batas bawah itu hanya benar untuk produk yang memang sudah laku di sana.

## Perintah

```bash
# Isi angka dari CSV (kolom sku;terjual — template scripts/templates/template-terjual-channel-lain.csv).
# Menimpa seluruh daftar; saklar tidak berubah. CSV salah format ditolak.
node scripts/impor-terjual.mjs "D:\laporan\terjual-oktober.csv"

# Saklar
node scripts/impor-terjual.mjs --saklar nyala
node scripts/impor-terjual.mjs --saklar mati
```

Lalu commit file `src/data/terjual-channel-lain.json` → PR → merge. Lewat Claude Code cukup minta,
mis. "nyalakan angka terjual channel lain" atau "pakai CSV ini untuk angka terjual".
