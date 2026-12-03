# Produk Paket (bundle)

Produk paket = satu baris `products` biasa (SKU, nama, harga, foto, kategori, kartu katalog, halaman
sendiri) yang **tidak punya stok sendiri**. Isinya 1+ produk lain. Berbeda dari "Paket Combo"
(`product_combos`), yang hanya potongan harga beberapa produk dan tidak tersentuh fitur ini.

## Aturan (keputusan pemilik, 26 Okt 2026)

- Isi = produk tanpa varian **atau** satu varian tertentu, jumlah bulat ≥ 1. Tak bersarang (paket tak
  boleh berisi paket), paket tak punya varian.
- **Stok paket** = min atas isi dari `floor(stok isi / jumlah)`. Isi yang diarsipkan = 0. Per gudang
  dihitung sama. Kode: `deriveBundleStock` di `src/lib/paket.ts`, dipasang di `applyEffectiveStock`
  (`src/lib/mock-db/products.ts`) sehingga storefront & OMS otomatis memakainya.
- **Berat paket** (`products.berat`) = berat 1 paket utuh yang **diisi admin/tim sales**, termasuk
  kemasan & barang tanpa SKU (keputusan pemilik 4 Nov 2026). TIDAK dihitung dari isinya: mengubah isi
  paket atau berat produk isi tak mengubah berat paket. Wajib diisi seperti produk biasa (OMS & impor).
  Jumlah berat isi × jumlah hanya ditampilkan sebagai **pembanding** (PaketComposer, laporan impor) untuk
  menangkap salah ketik. Sebelumnya berat paket dihitung otomatis — itu menimpa isian tim sales dan
  membengkak bila berat isi tercatat "per minimal order" (mis. polybag 200 g = berat 20 pcs).
- **Pesanan**: tetap SATU baris `order_items` untuk paket. `create_order_with_items` memotong stok
  isi di transaksi yang sama dan menyimpan potret isi per satu paket di `order_items.komponen_paket`.
  Batal/kedaluwarsa mengembalikan stok isi menurut potret itu (`orderItemsToStockItems`), bukan isi
  paket saat ini.
- Stok paket tak bisa diedit: Kelola Stok, impor CSV, dan stok menipis melewati produk paket.
  Produk paket tak bisa diberi varian; produk yang dipakai sebagai isi (tanpa varian) juga tidak.

## Khusus Isi Paket (`products.khusus_paket`, keputusan pemilik 3 Nov 2026)

Sebagian isi paket tidak dijual satuan (mis. baskom, netpot, panduan sudah dihapus). SKU-nya tetap
didaftarkan supaya stok paket terhitung, tapi produknya **tidak tampil & tidak bisa dibeli
satuan**. Aturan tunggalnya di `src/lib/khusus-paket.ts` (`tampilDiToko`, `bisaDibeliSatuan`,
`syaratTayangSatuan`); migration `20261103130000_produk_khusus_paket.sql`.

| | `archived` | `khusus_paket` |
|---|---|---|
| Tampil di toko (katalog, cari, beranda, kategori, terlaris, `/produk/[id]` → 404, sitemap, JSON-LD) | tidak | tidak |
| Bisa dibeli satuan | tidak | tidak (API `/api/orders/create` + RPC) |
| Stok sebagai isi paket | **0** (paket ikut berhenti) | **dihitung normal** |
| OMS (daftar, Kelola Stok, CSV stok, stok menipis, PaketComposer, ekspor) | ada | ada, badge "Khusus Isi Paket" |

- Halaman paket: nama isi khusus tetap tampil **tanpa tautan**. Isi tanpa harga (≤ 0) → label
  "Hemat" disembunyikan; isi khusus yang sudah berharga ikut dihitung.
- Keranjang/checkout/mini cart/"baru dilihat" menerima produk khusus sebagai `archived: true` dari
  `/api/products/by-ids` (satu titik), sehingga tampil "tidak tersedia".
- **Ditayangkan satuan kapan saja**: OMS → Produk → Edit → lepas centang "Khusus isi paket". Server
  memeriksa `syaratTayangSatuan` (nama, harga jual ≥ Rp 100, deskripsi ≥ 20 karakter, berat); kurang →
  ditolak dengan daftar yang kurang (422 `SYARAT_TAYANG`), bukan tayang setengah jadi. Foto tak wajib
  (logo Infarm). Setelah tayang, produk masuk sitemap otomatis (revalidate `/sitemap.xml`).
