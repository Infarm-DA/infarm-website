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
- **Berat paket** (`products.berat`) = Σ berat isi × jumlah, dihitung & disimpan saat isi paket
  disimpan, dan dihitung ulang saat berat salah satu isinya diubah. Ada isi tanpa berat → berat paket
  kosong ("belum diisi").
- **Pesanan**: tetap SATU baris `order_items` untuk paket. `create_order_with_items` memotong stok
  isi di transaksi yang sama dan menyimpan potret isi per satu paket di `order_items.komponen_paket`.
  Batal/kedaluwarsa mengembalikan stok isi menurut potret itu (`orderItemsToStockItems`), bukan isi
  paket saat ini.
- Stok paket tak bisa diedit: Kelola Stok, impor CSV, dan stok menipis melewati produk paket.
  Produk paket tak bisa diberi varian; produk yang dipakai sebagai isi (tanpa varian) juga tidak.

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
      Stok & berat paket tampil otomatis, "dibatasi oleh <SKU>" benar. Simpan berhasil.
- [ ] Isi kosong / jumlah 0 / produk bervarian tanpa varian / produk paket sebagai isi → ditolak.
- [ ] Katalog & halaman produk paket menampilkan stok turunan; isi diarsipkan → paket stok 0.
- [ ] Halaman produk paket: seksi "Isi Paket" benar (varian, jumlah, tautan), "Hemat" sesuai harga.
- [ ] Detail Pesanan OMS untuk pesanan paket ×2: "Isi paket:" menampilkan jumlah ×2 dan SKU isi.
- [ ] Checkout paket ×2: stok isi berkurang sesuai jumlah × 2 (Kelola Stok & riwayat mutasi),
      `order_items` satu baris dengan `komponen_paket` terisi, ongkir memakai berat paket.
- [ ] Checkout melebihi stok isi → "Stok produk <nama paket> tidak mencukupi".
- [ ] Batalkan pesanan (pembeli, OMS, kedaluwarsa) → stok isi kembali, riwayat mutasi tercatat.
- [ ] Ubah isi paket setelah ada pesanan, lalu batalkan pesanan lama → yang kembali isi LAMA.
- [ ] Ubah berat salah satu isi → berat paket ikut berubah.
- [ ] Edit Produk paket: ubah isi, log aktivitas mencatat selisih isi (label SKU).
- [ ] Kelola Stok & template CSV tak memuat paket; impor SKU paket ditolak dengan petunjuk.
- [ ] Tambah varian ke paket / ke produk isi tanpa varian → ditolak. Hapus produk/varian yang
      dipakai paket → ditolak dengan pesan "dipakai di paket".
