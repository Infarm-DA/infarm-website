# SRS — Toko Online & OMS Infarm

| | |
|---|---|
| **Versi** | 0.1 (draf, menunggu tinjauan pemilik) |
| **Tanggal** | 6 November 2026 |
| **Dasar penyusunan** | Kode di master `4982512` + branch `feat/estimasi-tiba-lacak`, serta `docs/`, `CLAUDE.md`, `ROADMAP.md` |
| **Pasangan dokumen** | [PRD.md](PRD.md) (tujuan bisnis & cakupan produk) |

## 1. Pendahuluan

### 1.1 Tujuan
Dokumen ini menyatakan **apa yang harus dilakukan sistem**, supaya developer, QA, atau agent baru bisa
memahami, menguji, dan mengubahnya tanpa membaca seluruh kode. Alasan teknis dan riwayat keputusan
tetap ada di dokumen rincian yang dirujuk tiap bagian.

SRS ini **menggambarkan perilaku yang ada sekarang**, bukan kondisi ideal. Bug yang belum diketahui
bisa saja ikut tercatat sebagai perilaku. Bagian yang diragukan ditandai `[KONFIRMASI]` dan
dikumpulkan di [bagian 10](#10-butir-yang-perlu-dikonfirmasi).

### 1.2 Cakupan
Satu aplikasi Next.js dengan dua sisi:
- **Toko (storefront):** halaman publik untuk pembeli tanpa akun.
- **OMS (back office):** area `/oms/*` untuk admin dan staff.

Di luar cakupan: aplikasi seluler, akun pelanggan, sinkronisasi otomatis dengan marketplace.

### 1.3 Cara membaca status

| Tanda | Arti |
|---|---|
| ✅ | Ada di kode |
| 🟡 | Ada sebagian, atau belum terbukti di kondisi nyata |
| ⬜ | Belum ada |

Kata **wajib** berarti pelanggarannya dianggap bug. ID seperti `CHK-03` stabil: jangan dipakai ulang
walau kebutuhannya dihapus.

### 1.4 Istilah

| Istilah | Arti |
|---|---|
| Guest | Pembeli tanpa akun; dikenali dari email, telepon, atau nomor invoice |
| Produk paket | Baris produk tanpa stok sendiri, isinya produk lain (PKT-*) |
| Paket combo | Potongan harga untuk beberapa produk yang dibeli bersama (CMB-*) |
| Khusus isi paket | Produk yang tak dijual satuan, stoknya tetap dihitung untuk paket |
| Resi | Nomor pengiriman kurir (`orders.no_tracking`) |
| Stok efektif | Stok yang dihitung dari gudang aktif, bukan kolom stok lama |
| WIB | Zona waktu acuan seluruh tanggal bisnis (UTC+7) |

## 2. Gambaran Sistem

### 2.1 Aktor

| Aktor | Wewenang |
|---|---|
| Pembeli (guest) | Belanja, bayar, lacak, batalkan, dan mengulas pesanan sendiri |
| Admin | Akses penuh OMS, termasuk menulis stok dan setelan. Refund hanya bila akunnya berizin `boleh_refund` (tim FAT) |
| Staff | Melihat OMS dengan data pembeli tersensor; sebagian aksi tulis belum dikunci (AUT-07) |
| Cron | Tugas terjadwal: slot jemput, penutupan pesanan, sinkron tanggal terima |
| Payment gateway | Mengirim notifikasi status pembayaran dan refund |
| Mengantar | Layanan ongkir, booking kurir, pelacakan |

### 2.2 Komponen

| Komponen | Teknologi |
|---|---|
| Aplikasi | Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4 |
| Data | Supabase PostgreSQL (RLS aktif), Supabase Storage untuk foto |
| Hosting & cron | Vercel, region fungsi `syd1` (mengikuti lokasi database) |
| Pembayaran | Midtrans Snap (aktif lewat `PAYMENT_PROVIDER`), Xendit Payment Sessions (pesanan lama) |
| Logistik | Mengantar: J&T dan Shopee Express |
| Analitik | GA4, Meta Pixel + Conversions API |

Tiap lingkungan punya database sendiri (production dan preview).

### 2.3 Status pesanan

Dua kolom terpisah, dan keduanya wajib dibaca bersama:

| Kolom | Nilai DB ↔ label |
|---|---|
| `status_pembayaran` | `PENDING` Menunggu · `PAID` Lunas · `FAILED` Gagal |
| `order_status` | `PENDING` Menunggu Pembayaran · `PROCESSING` Diproses · `SHIPPED` Dikirim · `COMPLETED` Selesai · `CANCELLED` Dibatalkan |
| `refund_status` | `PERLU_REFUND` · `SEDANG_DIPROSES` · `SUDAH_REFUND` · `TIDAK_PERLU` · kosong |
| `shipment_status` | kosong · `BOOKING` · `BOOKED` · `DEFERRED` · `FAILED` · `CANCELLED` · `CANCEL_FAILED` |

```
Dibuat (stok dipotong) ──bayar──▶ Lunas + Diproses ──booking──▶ ber-resi ──▶ Dikirim ──▶ Selesai
      │                                  │
      │ lewat tenggat / dibatalkan       │ dibatalkan
      ▼                                  ▼
 Dibatalkan, stok kembali       Dibatalkan, stok kembali, PERLU_REFUND ──▶ SUDAH_REFUND
```

Kombinasi **Lunas + Dibatalkan** sah dan berarti uang sudah diterima untuk pesanan batal, sehingga
wajib dikembalikan.

**Dibatalkan adalah status akhir** (`lib/order-status-machine.ts`: `Dibatalkan: []`) — admin pun tak
bisa menghidupkannya kembali. Pembatalan sudah mengembalikan stok, melepas kuota promo, menutup
tagihan gateway, dan menghapus penjemputan kurir; dan Midtrans menolak `order_id` yang pernah dipakai,
jadi melanjutkan pembelian WAJIB lewat pesanan baru dengan nomor invoice baru (keputusan pemilik
19 Nov 2026, sejalan dengan praktik marketplace). Ide pendukung: tombol "Beli Lagi" (Notion Ideas).

## 3. Kebutuhan Fungsional: Toko

### 3.1 Katalog dan produk — rincian: [storefront-pages.md](storefront-pages.md)

| ID | Kebutuhan | Status |
|---|---|---|
| KAT-01 | Beranda menampilkan hero, keunggulan, kategori, banner mitra, dan katalog terlaris (16 kartu di mobile / 20 di desktop, sisanya lewat tombol Tampilkan Lebih Banyak) | ✅ |
| KAT-02 | Katalog `/products` hanya memuat produk OMS yang boleh tampil; filter kategori (banyak pilihan) dan rentang harga; urutan terbaru, harga terendah, harga tertinggi | ✅ |
| KAT-03 | Katalog menampilkan 20 kartu per "Muat lebih banyak" | ✅ |
| KAT-04 | Pencarian di header: saran maksimal 8 produk, klik saran membuka detail produk; Enter, ikon cari, atau "Lihat semua hasil" membuka `/products?q=<kata>` berisi semua produk yang cocok, urut paling sesuai, bisa digabung dengan filter dan urutan harga; tanpa hasil → pesan beserta pilihan kategori. Semua kata wajib cocok tetapi urutannya bebas ("pupuk cair" → "Pupuk Organik Cair"), padanan kata dari `lib/search-synonyms.ts` ikut dicari ("cabe" → "cabai"), dan salah ketik diperbaiki hanya bila hasilnya nol, dengan keterangan "Menampilkan hasil untuk …" | 🟡 belum merge |
| KAT-05 | Kategori (nama tampilan sejak 3 Des 2026): Paket Berkebun, Media Tanam, Nutrisi, Alat Berkebun, Hidroponik, Planter Bag, Benih Premium, Pot Tanaman. Slug di DB & URL tetap (`paket`, `media-tanam`, `fertilizer`, `garden-tools`, `hidroponik`, `bag`, `benih-bca`, `pot`); pencarian header juga mencocokkan nama tampilan | ✅ |
| KAT-06 | Detail produk: galeri foto dengan panah di desktop dan geser di layar sentuh, harga coret bila harga asli lebih tinggi, deskripsi terlipat 5 baris, rating ("Belum ada ulasan" bila kosong), jumlah terjual | ✅ |
| KAT-07 | Produk diarsipkan atau khusus isi paket wajib tidak tampil di toko, sitemap, dan data terstruktur; halamannya membalas 404 | ✅ |
| KAT-08 | Produk tanpa foto tampil dengan logo Infarm | ✅ |
| KAT-09 | Riwayat "Dilihat Sebelumnya" maksimal 10 produk di browser pembeli, tampil di keranjang maksimal 6 | ✅ |
| KAT-10 | Sitemap, robots, dan metadata SEO tersedia | ✅ |
| KAT-10a | Alamat produk berbentuk `/produk/<nama>-<id>`; produk dicari dari id, alamat lama `/produk/<id>` dialihkan 301 dengan query string tetap terbawa, dan nama yang keliru dialihkan 308 ke alamat resmi | ✅ |
| KAT-11 | Angka "terjual" di kartu beranda, kartu katalog `/products`, dan detail produk = penjualan website + penjualan nyata channel lain per SKU dari `src/data/terjual-channel-lain.json` (diisi dari CSV tim sales lewat `scripts/impor-terjual.mjs`), hanya bila saklar `tampilkan` nyala. SKU varian dijumlahkan ke produk induknya. Urutan Katalog Terlaris dan laporan OMS tetap angka website saja (panduan: docs/terjual-channel-lain.md) | 🟡 belum merge (PR #107) |

### 3.2 Keranjang

| ID | Kebutuhan | Status |
|---|---|---|
| KRJ-01 | Keranjang tersimpan di cookie browser tanpa akun, hanya berisi ID produk, jumlah, harga, dan ID combo | ✅ |
| KRJ-02 | Klik "+ Keranjang" pertama mengisi sampai `min_order_qty`, klik berikutnya +1 (bukan kelipatan); tombol kurangi berhenti di batas itu | ✅ |
| KRJ-03 | Mini cart di desktop dan halaman `/keranjang` selalu menampilkan isi yang sama | ✅ |
| KRJ-04 | Keranjang menampilkan progres promo aktif dan rekomendasi combo yang relevan | ✅ |
| KRJ-05 | Tombol checkout di `/keranjang` dan mini cart terkunci bila subtotal barang di bawah minimum belanja, stok kurang, atau isi paket sudah berubah, dengan pesan alasannya | ✅ |
| KRJ-06 | Setiap aksi menuju checkout wajib menyimpan item terpilih ke cookie `infarm_checkout` | ✅ |

### 3.3 Checkout — rincian: [checkout-flow.md](checkout-flow.md)

| ID | Kebutuhan | Status |
|---|---|---|
| CHK-01 | Wajib diisi: nama (≥3 karakter), telepon (awalan 08, 10–12 digit), email, alamat (≥10 karakter), wilayah dari pencarian Mengantar, kurir. Telepon & email juga diwajibkan ulang di server: tanpa salah satunya `orders/create` menolak 422 (`PHONE_REQUIRED` / `EMAIL_REQUIRED`), sehingga tak ada pesanan baru yang tak bisa ditemukan pemiliknya (audit U9, 13 Nov) | ✅ |
| CHK-02 | Email dinormalisasi ke huruf kecil; domain yang pasti tak bisa menerima surat ditolak, dan bila pengecekan DNS ragu maka diloloskan | ✅ |
| CHK-03 | Harga, ongkir, diskon, dan berat wajib dihitung ulang di server; nilai kiriman browser tak dipercaya | ✅ |
| CHK-04 | Diskon kiriman browser ditolak 422 `DISCOUNT_NOT_ACCEPTED` | ✅ |
| CHK-05 | Harga berubah sejak halaman dibuka → 409 `PRICE_CHANGED`, pesanan tak dibuat, pembeli melihat harga lama → baru dan menekan bayar lagi | ✅ |
| CHK-06 | Ongkir berubah → 409 `SHIPPING_CHANGED` / `SHIPPING_MISMATCH`; kuota promo habis → 409 `PROMO_QUOTA_EXHAUSTED` | ✅ |
| CHK-07 | Minimum per produk dan minimum belanja dicek di server sebelum pesanan dibuat (`MIN_ORDER_QTY`, `MIN_ORDER_AMOUNT`); dasar perbandingannya subtotal barang tanpa ongkir | ✅ |
| CHK-08 | Pembuatan pesanan atomik: `orders`, `order_items`, dan pemotongan stok dalam satu transaksi; stok kurang → seluruhnya batal | ✅ |
| CHK-09 | Nomor invoice `INV-YYYYMMDD-XXXXXXXX` (8 karakter acak base32, 40 bit) | ✅ |
| CHK-10 | Harga tiap item disimpan sebagai potret saat beli | ✅ |
| CHK-11 | Kurir ditawarkan hanya J&T dan Shopee Express, disaring di server, satu baris termurah per kurir, dan yang termurah terpilih otomatis | ✅ |
| CHK-12 | Berat kirim = Σ berat × jumlah termasuk hadiah promo, minimum 1 kg; berat kosong memakai cadangan 1 kg per pcs | ✅ |
| CHK-13 | Gudang pesanan mengikuti kurir pilihan, lalu diverifikasi ulang (aktif, stok cukup); gagal → opsi termurah berikutnya; tak ada gudang berstok cukup → ditolak. Produk tanpa baris stok gudang dihitung stok 0, tidak jatuh ke kolom stok lama (audit U6) | 🟡 belum merge |
| CHK-14 | Satu isi pesanan menghasilkan paling banyak satu pesanan walau respons pembuatan pesanan hilang atau tombol bayar ditekan berulang: checkout mengirim kunci idempotensi per isi pesanan; kunci yang sudah berinvoice dijawab invoice yang sama (200), kunci sama dengan isi berbeda ditolak 422, klaim yang masih berjalan dijawab 409. Kunci dilepas bila pesanan gagal dibuat (audit U3) | ✅ |
| CHK-15 | Batas isi pesanan di server: jumlah per barang bilangan bulat 1–9.999, maks. 100 jenis barang, nama ≤ 100 karakter, alamat ≤ 500, wilayah ≤ 100, kode pos ≤ 10; pelanggaran ditolak 422 `PAYLOAD_LIMIT` dengan pesan jelas (audit U8) | 🟡 belum merge |

### 3.4 Pembayaran

| ID | Kebutuhan | Status |
|---|---|---|
| BYR-01 | Tagihan dibuat setelah pesanan tersimpan; gagal menerbitkan tagihan tak menghapus pesanan, dan pembeli bisa mencoba lagi. Termasuk koneksi putus: pembeli diarahkan ke halaman pesanannya (tombol bayar ulang), bukan kembali ke tombol bayar di checkout | ✅ |
| BYR-02 | Pembeli memilih metode di halaman gateway. Metode (keputusan 2026-11-20): QRIS, GoPay, ShopeePay, OVO, DANA, VA (BCA, BNI, BRI, Mandiri, Permata, CIMB, BSI, SeaBank; BSI & SeaBank 2026-11-23) — tanpa kartu kredit. Status per deployment terlihat di OMS → Pengaturan → Koneksi (OPS-13) | ✅ |
| BYR-15 | Webhook Xendit dipensiunkan permanen: `POST /api/webhooks/xendit` selalu membalas 410 `XENDIT_RETIRED` tanpa membaca body, walau env Xendit terpasang lagi (SEC-057). Bila Xendit dipakai lagi, webhook wajib dibangun ulang dengan membaca ulang status sesi dari API Xendit | 🟡 belum merge |
| BYR-14 | Setelah bayar, pembeli dipulangkan ke halaman sukses toko — termasuk pembeli HP yang membayar di aplikasi GoPay/ShopeePay (Snap mengirim `gopay.enable_callback` + `callback_url` dan `shopeepay.callback_url` = URL halaman sukses, sama dengan `callbacks.finish`) | 🟡 belum merge |
| BYR-17 | Objek callback dompet Snap (`gopay`, `shopeepay`) hanya dikirim bila metodenya ada di `MIDTRANS_ENABLED_PAYMENTS` (atau env kosong). Midtrans menolak SELURUH tagihan bila callback dikirim untuk metode yang tak diaktifkan — terjadi di uji beli asli production 1 Des 2026 (daftar production belum memuat ShopeePay) | ✅ |
| BYR-03 | Tenggat bayar 24 jam sejak tagihan dibuat | ✅ |
| BYR-04 | Satu pesanan satu tagihan; menekan bayar lagi memakai tagihan yang masih hidup | ✅ |
| BYR-13 | Penerbitan tagihan dikunci per pesanan (`orders.invoice_claimed_at`, basi 60 dtk): dari dua permintaan bayar serentak hanya satu yang menerbitkan, yang lain menunggu ±7 dtk lalu memakai tagihan pemenang (atau 409 `INVOICE_IN_PROGRESS`). Tanpa migration → tanpa kunci (perilaku lama) (audit U11) | 🟡 belum merge |
| BYR-05 | Status Lunas hanya berasal dari notifikasi gateway yang terverifikasi (Midtrans: `signature_key` lalu Get Status; Xendit: token), dengan nominal ≥ total pesanan | ✅ |
| BYR-06 | Perpindahan ke Lunas hanya dimenangkan satu notifikasi; booking kurir dan event pembelian berjalan sekali | ✅ |
| BYR-07 | Halaman sukses membaca status dari database, bukan parameter URL; menampilkan Lunas, Menunggu (+ tombol bayar), atau Dibatalkan | ✅ |
| BYR-08 | Pembayaran yang masuk setelah pesanan dibatalkan wajib dicatat Lunas + `PERLU_REFUND`, tanpa menghidupkan pesanan, tanpa booking, tanpa event pembelian | ✅ |
| BYR-09 | Cron membaca status gateway sebelum menutup pesanan: yang sudah Settlement ditandai Lunas, status tak terbaca dilewati | ✅ |
| BYR-12 | Cron merapikan status bayar pesanan batal yang masih Menunggu menjadi Gagal hanya bila saat ditulis masih Dibatalkan dan masih Menunggu; pembayaran yang tercatat di sela pemeriksaan tak boleh tertimpa (ID semula tertulis ganda sebagai BYR-11) | ✅ |
| BYR-10 | Kunci sandbox dipakai di preview; kunci production diblokir di luar deployment production | ✅ |
| BYR-11 | Penutupan pesanan kedaluwarsa hanya berlaku bila pesanan belum Lunas dan belum Dibatalkan saat ditulis; stok dan kuota promo kembali sekali walau pemicunya serentak | ✅ |
| BYR-16 | Setiap perpindahan ke Lunas (termasuk BYR-08 dan BYR-09) wajib mencatat tanggal lunas di `orders.paid_at`: `settlement_time` Midtrans (WIB) bila ada, selain itu waktu server. Hanya perpindahan pertama yang menulisnya. Pesanan yang lunas sebelum kolom ada dibiarkan kosong, tidak diisi dari `created_at`. Tanpa migration → status Lunas tetap tersimpan tanpa tanggal. Untuk laporan bulanan dan rekonsiliasi tim FAT | 🟡 belum merge |

**Batasan gateway yang harus diterima sistem:**
- Halaman Snap tak bisa dimatikan lewat API, dan penutupan hanya berlaku untuk transaksi yang metodenya sudah dipilih.
- Tagihan DANA tak bisa ditutup lewat API, dan mati sendiri sekitar 15 menit.
- Karena itu pembayaran setelah batal tetap mungkin terjadi, dan BYR-08 yang menjadi jaring pengamannya.

### 3.5 Layanan pesanan guest

| ID | Kebutuhan | Status |
|---|---|---|
| PSN-01 | `/pesanan-saya`: cari dengan email, tab Aktif dan Selesai, cookie email mengisi pencarian otomatis | ✅ |
| PSN-02 | Pesanan tanpa email hanya bisa dicari dengan nomor invoice di `/track` | ✅ |
| PSN-03 | `/track?order=`: status, produk, tahapan pengiriman, riwayat kurir, alamat; nama, telepon, dan jalan wajib disamarkan karena halaman ini tanpa verifikasi kepemilikan | ✅ |
| PSN-14 | Kotak nomor resi di Detail Pelacakan `/track` (juga setelah riwayat kurir masuk) dengan tombol Salin dan **Cek Resi di <kurir>**, yang membuka situs J&T atau SPX di tab baru dengan nomor resi sudah terisi (J&T meminta 4 digit terakhir no. HP). Kotak tak tampil bila belum ada resi atau pesanan dibatalkan; tombol Cek Resi tak tampil bila kurir tak dikenal | 🟡 belum merge |
| PSN-04 | Estimasi tiba tampil di halaman sukses dan `/track` dengan satu rumus: tanggal jemput 17.00 WIB + estimasi Mengantar. Di `/track` hanya untuk pesanan Lunas yang belum sampai; bila hari terakhirnya sudah lewat (WIB), tanggal diganti "Pengiriman lebih lama dari perkiraan" (keputusan pemilik 8 Des 2026, menggantikan 6 Nov) | ✅ |
| PSN-05 | Tombol bayar tampil di `/track` selama pesanan belum lunas dan belum batal | ✅ |
| PSN-06 | Pembatalan mandiri mengikuti tabel di bawah, satu aturan untuk semua jalur | ✅ |
| PSN-07 | Pembatalan di `/track` wajib memasukkan email dan telepon pesanan; telepon tak pernah terisi otomatis, dan server memverifikasi ulang | ✅ |
| PSN-08 | Tautan pembatalan bertoken HMAC berlaku 7 hari | ✅ |
| PSN-09 | Tautan pembatalan disembunyikan di halaman sukses untuk pesanan yang sudah batal | ✅ |
| PSN-11 | `/track?order=` dibatasi lajunya dengan ember yang sama dengan `GET /api/orders/get` (30 / 15 mnt per IP; 10 nomor TIDAK ditemukan / 15 mnt per IP). Lewat batas → pesan "Terlalu banyak percobaan", tanpa membaca database (SEC-067) | ✅ |
| PSN-10 | Tombol "Batalkan Pesanan" di halaman sukses hanya untuk browser pembuat pesanan: `orders/create` menitipkan tiket (cookie httpOnly `infarm_order_owner`, SameSite=Lax, 7 hari, maks. 5 pesanan) berisi token pembatalan bertanda tangan. Pengunjung tanpa tiket (orang lain yang tahu nomor invoice, perangkat/browser lain) diarahkan ke `/track` yang meminta email + telepon (SEC-063) | ✅ |
| PSN-12 | Bagian bawah menu samping (MenuDrawer) memuat "Lacak Pesanan" (`/pesanan-saya?tab=aktif`, badge merah = pesanan aktif) dan "Ulas Pesanan" (`/pesanan-saya?tab=ulas`: semua pesanan yang boleh diulas dan masih punya produk belum diulas, termasuk pesanan Dikirim yang paketnya sudah diterima (`delivered_at`), tanpa tab; badge merah = jumlahnya). Ada pesanan siap diulas → titik merah di tombol menu. Angka = estimasi di cookie (`infarm_active_orders`, `infarm_review_pending`), disegarkan dari `track-by-email` paling sering 30 menit sekali per perangkat ber-cookie `infarm_email` dan setiap `/pesanan-saya` dimuat (saran tim Sales 2 Des 2026) | ✅ |
| PSN-13 | Pesanan Diproses/Dikirim yang `delivered_at`-nya terisi tampil berlabel **Tiba** (label tampilan, bukan status DB): kartu Pesanan Saya ("Paket sudah tiba · tanggal"), badge `/track` (tahap Sampai Tujuan juga tercapai dari `delivered_at`), dan penanda di tabel Pesanan OMS. Status tetap Dikirim sampai admin menandai Selesai (`lib/order-arrival.ts`, keputusan pemilik 3 Des 2026) | ✅ |

| Keadaan pesanan | Hasil |
|---|---|
| Belum bayar, atau Diproses tanpa resi | Boleh batal sendiri; stok kembali; bila sudah Lunas ditandai `PERLU_REFUND` |
| Diproses dengan resi | Tidak bisa sendiri; diarahkan ke WhatsApp CS |
| Dikirim atau Selesai | Ditolak |
| Sudah Dibatalkan | Ditolak |

Garis batasnya adalah **resi**, bukan `order_status`, karena resi bisa terbit jauh sebelum status berpindah ke Dikirim.

### 3.6 Ulasan

| ID | Kebutuhan | Status |
|---|---|---|
| ULS-01 | Hanya produk dari pesanan yang sudah diterima yang bisa diulas: `delivered_at` terisi, atau status Selesai bila `delivered_at` kosong | ✅ |
| ULS-02 | Jendela ulasan 14 hari sejak diterima; menandai Selesai tak membuka lagi jendela yang sudah tutup | ✅ |
| ULS-03 | Satu ulasan per produk per pesanan | ✅ |
| ULS-04 | Nama penulis diisi server dari pesanan, bukan dari input | ✅ |
| ULS-05 | Ulasan dari pesanan mendapat badge "Pembeli Terverifikasi" | ✅ |

## 4. Kebutuhan Fungsional: Pengiriman — rincian: [checkout-flow.md](checkout-flow.md)

| ID | Kebutuhan | Status |
|---|---|---|
| KRM-01 | Booking kurir otomatis setelah Lunas | ✅ |
| KRM-02 | Kegagalan booking wajib ditandai `FAILED` beserta alasannya dan tampil di OMS; pesanan tetap ada | ✅ |
| KRM-03 | Booking idempoten: resi terbit tak pernah diganti, booking ganda dicegah | ✅ |
| KRM-14 | POST /order mengirim header `idempotencyKey` = invoice (+ `-u<n>`): booking ulang setelah timeout/5xx memakai kunci yang sama sehingga Mengantar mengembalikan order lama, bukan menerbitkan resi kedua. Nomor percobaan (`orders.shipment_attempt`) hanya naik setelah penolakan pasti (4xx, kurir menolak). Terbukti di sandbox 10 Nov 2026: booking ulang mengembalikan resi yang sama | ✅ |
| KRM-15 | Booking yang terputus di tengah (fungsi mati setelah Lunas) bisa dilanjutkan: webhook & cron jemput diberi batas durasi 60 dtk; kunci `BOOKING` dicap waktu (`orders.shipment_booking_started_at`) dan dianggap basi setelah 10 menit; notifikasi gateway yang dikirim ulang untuk pesanan Lunas tanpa resi (booking belum dimulai atau kunci basi) melanjutkan booking; tombol Booking ulang terbuka untuk kunci basi. Aman dari resi ganda karena kunci idempotensi KRM-14 tetap sama. Tanpa migration → kunci lama tanpa masa berlaku (audit U5) | 🟡 belum merge |
| KRM-04 | Tanggal jemput: Minggu dan hari libur admin dilewati; lewat cutoff → hari kerja berikutnya. Bawaan jemput 17.00, cutoff 15.00 | ✅ |
| KRM-05 | Jam jemput dan cutoff bisa diatur per ekspedisi dan per tanggal; jemput 09–18, cutoff ≥ 06.00 dan ≤ jemput − 2 jam | ✅ |
| KRM-06 | Mengantar hanya menerima jemput H+0 sampai H+2; bila lebih jauh, booking ditunda (`DEFERRED`) dan dijalankan cron saat masuk jendela | ✅ |
| KRM-07 | Admin membatalkan pesanan ber-resi → status ditulis dulu, lalu penjemputan dihapus di Mengantar; gagal menghapus → `CANCEL_FAILED`, pembatalan tetap berlaku | ✅ |
| KRM-08 | Kartu Penjemputan kurir di OMS menampilkan jadwal hari ini per gudang × kurir; jadwal terlewat memicu notifikasi | ✅ |
| KRM-20 | Penjemputan gagal (riwayat kurir "Pesanan gagal di-pick up…", "Penundaan Penjemputan", PICKUP FAILED) dicatat ke `orders.pickup_failed_at` dan langsung memicu notifikasi lonceng OMS "Paket gagal dijemput kurir" (`?masalah=gagal_pickup`) selama pesanan masih Diproses; hilang sendiri saat kurir memindai paket (Dikirim) atau pesanan dibatalkan. Webhook Mengantar tak mengirim status khusus gagal pickup, jadi webhook `PENDING PICKUP` untuk pesanan Diproses membaca riwayat pelacakan (GET, tanpa cache); sinkron halaman Pesanan OMS ikut menandai sebagai jaring pengaman. Di /track barisnya berlabel "Penjemputan gagal" dengan ikon peringatan. Permintaan tim sales 2 Des 2026 | 🟡 belum merge |
| KRM-21 | Bukti pengiriman (foto/video kurir) tampil di modal Detail Pesanan OMS untuk pesanan yang sudah diterima, **khusus peran admin** (foto memuat GPS & alamat lengkap; staff melihat keterangan "khusus admin"). Diambil SEGAR dari Mengantar `GET /order?order_id=` (`proofHistory[]` semua kurir + `history[].proofUrl`) lewat `GET /api/oms/orders/delivery-proof`, cache 10 mnt; tautan (server kurir, bertanda tangan, kedaluwarsa) tak disimpan, tanpa kolom baru — pesanan lama ikut (ORDER_ID tersimpan sejak booking, cadangan lewat resi). Hanya URL https yang ditampilkan (isian contoh sandbox `url.jpeg` dibuang). Tidak tampil di /track maupun /pesanan-saya | 🟡 belum merge |
| KRM-22 | Saldo Mengantar kurang saat booking (jawaban `success:true`, `isPaid:false`, tanpa `cnote_no`) dicatat sebagai `unpaid-balance` (bukan `no-awb`) beserta `ORDER_ID`/`_id`/`batch_id` Mengantar; kunci idempotensi tetap. OMS menampilkan "Saldo Mengantar kurang" + langkah, lonceng memakai jenis masalah sendiri `saldo_mengantar_kurang`, Booking ulang diblokir. Tombol admin "Bayar & terbitkan resi" membayar pesanan itu lewat `POST /order/pay-unpaid` (batch_id tersimpan; berbayar, dikonfirmasi, tak pernah membuat pesanan baru, batch lunas dilewati) lalu mencatat resinya; cadangan "Cek resi di Mengantar" membaca `GET /order?order_id=` (gratis). Tanggal & slot jemput dari booking awal dipertahankan sehingga paket tetap terhitung di kartu Penjemputan. Admin tak perlu membuka dashboard Mengantar (MGT-91, 3–4 Des 2026) | 🟡 belum merge |
| KRM-09 | Tanggal terima (`delivered_at`) dikunci dari kurir lewat cron harian dan saat `/track` dibuka. Scan hub J&T "Diterima Oleh DC_…/SUB_GATEWAY" (penerima berkode garis bawah) bukan bukti terima — dianggap Dikirim (PR #149) | ✅ |
| KRM-18 | Webhook `POST /api/webhooks/mengantar`: tanda tangan HMAC `x-signature` atas `{x-timestamp}.{isi mentah}` wajib sah dan `x-timestamp` ≤ 5 menit (selain itu 401, tak menulis apa pun). Status kurir memakai aturan yang sama dengan sinkron OMS (`lib/courier-status-sync.ts`): DELIVERED → tanggal terima + Dikirim, PICKED UP/ON DELIVERY → Dikirim, tak pernah otomatis Selesai, pembatalan kurir hanya dicatat. UNDELIVERED tak pernah dianggap diterima. Kiriman sah yang tak relevan dijawab 200. Sinkron OMS & cron tetap jaring pengaman. Tabel Pesanan OMS membaca ulang status/pembayaran/resi dari DB (`POST /api/oms/orders/statuses`) tiap 90 dtk selama tab terlihat dan saat admin kembali ke tab (jeda min. 10 dtk), sehingga perubahan dari webhook tampil tanpa refresh; API kurir hanya ditanya sekali saat halaman dibuka. Uji sandbox 30 Nov: ON DELIVERY → Dikirim, DELIVERED → tanggal terima, keduanya HTTP 200 | 🟡 belum merge |
| KRM-19 | Cek ongkir ke Mengantar menunggu maks. 25 dtk per percobaan, 2 percobaan per origin (`lib/warehouse-shipping.ts`); route `shipping/options` & `orders/create` ber-maxDuration 60 dtk, browser menunggu maks. 65 dtk lalu menawarkan coba lagi. Dinaikkan dari 8 dtk pada 1 Des 2026 karena Mengantar menjawab ±20 dtk sehingga semua checkout gagal memuat ongkir. Tarif sukses disimpan 10 menit | ✅ |
| KRM-10 | Booking dan pembatalan Shopee Express berjalan di kondisi nyata | 🟡 `[KONFIRMASI]` |
| KRM-11 | Ongkir yang dikutip sama dengan yang ditagih: alamat pickup per gudang | 🟡 |
| KRM-16 | Ongkir yang ditagih ke pembeli = `estimatedPrice` (tarif normal); saldo Mengantar dipotong `estimatedSpecialPrice` (uji sandbox 26 Nov 2026: kutipan 22.600 vs potongan 15.820; diverifikasi ekspor CSV Mengantar 27 Nov: `Shipping Fee` = tarif normal, `Shipping Discount` tepat 30%, `Estimated Pricing` = yang dipotong), selisihnya pendapatan toko. `estimatedPrice` kosong → `estimatedSpecialPrice` | ✅ |
| KRM-17 | Booking mengirim `customProducts` (satu baris per produk: SKU — atau nama + varian bila SKU kosong, sejak 1 Des 2026 — jumlah, berat; Deskripsi Paket `parcelContent` berisi "JumlahX SKU" dipisah koma, mis. `2x NT-POC-BUAH500, 1x NT-PKT-CABE`, karena label standar Mengantar hanya mencetak kolom itu, bukan tabel produk; tanpa SKU → nama produk; maks. 100 karakter) agar tabel produk tercetak di label resi; `quantity` = Σ qty, `weight` = Σ qty × berat = berat yang dikutip ke pembeli (selisih dititipkan ke satu baris, tak pernah melebihi). Tak bisa disusun aman → booking tanpa `customProducts`, `quantity` 1. Belum terbukti: booking diterima dan ongkir tak berubah saat `quantity > 1` (uji sandbox preview PR #143) | 🟡 belum merge |
| KRM-12 | Konfirmasi kurir benar-benar mengambil paket (`picked_up_at`) | ⬜ |
| KRM-13 | Peringatan saldo Mengantar menipis | ⬜ |

## 5. Kebutuhan Fungsional: OMS

### 5.1 Autentikasi dan peran — rincian: `CLAUDE.md` → "Auth Guard OMS"

| ID | Kebutuhan | Status |
|---|---|---|
| AUT-01 | Login ke tabel `admin_users` (scrypt), sesi di cookie httpOnly bertanda tangan HMAC, 12 jam atau 30 hari dengan "Ingat Saya" | ✅ |
| AUT-10 | Form login OMS bisa disimpan & diisi otomatis oleh pengelola sandi browser (`name` + `autoComplete="username"`/`"current-password"`); dengan "Ingat Saya", email terakhir terisi lagi setelah Keluar (localStorage, hanya email — kata sandi tak pernah disimpan aplikasi) | 🟡 belum merge |
| AUT-02 | Halaman `/oms/dashboard/*` dijaga `proxy.ts`; tiap endpoint OMS wajib menjaga dirinya sendiri (`requireAdmin`) | ✅ |
| AUT-03 | Peran dibaca ulang dari database tiap permintaan, tidak disimpan di cookie | ✅ |
| AUT-11 | Sesi hanya berlaku selama akunnya masih ada dan `is_active = true`: `proxy.ts` (halaman) dan `requireAdmin`/`requireAdminRole` (API) membaca status akun dari database tiap permintaan, jadi menonaktifkan akun langsung memutus sesinya tanpa merotasi `OMS_SESSION_SECRET`. Database tak terbaca → ditolak (SEC-064) | 🟡 belum merge |
| AUT-04 | Permintaan lintas situs ditolak 403 `CROSS_SITE_DENIED` | ✅ |
| AUT-05 | Data pembeli wajib disamarkan di server untuk peran selain admin; identitas tak terbaca diperlakukan sebagai staff | ✅ |
| AUT-06 | Stok dan setelan hanya untuk peran admin. Refund (gateway maupun Catat pengembalian / Tidak perlu dikembalikan) hanya untuk akun berizin `admin_users.boleh_refund` = tim FAT; akun lain melihat tombol pudar dan server menolak 403 `FORBIDDEN_REFUND` | 🟡 belum merge |
| AUT-07 | Aksi tulis lain (produk, varian, combo, promo, gudang, status pesanan, ulasan) dikunci untuk staff | ⬜ menunggu keputusan |
| AUT-08 | Halaman kelola akun; saat ini akun dibuat lewat SQL | ⬜ |
| AUT-09 | Aksi admin tercatat di `admin_activity_log` dan dibaca lewat SQL | 🟡 belum ada halaman |

### 5.2 Produk — rincian: [oms-dashboard.md](oms-dashboard.md)

| ID | Kebutuhan | Status |
|---|---|---|
| PRD-01 | Validasi di form dan server: SKU `A-Z0-9-` unik, nama 3–200, deskripsi 20–2000, harga 100–99.999.999, berat 1–1.000.000 g | ✅ |
| PRD-02 | Foto 1–12, ≤ 2 MB per berkas, jpg/png/webp; isi berkas dicek magic bytes; disimpan di Storage, bukan base64 | ✅ |
| PRD-09 | Form Tambah/Edit Produk mengecilkan foto di browser (sisi terpanjang ≤ 1600 px, WebP) sebelum dikirim, sehingga berkas mentah sampai 20 MB boleh dipilih dan 12 foto KV muat dalam sekali Simpan. Total foto baru per Simpan dibatasi 4 MB (batas body Vercel ±4,5 MB); bila terlampaui atau Vercel membalas 413, OMS menampilkan pesan yang menyuruh menyimpan sebagian dulu, bukan "Gagal menyimpan" | 🟡 belum merge |
| PRD-03 | Filter nama/SKU, kategori, status stok, status produk, tanggal; tersimpan di URL; paginasi 10 | ✅ |
| PRD-04 | Aksi massal maksimal 200 produk: arsipkan, pulihkan, ubah kategori, hapus dengan konfirmasi | ✅ |
| PRD-05 | Urutan foto bisa diubah | ✅ |
| PRD-06 | Varian dengan harga dan stok sendiri; berat mengikuti induk | ✅ |
| PRD-08 | Produk yang pernah dibeli, punya ulasan, atau dipakai di paket/combo ditolak dihapus (409, "Arsipkan saja"); riwayat pesanan dan ulasannya tetap utuh. Foto utama selalu = foto pertama galeri (trigger database) | 🟡 belum merge |
| PRD-10 | Penanda PPN per produk (`products.kena_ppn`, masukan FAT 26 Nov 2026): switch "Kena PPN" di Tambah/Edit Produk, badge PPN, filter PPN, aksi massal Tandai Kena PPN / Lepas PPN, kolom opsional `kena_ppn` (ya/tidak) di impor produk. Harga jual SUDAH termasuk PPN dan tidak berubah — penanda hanya dibaca ekspor (OPS-09) | 🟡 belum merge |
| PRD-07 | Impor massal `npm run impor-produk` ([impor-produk.md](impor-produk.md)) dan harga `npm run impor-harga` ([impor-harga.md](impor-harga.md)), dengan mode periksa sebelum simpan | ✅ |

### 5.3 Produk paket — rincian: [produk-paket.md](produk-paket.md)

| ID | Kebutuhan | Status |
|---|---|---|
| PKT-01 | Isi paket = produk tanpa varian atau satu varian, jumlah ≥ 1, tak boleh bersarang | ✅ |
| PKT-02 | Stok paket = min(`floor(stok isi / jumlah)`); isi diarsipkan = 0; tak bisa diedit | ✅ |
| PKT-03 | Berat paket diisi manual dan tak berubah walau isi atau berat isi berubah | ✅ |
| PKT-04 | Pesanan menyimpan potret isi; batal mengembalikan stok menurut potret, bukan isi terkini | ✅ |
| PKT-05 | Produk khusus isi paket bisa ditayangkan satuan bila syaratnya lengkap (422 `SYARAT_TAYANG` bila kurang) | ✅ |
| PKT-06 | Detail Pesanan OMS menampilkan isi paket dan SKU untuk pengemasan | ✅ |

### 5.4 Combo dan promosi — rincian: [checkout-flow.md](checkout-flow.md), [oms-dashboard.md](oms-dashboard.md)

| ID | Kebutuhan | Status |
|---|---|---|
| CMB-01 | Combo punya tepat satu produk utama dan hanya tayang di halaman produk utama | ✅ |
| CMB-02 | Harga combo = Σ harga di paket × jumlah, dihitung ulang server | ✅ |
| CMB-03 | Isi atau jumlah tak cocok dengan combo → pesanan ditolak 422 `COMBO_INVALID` (dulu jatuh ke harga satuan; dicabut karena pembeli ditagih lebih tanpa diberi tahu) | ✅ |
| CMB-05 | Combo yang pernah terjual ditolak dihapus (409 `COMBO_IN_USE`, "Nonaktifkan saja") agar hitungan terjual tak terputus | 🟡 belum merge |
| CMB-04 | Performa Paket: terjual, pesanan, omzet; hanya pesanan Lunas yang tidak batal | ✅ |
| CMB-06 | Periode berlaku combo opsional (tanggal mulai dan/atau berakhir, batas hari WIB 00.00–23.59). Combo tayang dan bisa dibeli hanya bila Aktif **dan** dalam periode; di luar periode pesanan ditolak 422 `COMBO_OUT_OF_PERIOD` (tak jatuh ke harga satuan). OMS menandai Terjadwal / Berakhir. Etalase bisa terlambat ±1–2 menit dari batas karena cache; checkout selalu tepat waktu | 🟡 belum merge |
| PRM-01 | Jenis promo: gratis ongkir, hadiah produk, diskon nominal, diskon persen; dengan minimum belanja dan periode | ✅ |
| PRM-02 | Kuota pemakaian opsional, dan kuota habis ditolak saat checkout | ✅ |
| PRM-03 | Status kedaluwarsa dihitung dari tanggal akhir, tidak disimpan | ✅ |
| PRM-04 | Performa Promo: pesanan, omzet, biaya, pembeli baru; hanya pesanan Lunas yang tidak batal | ✅ |

### 5.5 Gudang dan stok — rincian: [warehouse.md](warehouse.md)

| ID | Kebutuhan | Status |
|---|---|---|
| GDG-01 | Sistem wajib tidak berasumsi satu gudang. Operasional saat ini satu gudang aktif (Gudang Utama), Gudang Jakarta nonaktif | ✅ |
| GDG-02 | Stok gudang nonaktif tak dihitung sebagai stok pembeli | ✅ |
| GDG-03 | Gudang default tak bisa dihapus atau dinonaktifkan; gudang berstok atau berpesanan tak bisa dihapus | ✅ |
| GDG-04 | Stok hanya diedit di Kelola Stok, satu baris per penyuntingan, dengan rekap konfirmasi dan undo; form Tambah Produk boleh mengisi stok awal | ✅ |
| GDG-05 | Impor CSV stok: pratinjau dulu, satu galat menolak seluruh impor | ✅ |
| GDG-06 | Setiap perubahan stok wajib tercatat di `stock_mutations`, dengan alasan `manual_update`, `product_form`, `order`, atau `order_cancelled` | ✅ |
| GDG-07 | Stok menipis = persen per gudang (1–99, bawaan 20) terhadap stok sesudah pengisian terakhir | ✅ |
| GDG-08 | Pesanan belum bayar menahan stok sampai dibayar atau ditutup | ✅ |
| GDG-09 | Transfer stok antar gudang | ⬜ |
| GDG-10 | Stok pesanan batal/kedaluwarsa yang GAGAL kembali ke gudang (database menolak penulisan) wajib meninggalkan jejak: ditandai di `orders.stock_restore_pending`, tidak dicatat sebagai stok kembali di Riwayat Mutasi, tampil di daftar masalah OMS sebagai "Stok pesanan batal gagal kembali", dan dicoba ulang oleh cron pagi serta tombol admin "Coba kembalikan stok" di kolom Status. Percobaan ulang diklaim bersyarat sehingga stok kembali sekali walau cron dan admin bersamaan; tandanya hilang sendiri begitu berhasil (audit U4) | ✅ |

### 5.6 Pesanan dan refund

| ID | Kebutuhan | Status |
|---|---|---|
| OPS-01 | Daftar pesanan: filter tanggal, kurir, pembayaran, status, gudang; urut total dan tanggal; tersimpan di URL | ✅ |
| OPS-08 | Kolom Gudang di daftar pesanan hanya tampil bila ada lebih dari satu gudang aktif | ✅ |
| OPS-02 | Admin mengubah status pesanan; membatalkan mengembalikan stok dan menandai refund bila Lunas. Permintaan yang kalah dari perubahan status lain ditolak 409, sehingga efek pembatalan berjalan sekali | ✅ |
| OPS-03 | Ekspor CSV per baris produk, tanpa data pribadi pembeli. Pesanan Dibatalkan tidak ikut; bila hasilnya kosong (mis. tab Dibatalkan), admin diberi pesan, bukan diam | ✅ |
| OPS-09 | Ekspor CSV menambah 5 kolom PPN untuk FAT (`lib/ppn.ts`): Diskon Barang (potongan harga Paket & Combo saja; produk paket ber-SKU sendiri dihitung produk satuan, Diskon Barang 0 — keputusan pemilik 27 Nov 2026), Kena PPN, PPN (= (subtotal ÷ 1,11) × 11%, dibulatkan; tanpa kolom DPP), Diskon Pesanan (dibagi proporsional, jumlahnya persis `orders.diskon`), Grand Total. Kolom Harga Satuan berisi harga SEBELUM potongan Paket & Combo, sehingga Qty × Harga Satuan − Diskon Barang = Subtotal (permintaan tim FAT 27 Nov 2026; kolom Harga Normal terpisah dihapus). Urutan kolom mengikuti template FAT: keterangan (Tanggal, No. Invoice, Status, SKU, Nama Produk, Isi per Paket, Gudang, Kurir) lalu hitungan (Kena PPN, Qty, Harga Satuan, Diskon Barang, Subtotal, PPN, Diskon Pesanan, Grand Total); kolom Jumlah berganti nama menjadi Qty. Ongkir tak kena PPN. Status PPN & harga normal dipotret ke `order_items` saat beli (trigger), jadi mengubah penanda produk tak mengubah ekspor lama. Diskon per produk (paket) mengurangi dasar PPN; diskon per pesanan tidak — PPN tetap per produk (dikonfirmasi pemilik 26 Nov 2026) | 🟡 belum merge |
| OPS-14 | Nomor invoice pembukuan FAT `orders.nomor_invoice_fat` berformat `SI.WEB.YYYY.MM.NNNNN` (permintaan FAT 27 Nov 2026), terpisah dari `nomor_invoice` (INV-…) yang tetap acak karena menjadi kunci pembeli membuka pesanannya. Diberikan saat Lunas (`lib/payment-settlement.ts` → fungsi SQL `beri_nomor_invoice_fat`), urutan mulai 00001 tiap bulan `paid_at` WIB, minimal 5 digit dan bertambah digit setelah 99.999 (tanpa terpotong). Pesanan yang dibayar setelah dibatalkan tak diberi nomor; nomor tak berubah walau pesanan direfund. Gagal diberi tak menggagalkan pembayaran — cron `expire-orders` (fase 4) mengisi yang tertinggal. Tampil di ekspor CSV dan detail pesanan OMS dengan nama "No. Invoice"; nomor INV-… di sebelahnya bernama "No. Pesanan" (tetap ikut karena settlement Midtrans memakainya sebagai order_id). Sejak 2 Des 2026 semua label OMS lain yang menampilkan INV-… (kolom tabel Pesanan, Pesanan Terbaru di Dashboard, pencarian cepat, pesan galat aksi admin) juga bernama "No. Pesanan", supaya "No. Invoice" hanya berarti nomor SI. Migration `20261129120000` | 🟡 belum merge |
| OPS-04 | Pencarian cepat: invoice/resi untuk semua peran, nama/telepon hanya admin | ✅ |
| OPS-11 | Endpoint data internal khusus admin (SEC-066): `promotions/list` (promo nonaktif + kuota), `products/sales-count`, `products/check-sku`, dan `products/list?fresh=1` (katalog lengkap, no-store). `products/list` tanpa `fresh` = versi publik: hanya produk tampil di toko, field ringkas, cache CDN. `reviews/reviewed` (tanpa pemakai) dihapus | 🟡 belum merge |
| OPS-12 | Pencarian cepat menerima POTONGAN nomor invoice/resi (≥4 karakter, mis. "GK8RF44F"): pencocokan persis didahulukan, nomor yang tak cocok dicari ulang sebagai "mengandung", maks. 20 hasil terbaru. Nama yang memuat angka ("testing 60") dikenali sebagai nama (khusus admin), bukan nomor invoice | 🟡 belum merge |
| OPS-13 | OMS menampilkan lingkungan layanan deployment yang sedang berjalan (baca saja, tanpa isi kunci): tab **Pengaturan → Koneksi** (deployment, gateway bayar + SANDBOX/PRODUCTION/BELUM DIATUR/DIBLOKIR, daftar metode dari `MIDTRANS_ENABLED_PAYMENTS` dengan metode di luar kesepakatan bertanda merah, host Mengantar) dan **label kuning di header** selama ada yang belum production sungguhan. Status dihitung dari penentu yang sama dengan kode bayar/kurir (`lib/service-environment.ts`, `GET /api/oms/environment`, admin) | 🟡 belum merge |
| OPS-05 | Kolom Pembayaran menampilkan status refund di bawah badge Lunas; yang masih perlu tindakan tertaut ke Pengembalian Dana | ✅ |
| OPS-06 | Booking gagal dan penjemputan yang gagal dihapus terlihat di baris pesanan, dengan tombol coba hapus lagi dan "Sudah dihapus manual" | ✅ |
| OPS-07 | "Catat resi manual" (khusus peran admin) untuk pesanan Diproses + Lunas tanpa resi yang dibooking di luar sistem (kurir menolak rute, saldo Mengantar kurang, Mengantar bermasalah, kunci booking tertinggal): kurir, layanan, resi, tanggal jemput & _id Mengantar opsional. Status tetap Diproses, shipment_status jadi BOOKED; tak menimpa resi yang sudah ada | ✅ |
| OPS-09 | Tombol "Booking ulang" (khusus peran admin, dengan konfirmasi) untuk pesanan Diproses + Lunas tanpa resi yang booking-nya gagal atau tak pernah berjalan; memakai jalur booking yang sama dengan webhook, termasuk kunci booking ganda dan penundaan di luar jendela H+2. DEFERRED dan BOOKING yang belum basi (atau tanpa cap waktu) tidak bisa dibooking ulang; BOOKING basi > 10 menit bisa (KRM-15) | ✅ |
| OPS-10 | Pilih banyak pesanan dengan kotak centang (per baris + "pilih semua di halaman ini"; pilihan dikosongkan saat filter berubah). Aksi: **Ekspor terpilih** (format sama dengan OPS-03) dan **Batalkan yang belum dibayar** (khusus peran admin, maks. 50 per proses). Batal massal hanya untuk pesanan Menunggu Pembayaran yang belum Lunas dan belum punya pengiriman; lainnya dilewati dengan alasan dan tetap dibatalkan satu per satu lewat tombol Detail. Server menilai ulang tiap pesanan dari database, menulis status compare-and-swap, mengembalikan stok (GDG-10) & kuota promo, menutup tagihan gateway, dan mencatat log aktivitas per pesanan | 🟡 belum merge |
| RFD-01 | Pembatalan pesanan Lunas wajib memasukkannya ke halaman Pengembalian Dana | ✅ |
| RFD-02 | Refund dari OMS hanya akun berizin `boleh_refund` (tim FAT, sejak 26 Nov 2026); baris diklaim atomik sebelum gateway dipanggil sehingga dana tak terkirim dua kali | ✅ |
| RFD-03 | QRIS, e-wallet, kartu: otomatis dari OMS. VA: manual ke rekening pembeli, lalu dicatat di OMS | ✅ |
| RFD-04 | Bisa ditutup sebagai Tidak Perlu dengan catatan | ✅ |
| RFD-05 | Refund selesai dilaporkan ke GA4 sekali per pesanan | ✅ |
| RFD-06 | Refund wajib dijalankan dari OMS; refund langsung dari dashboard gateway tak tercatat | ✅ aturan operasional |
| RFD-07 | Kartu Pengembalian Dana menampilkan tenggat refund otomatis per metode (`lib/refund-deadline.ts`): abu-abu bila aman, kuning ≤2 hari, merah bila lewat dengan petunjuk transfer manual. Tombol otomatis tetap tampil. Angka Midtrans dari tabel resmi Midtrans (DANA & GoPay 45 hari, ShopeePay 365, OVO 7, kartu & Akulaku 180, Kredivo 14); QRIS memakai batas terpendek 7 hari karena dompet pembeli tak tercatat. Dihitung dari tanggal pesanan | 🟡 belum merge |
| RFD-08 | Refund Midtrans yang ditolak gateway menampilkan pesan jelas: uang belum keluar, transfer manual lalu Catat pengembalian. Untuk DANA ditambah kemungkinan penyebabnya: pembeli membayar setelah pesanan dibatalkan (tagihan DANA tak bisa ditutup lewat API, berlaku ±15 menit). Catatan refund menyebut gateway yang benar | 🟡 belum merge |

### 5.7 Dashboard, notifikasi, setelan — rincian: [oms-dashboard.md](oms-dashboard.md)

| ID | Kebutuhan | Status |
|---|---|---|
| DSH-01 | Pendapatan dipecah Lunas, Pending, Dibatalkan; pesanan dibayar lalu batal tak dihitung pendapatan | ✅ |
| DSH-02 | Periode hari ini, 7 hari, 30 hari, bulan ini, tahun ini, custom, dihitung dalam WIB, dengan pembanding periode sebelumnya | ✅ |
| DSH-03 | Widget produk terlaris, pesanan terbaru, stok rendah memakai data nyata | ✅ |
| NTF-01 | Notifikasi dihitung dari keadaan terkini, tanpa tabel; status baca per admin | ✅ |
| NTF-02 | Tab Semua, Pesanan, Stok, Ulasan | ✅ |
| SET-01 | Setelan toko: profil, ambang stok, minimum belanja, hari libur, jam jemput; tulis hanya admin | ✅ |
| SET-02 | Alamat gudang di Profil Toko hanya baca; sumbernya tabel `warehouses` | ✅ |

### 5.8 Analitik

| ID | Kebutuhan | Status |
|---|---|---|
| ANL-01 | GA4 dan Pixel hanya di toko, tidak di `/oms` dan `/maintenance` | ✅ |
| ANL-02 | Event browser: lihat produk, tambah keranjang, mulai checkout, pilih kurir, pencarian | ✅ |
| ANL-03 | `purchase` / `Purchase` dikirim dari server saat Lunas, bukan dari browser; `event_id` = nomor invoice; email dan telepon di-hash | ✅ |

## 6. Kebutuhan Data

| Tabel | Isi | Catatan |
|---|---|---|
| `products`, `product_variants` | Katalog | `berat` gram, boleh kosong; `archived`, `khusus_paket`; `image_url` diturunkan dari `images[0]` oleh trigger |
| `product_stock_per_warehouse` | Stok per gudang | Sumber kebenaran stok; kolom stok lama hanya cerminan |
| `warehouses` | Gudang | Hanya boleh satu default |
| `orders`, `order_items` | Pesanan | Kolom email bernama `email`, bukan `customer_email`. `created_at` = pesanan dibuat; `paid_at` = uang masuk (BYR-16), keduanya tanggal berbeda. `order_items.product_name`/`variant_name` = potret nama saat beli (trigger), dipakai riwayat pesanan |
| `product_combos`, `product_combo_items` | Combo | Potret nama dan harga; `start_at`/`end_at` periode berlaku opsional (migration 20261123120000) |
| `promotions` | Promo | Kuota di `usage_limit` / `usage_count` |
| `reviews` | Ulasan | Unik per pesanan × produk; FK produk `RESTRICT` (produk berulasan tak bisa dihapus) |
| `stock_mutations` | Riwayat stok | FK `SET NULL` + potret nama |
| `mengantar_daily_pickup` | Slot jemput | Unik per tanggal, alamat, jam |
| `store_settings` | Setelan | Key-value, tanpa policy publik |
| `admin_users`, `admin_activity_log` | Akun dan log admin | Tanpa akses publik |

Skema resmi ada di `supabase/migrations/`. Setiap migration yang dijalankan wajib dicatat di
`public.schema_migrations`.

**Tugas terjadwal (`vercel.json`):**

| Cron | WIB | Tugas |
|---|---|---|
| `/api/cron/mengantar-pickup` | 06.00 Senin–Sabtu | Membuat slot jemput, memproses booking tertunda |
| `/api/cron/expire-orders` | 00.00 harian (batas paket Vercel Hobby; tiap jam bila Pro) | Menutup pesanan lewat tenggat, merapikan status bayar, menangkap pembayaran terlambat |
| `/api/cron/sync-delivered` | 09.00 harian | Mengunci tanggal terima dari kurir |

## 7. Kebutuhan Antarmuka Eksternal

| Sistem | Dipakai untuk | Aturan penting |
|---|---|---|
| Midtrans | Snap, notifikasi, Get Status, batal, refund | Notifikasi: `POST /api/webhooks/midtrans`. Preview mengirim `X-Override-Notification` ke dirinya sendiri |
| Xendit | Pesanan lama | Ditutup dan di-refund lewat gateway penerbitnya |
| Mengantar | Cari alamat, ongkir, jemput, booking, batal, lacak | API key di dalam URL sehingga wajib server-side. Kode kurir `JT` dan `spx`. Panggilan berbayar wajib konfirmasi pemilik |
| Supabase | Database, Storage | Service role hanya di server; baca publik memakai anon + RLS |
| GA4, Meta | Analitik dan iklan | Lihat ANL-* |

## 8. Kebutuhan Non-Fungsional

| ID | Kebutuhan | Status |
|---|---|---|
| NFR-01 **Keamanan** | Semua angka berdampak uang berasal dari server | ✅ |
| NFR-02 | Input divalidasi ulang di server; gagal pembatalan menjawab identik agar tak membocorkan invoice | ✅ |
| NFR-03 | Rate limit terpusat di `lib/rate-limit.ts`, 429 dengan pesan generik, kunci = hal yang diserang | 🟡 per instance |
| NFR-04 | Header keamanan di `next.config.ts`; CSP masih report-only | 🟡 |
| NFR-05 | CI wajib hijau: lint, typecheck, `npm audit` level high | ✅ |
| NFR-05a | Panggilan tulis berbayar ke host/kunci PRODUKSI (Mengantar, Xendit, Midtrans) hanya dari deployment produksi (`lib/deployment-env.ts`): di Vercel `VERCEL_ENV=production`, di luar Vercel `APP_ENV=production`; tanpa keterangan = ditolak | ✅ |
| NFR-06 **Keandalan** | Efek uang dan stok idempoten: notifikasi ganda, klik ganda, cron ulang tak mengubah hasil | ✅ |
| NFR-07 | Kegagalan pihak ketiga tak boleh senyap: ditandai di pesanan dan tampil di OMS | ✅ |
| NFR-08 | Pencatatan riwayat dan analitik bersifat best effort, tak boleh menggagalkan transaksi | ✅ |
| NFR-09 **Performa** | Tolok ukur tetap: WebPageTest iPhone 15, 4G, Singapura. Terukur 29 Okt 2026: LCP katalog 2,13 detik. Target resmi `[KONFIRMASI]` | 🟡 |
| NFR-10 | Baca toko memakai cache dengan invalidasi tag; OMS dan pembuatan pesanan wajib membaca data segar | ✅ |
| NFR-11 | Daftar foto dibatasi jumlahnya karena tiap foto menambah egress Supabase | ✅ |
| NFR-12 **Privasi** | Cookie tak menyimpan data sensitif; endpoint publik tak mengembalikan identitas yang tak dipakai UI | ✅ |
| NFR-13 | Kebijakan Privasi dan Syarat & Ketentuan tersedia; kode ada, dinonaktifkan `LEGAL_PAGES_ENABLED` | 🟡 |
| NFR-14 | Masa simpan data pembeli | ⬜ `[KONFIRMASI]` |
| NFR-15 **Kompatibilitas** | Tampilan berfungsi di mobile dan desktop; waktu bisnis selalu WIB | ✅ |
| NFR-16 **Keterujian** | Unit test (725 tes per 5 Nov 2026) wajib lolos sebelum commit; spec Playwright di `tests/e2e` tidak ikut gerbang CI | ✅ |

## 9. Batasan dan Asumsi

- Paket Vercel saat ini membatasi fungsi di satu region, dan region itu wajib mengikuti database.
- Migration dijalankan manual lewat SQL Editor Supabase, ke preview dulu lalu production.
- Sebagian besar kode punya jalur aman bila migration belum jalan, tetapi jalur itu bukan pengganti migration.
- Pesanan lama bisa punya status atau email kosong; itu data warisan, bukan bug filter.

## 10. Butir yang Perlu Dikonfirmasi

| # | Pertanyaan | Terkait |
|---|---|---|
| 1 | Apakah kunci Midtrans dan Mengantar di production sudah kunci asli? Catatan terakhir (Okt 2026) masih sandbox | BYR-10, KRM-* |
| 2 | Apakah booking dan pembatalan Shopee Express sudah teruji cukup untuk dianggap ✅? | KRM-10 |
| 3 | Toko tidak mengirim email sendiri (tak ada kode pengirim, template hanya pratinjau). Apakah pembeli cukup menerima email dari gateway? | BYR, PSN |
| 4 | Angka di beranda tertulis tetap di kode: "3,4 Juta+ Pembeli Puas", "4,9 Rating", "100% Produk Original". Apakah ada sumbernya? | KAT-01 |
| 5 | Target performa resmi: berapa batas LCP yang dianggap lulus? | NFR-09 |
| 6 | Berapa lama data pembeli disimpan? | NFR-14 |
| 7 | Staff boleh mengubah apa saja? | AUT-07 |
| 8 | Kapan halaman legal dinyalakan? Kontaknya masih placeholder | NFR-13 |
| 9 | Berapa lama refund dijanjikan selesai ke pembeli? Belum ada aturannya | RFD-* |

## 11. Pemeliharaan Dokumen

- Perubahan perilaku wajib memperbarui baris terkait di SRS ini **dalam commit yang sama**.
- Fitur baru mendapat ID baru; fitur dihapus ditandai "dihapus", ID-nya tidak dipakai ulang.
- Saat bertentangan, **kode dan unit test adalah acuan perilaku**, lalu perbaiki dokumennya.
  Sebagian `docs/` yang dirujuk berisi catatan lama, misalnya menyebut Xendit sebagai satu-satunya gateway.