- Paket tak bisa dijadikan khusus isi paket. Produk khusus tidak diarsipkan oleh impor.
- **Impor massal**: kolom opsional `khusus_paket` = `ya`. Cukup `sku_produk` + `berat_gram`; nama →
  SKU, kategori → ditebak dari awalan SKU (`categoryFromSku`; tak dikenal → Garden Tools + catatan), harga
  0, deskripsi kosong. Template: `scripts/templates/template-impor-khusus-paket.csv`.

## Tampilan

- **Halaman produk paket** (`/produk/<id paket>`): seksi "Isi Paket" di antara info harga dan
  Deskripsi Produk — foto, nama (+ varian), "× jumlah", tautan ke halaman isi (kecuali isi yang
  diarsipkan). Di bawahnya "Total harga satuan Rp X · Hemat Rp Y" bila Σ harga jual isi × jumlah
  (varian → harga varian) lebih mahal dari harga paket; tidak lebih mahal → baris hemat tak tampil.
  Komponen: `src/components/product/IsiPaket.tsx`; aturan: `susunIsiPaket` & `hitungHematPaket`.
  Produk biasa tak berubah dan tak menambah query.
- **OMS → Pesanan → Detail Pesanan** (juga dari pencarian cepat): di bawah baris paket ada daftar
  "Isi paket:" dari potret `komponen_paket`, jumlah = per paket × jumlah baris, dengan SKU — untuk
  mengemas di gudang. Nama/SKU di-resolve server (`resolveItemInfo` di `mock-db/orders.ts`,
  field `OrderItem.komponenLabels`); aturan: `barisKemasPaket`. Belum ada tampilan cetak/packing
  list terpisah di OMS.

## Urutan rilis

1. Jalankan `supabase/migrations/20261027120000_produk_paket.sql` di **Supabase PREVIEW**, cek kueri
   verifikasi di akhir berkas.
2. Uji di preview (daftar di bawah).
3. Jalankan migration yang sama di **PRODUKSI** sebelum PR di-merge. Migration aman dijalankan lebih
   dulu: aditif, tanda tangan RPC identik, dan tabel isi paket kosong sampai OMS dipakai.
4. Merge PR.

Kode juga aman bila migration belum jalan: tabel tak ada dibaca sebagai "tak ada paket", dan kolom
`komponen_paket` yang belum ada dibaca ulang tanpa kolom itu.

## Checklist uji manual (preview)

- [ ] OMS → Upload Produk → "Produk paket": cari isi, pilih varian untuk produk bervarian, isi jumlah.
      Stok paket tampil otomatis, "dibatasi oleh <SKU>" benar; "Berat 1 Paket" wajib diisi, jumlah berat
      isi tampil sebagai pembanding. Simpan berhasil.
- [ ] Isi kosong / jumlah 0 / produk bervarian tanpa varian / produk paket sebagai isi → ditolak.
- [ ] Katalog & halaman produk paket menampilkan stok turunan; isi diarsipkan → paket stok 0.
- [ ] Halaman produk paket: seksi "Isi Paket" benar (varian, jumlah, tautan), "Hemat" sesuai harga.
- [ ] Detail Pesanan OMS untuk pesanan paket ×2: "Isi paket:" menampilkan jumlah ×2 dan SKU isi.
- [ ] Checkout paket ×2: stok isi berkurang sesuai jumlah × 2 (Kelola Stok & riwayat mutasi),
      `order_items` satu baris dengan `komponen_paket` terisi, ongkir memakai berat paket.
- [ ] Checkout melebihi stok isi → "Stok produk <nama paket> tidak mencukupi".
- [ ] Batalkan pesanan (pembeli, OMS, kedaluwarsa) → stok isi kembali, riwayat mutasi tercatat.
- [ ] Ubah isi paket setelah ada pesanan, lalu batalkan pesanan lama → yang kembali isi LAMA.
- [ ] Ubah berat salah satu isi, atau ubah isi paket → berat paket TIDAK berubah.
- [ ] Edit Produk paket: ubah isi, log aktivitas mencatat selisih isi (label SKU).
- [ ] Kelola Stok & template CSV tak memuat paket; impor SKU paket ditolak dengan petunjuk.
- [ ] Tambah varian ke paket / ke produk isi tanpa varian → ditolak. Hapus produk/varian yang
      dipakai paket → ditolak dengan pesan "dipakai di paket".
