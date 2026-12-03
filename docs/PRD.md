# PRD — Toko Online & OMS Infarm

| | |
|---|---|
| **Versi** | 0.1 (draf, menunggu masukan pemilik) |
| **Tanggal** | 6 November 2026 |
| **Pemilik dokumen** | `[KONFIRMASI]` |
| **Pasangan dokumen** | [SRS.md](SRS.md) (rincian perilaku sistem) |

> **Cara membaca draf ini.** Bagian yang berasal dari keputusan tercatat ditulis apa adanya. Tujuan
> bisnis dan angka target tidak tercatat di mana pun, jadi tidak saya karang: bagian itu ditandai
> `[KONFIRMASI]` dan dikumpulkan di [bagian 10](#10-pertanyaan-untuk-pemilik).

## 1. Ringkasan

Infarm menjual kebutuhan berkebun: benih, pupuk, media tanam, perlengkapan hidroponik, alat kebun,
pot, polybag, dan paket perawatan. Proyek ini membangun **toko online milik sendiri** yang bisa
dibeli tanpa akun, beserta **OMS** tempat tim mengelola produk, stok, pesanan, pengiriman, dan
pengembalian dana dalam satu sistem.

Janji di toko: *"Berkebun Jadi Mudah, Pasti Panen."*

## 2. Latar Belakang dan Masalah

| Masalah | Sumber | Dampak |
|---|---|---|
| Pesanan yang pindah ke chat WhatsApp tak tercatat di sistem | Keputusan 18 Sep 2026 memindahkan tombol WhatsApp ke footer | Penjualan dan data pembeli hilang dari catatan |
| Produk Infarm tersebar di marketplace dan toko mitra (AZKO, Trubus) | Banner beranda, data "terjual channel lain" | `[KONFIRMASI]` Disimpulkan: Infarm belum punya kanal langsung dengan data pembeli sendiri |
| Stok, pesanan, dan refund butuh dicatat rapi untuk tim Sales, Gudang, dan FAT | Deck per tim | Kerja manual dan selisih data |

`[KONFIRMASI]` Masalah bisnis terbesar yang ingin diselesaikan toko ini menurut pemilik.

## 3. Tujuan

Disimpulkan dari keputusan yang ada. Urutan dan targetnya perlu ditetapkan pemilik.

| # | Tujuan | Target |
|---|---|---|
| T1 | Punya kanal penjualan langsung yang berjalan sendiri dari pesan sampai kirim | `[KONFIRMASI]` |
| T2 | Pembeli bisa menyelesaikan belanja tanpa hambatan akun | `[KONFIRMASI]` |
| T3 | Setiap rupiah masuk dan keluar tercatat, tidak ada uang tanpa jejak | Nol pembayaran tak tercatat |
| T4 | Tim operasional bekerja dari satu sistem | `[KONFIRMASI]` |
| T5 | Bisa mengukur kanal promosi mana yang menghasilkan penjualan | `[KONFIRMASI]` |

**Bukan tujuan saat ini:** menggantikan marketplace, membangun akun pelanggan, program loyalitas, aplikasi seluler.

## 4. Pengguna

| Pengguna | Kebutuhan utama | Yang dipakai |
|---|---|---|
| **Pembeli** | Menemukan produk, tahu total biaya, bayar dengan mudah, tahu paketnya di mana | Toko, sering dari HP |
| **Tim Sales** | Mengelola produk, harga, paket, promo; menjawab pembeli; memproses batal dan refund | OMS, impor massal |
| **Tim Gudang** | Tahu apa yang dikemas dan kapan dijemput; menjaga stok | OMS, dashboard Mengantar |
| **Tim FAT** | Mencocokkan uang masuk, refund, saldo gateway dan kurir | OMS, ekspor CSV, dashboard gateway |
| **Pemilik / analis** | Membaca penjualan dan efektivitas promosi | Dashboard OMS, GA4, Meta |

`[KONFIRMASI]` Profil pembeli utama: petani, penghobi rumahan, atau reseller? Ini memengaruhi prioritas fitur.

## 5. Cakupan

### Termasuk
- Katalog, pencarian, keranjang, checkout tanpa akun
- Pembayaran online lewat gateway: QRIS, e-wallet (GoPay, ShopeePay, OVO, DANA), VA — tanpa kartu kredit (keputusan 2026-11-20)
- Pengiriman J&T dan Shopee Express lewat Mengantar, booking otomatis setelah bayar
- Lacak, batalkan, dan ulas pesanan tanpa akun
- Produk paket, combo, dan promo
- OMS: produk, stok, pesanan, refund, setelan, laporan performa
- Analitik GA4 dan Meta

### Tidak termasuk
Akun pelanggan, COD, direct debit, paylater, gerai retail, kurir selain J&T dan SPX, sinkron stok ke
marketplace, retur otomatis, email otomatis dari toko, antrean persetujuan pembatalan di OMS.

## 6. Alur Utama

**Pembeli**
1. Menemukan produk lewat beranda, kategori, pencarian, atau iklan.
2. Menambah ke keranjang, melihat progres promo dan tawaran combo.
3. Mengisi data dan alamat, memilih kurir, melihat total.
4. Membayar di halaman gateway dalam 24 jam.
5. Melacak di Pesanan Saya, melihat estimasi tiba.
6. Setelah diterima, memberi ulasan dalam 14 hari.

**Operasional**
1. Pembayaran masuk → status Lunas → kurir dibooking otomatis.
2. Gudang melihat kartu Penjemputan, mengemas, mencetak resi dari Mengantar.
3. Kurir menjemput → paket sampai → tanggal terima tercatat otomatis.
4. Bila batal setelah bayar → pesanan masuk Pengembalian Dana → admin mengembalikan dana.

## 7. Kebutuhan Produk

Prioritas di bawah adalah usulan untuk ditinjau. **P0** = wajib ada untuk berjualan, **P1** = penting, **P2** = sebaiknya ada.

| Kebutuhan | Prioritas | Rincian SRS | Status |
|---|---|---|---|
| Pembeli bisa menemukan dan melihat produk | P0 | KAT-* | ✅ |
| Belanja dan checkout tanpa akun | P0 | KRJ-*, CHK-* | ✅ |
| Harga yang ditagih selalu benar dan terlihat sebelum bayar | P0 | CHK-03 s.d. 07 | ✅ |
| Bayar online; pembayaran apa pun tak boleh hilang dari catatan | P0 | BYR-* | ✅ di sandbox |
| Kurir dibooking otomatis; kegagalan terlihat admin | P0 | KRM-01 s.d. 03 | ✅ di sandbox |
| Stok tidak oversell dan kembali saat batal | P0 | CHK-08, GDG-* | ✅ |
| Batal dan refund aman, tak ada dana terkirim dua kali | P0 | PSN-06, RFD-* | ✅ |
| OMS terkunci dan data pembeli terlindungi | P0 | AUT-01 s.d. 06, NFR-* | ✅ |
| Pembeli bisa melacak tanpa akun | P1 | PSN-01 s.d. 05 | ✅ |
| Paket, combo, dan promo beserta laporan performanya | P1 | PKT-*, CMB-*, PRM-* | ✅ |
| Impor massal produk, harga, stok | P1 | PRD-07, GDG-05 | ✅ |
| Analitik dan iklan | P1 | ANL-* | ✅ |
| Ulasan terverifikasi | P1 | ULS-* | ✅ |
| Halaman legal aktif dengan kontak asli | P1 | NFR-13 | 🟡 dinonaktifkan |
| Batas wewenang staff | P1 | AUT-07 | ⬜ |
| Peringatan saldo kurir, konfirmasi jemput, input resi manual | P2 | KRM-12, KRM-13, OPS-07 | ⬜ |
| Halaman kelola akun dan log aktivitas | P2 | AUT-08, AUT-09 | ⬜ |
| Transfer stok antar gudang | P2 | GDG-09 | ⬜ |

## 8. Ukuran Keberhasilan

Sumber datanya sudah tersedia. **Targetnya belum ada** dan perlu ditetapkan pemilik.

| Metrik | Sumber | Target |
|---|---|---|
| Pesanan Lunas dan omzet per bulan | Dashboard OMS | `[KONFIRMASI]` |
| Konversi kunjungan → pembelian | GA4 | `[KONFIRMASI]` |
| Rata-rata nilai pesanan | Dashboard OMS | `[KONFIRMASI]` |
| Porsi pesanan yang dibatalkan atau kedaluwarsa | Dashboard OMS | `[KONFIRMASI]` |
| Penjualan per kanal promosi | GA4 + UTM | `[KONFIRMASI]` |
| Biaya promo ÷ omzet | Performa Promo | `[KONFIRMASI]` |
| Waktu refund sampai selesai | OMS (`refund_at`) | `[KONFIRMASI]` |
| Booking kurir gagal | OMS | `[KONFIRMASI]` |
| Kecepatan katalog di HP | WebPageTest; terakhir 2,13 detik | `[KONFIRMASI]` |

## 9. Risiko dan Syarat Siap Launching

### Risiko

| Risiko | Penanganan sekarang |
|---|---|
| Pembayaran masuk setelah pesanan batal, karena batasan gateway | Otomatis masuk Pengembalian Dana; kasusnya diperkirakan jarang |
| Refund VA manual lebih lambat | CS meminta rekening; tagihan VA belum bayar ditutup saat batal |
| Satu orang memegang seluruh pengembangan | SRS, PRD, dan aturan kerja disimpan di repo |
| Angka klaim di beranda belum tentu berdasar | Butuh konfirmasi, lihat pertanyaan 6 |
| Kurir tetap datang bila penghapusan penjemputan gagal | Ditandai `CANCEL_FAILED` di OMS |

### Syarat siap launching (dari To-Do yang tercatat)
- [ ] Kunci production Midtrans dan Mengantar terpasang
- [ ] Uji satu pesanan asli di production sampai refund
- [ ] Data uji dibersihkan: pesanan, produk dummy, ulasan terkait
- [ ] Alamat pickup gudang asli terdaftar dan terpakai
- [ ] Foto dan stok produk lengkap; berat polybag dan netpot dikoreksi
- [ ] Halaman legal dinyalakan dengan kontak asli
- [ ] SOP penjemputan mendadak dan refund untuk tim
- [ ] Tautan UTM per kanal siap
- [ ] Monitor uptime terpasang

`[KONFIRMASI]` Tanggal target launching.

## 10. Pertanyaan untuk Pemilik

1. Apa masalah bisnis terbesar yang ingin diselesaikan toko ini?
2. Urutan tujuan T1–T5, dan target angkanya dalam 3–6 bulan pertama?
3. Siapa pembeli utama: petani, penghobi rumahan, atau reseller?
4. Kapan target launching, dan siapa pemilik dokumen ini?
5. Apa posisi toko terhadap marketplace: harga lebih murah, sama, atau khusus produk tertentu?
6. Beranda menyatakan "3,4 Juta+ Pembeli Puas", "4,9 Rating", "100% Produk Original", "Harga Lebih
   Murah", dan "Gratis Ongkir". Apa sumber dan syaratnya? Klaim yang tak bisa dibuktikan berisiko
   bagi kepercayaan pembeli, dan sebaiknya diperiksa sebelum beriklan.
7. Berapa lama janji refund ke pembeli?
8. Adakah kebutuhan yang belum tercatat di sini, misalnya pembeli grosir atau reseller?

## 11. Keputusan Produk yang Sudah Diambil

| Tanggal | Keputusan |
|---|---|
| 11 Agu 2026 | Sistem mendukung gudang cabang (multi-gudang) |
| 12 Agu 2026 | Halaman legal dinonaktifkan sementara |
| 31 Agu 2026 | Email wajib di checkout dan menjadi kunci layanan pesanan |
| 9 Sep 2026 | Persetujuan pembatalan pesanan ber-resi sementara lewat WhatsApp |
| 18 Sep 2026 | Tombol WhatsApp pindah ke footer agar pesanan tetap di toko |
| 18 Sep 2026 | Combo tayang satu arah, hanya di halaman produk utama |
| 9 Okt 2026 | Lacak, batal, dan ulas dilebur ke Pesanan Saya; tombol batal hanya di halaman detail |
| 13 Okt 2026 | Data pembeli disensor untuk staff; ekspor CSV tanpa data pembeli |
| 20 Okt 2026 | Operasional satu gudang; Gudang Jakarta nonaktif, kemampuan multi-gudang tetap ada |
| 21 Okt 2026 | Pindah ke Midtrans; metode bayar QRIS, e-wallet, kartu, VA |
| 26 Okt 2026 | Produk paket tanpa stok sendiri |
| 3 Nov 2026 | Produk khusus isi paket tak dijual satuan |
| 4 Nov 2026 | Berat paket diisi manual |
| 6 Nov 2026 | Estimasi tiba yang sudah lewat tetap ditampilkan |

## 12. Pemeliharaan

Perbarui saat tujuan, cakupan, atau prioritas berubah. Rincian perilaku sistem cukup di
[SRS.md](SRS.md), jangan digandakan di sini.
