# Alur Checkout, Order & Promo

> Dipecah dari `CLAUDE.md` (2026-08-14). Isi dipindahkan APA ADANYA, tanpa pemangkasan.
> Kembali ke ringkasan: [CLAUDE.md](../CLAUDE.md)
>
> Empat section pertama (Pembatalan Pesanan Guest, Layanan Pesanan Guest,
> Mengantar, Validasi Form Checkout) tidak disebut eksplisit dalam rencana pemecahan;
> ditaruh di sini karena semuanya bagian dari alur pesanan pasca-checkout.

## Pembatalan Pesanan Guest (token-protected)

- Karena guest tidak login, tautan pembatalan diamankan dengan **token HMAC** dari `orderId`
  (`src/lib/order-token.ts`, server-only). `generateCancelToken` dipakai saat menyusun tautan
  di halaman Order Confirmed; `verifyCancelToken` dicek di API
- Endpoint `src/app/api/orders/cancel/route.ts`:
  - `GET ?id=&token=` → verifikasi token, kembalikan detail order (tanpa data pribadi)
  - `PATCH` → verifikasi token + validasi di server, set status `Dibatalkan`,
    lalu `restoreStock` (lepas stok kembali)
- Halaman `src/app/order-cancellation/page.tsx` (server tipis) → `OrderCancellationView` (client)

### Siapa boleh membatalkan, dan kapan — `src/lib/order-cancellation.ts`

Aturannya **satu fungsi murni**, `evaluateBuyerCancel`, dipakai EMPAT tempat: `orders/cancel`,
`orders/cancel-by-phone`, `orders/verify-cancel`, dan tampilannya (`TrackOrderActions` di `/track` +
`OrderCancellationView`). Jangan menuliskan daftar status sendiri di tempat baru — sebelum ini tiga
berkas memegang salinan masing-masing, dan salinan berarti kesempatan untuk menyimpang.

| Keadaan pesanan | Vonis | Yang dilihat pembeli |
|---|---|---|
| Belum bayar, atau `Diproses` **tanpa** resi | boleh | tombol batal seperti biasa |
| `Diproses` **dengan** resi | `NEEDS_CS` | tombol "Ajukan Pembatalan lewat WhatsApp" |
| `Dikirim` / `Selesai` | `ALREADY_SHIPPED` | banner terkunci |
| Sudah `Dibatalkan` | `ALREADY_CANCELLED` | banner terkunci |

⚠️ **Garis batasnya RESI, bukan `order_status` — jangan dikembalikan ke daftar status.**
Booking kurir dijalankan tepat setelah pembayaran masuk (`bookShipmentForPaidOrder` dipanggil
webhook Xendit), sementara `order_status` baru berpindah ke `Dikirim` ketika admin menandainya.
Ada jendela — bisa berjam-jam — saat pesanan masih `Diproses` PADAHAL resinya sudah tercetak dan
kurir mungkin sudah menjemput.

Aturan lama (hanya melihat `order_status`) mengizinkan pembeli membatalkan sendiri selama jendela
itu. Pembatalan mengembalikan stok dan menandai pesanan batal, tetapi **TIDAK membatalkan booking
di Mengantar** — paketnya tetap berjalan. Kerugiannya berlapis: barang keluar, stok dikreditkan
balik seolah barang masih ada, dan uang pembeli wajib dikembalikan (refund masih manual).

### Proses persetujuan pembatalan — SEMENTARA lewat WhatsApp (keputusan 2026-09-09)

Antrean permintaan + tombol Setujui/Tolak di OMS **sengaja belum dibuat**. Untuk volume sekarang,
alurnya diputuskan berjalan manual:

1. Pembeli menekan **"Ajukan Pembatalan lewat WhatsApp"** di halaman detail `/track` atau
   `/order-cancellation`. Pesannya sudah terisi lengkap dengan nomor invoice.
2. Admin memeriksa: apakah paketnya benar-benar sudah dijemput kurir?
3. **Setuju** → admin membuka OMS → Pesanan → ubah status jadi **Dibatalkan**.
   `PATCH /api/orders/update-status` otomatis memanggil `restoreStock` dan mencatat mutasinya atas
   nama admin. Terverifikasi nyata: 8 pembatalan pada 2026-09-08 mengembalikan Paket Perawatan Cabe
   868→875 dan Hidroton 147→149, masing-masing dengan `reason = 'order_cancelled'`.
   **Tolak** → tidak ada yang perlu dilakukan di sistem; admin cukup membalas di WhatsApp.

⚠️ **LANGKAH YANG MASIH MANUAL: membatalkan penjemputan di dashboard Mengantar.**
Mengubah status di OMS tidak menyentuh booking kurir sama sekali, dan tidak menyentuh
`shipment_status` — pesanan yang sudah dibatalkan tetap menyandang resi dan status `BOOKED`.
Kalau langkah ini terlupa, kurir tetap datang menjemput paket yang pembatalannya sudah disetujui,
dan stok sudah terlanjur dikembalikan. Ini persis kerugian yang ditutup SEC-044, hanya berpindah
dari tangan pembeli ke tangan admin.

Sampai 2026-09-09 bagian ini berbunyi "TIDAK PUNYA JARING PENGAMAN", dengan alasan Mengantar tak
menyediakan cara membatalkan. **Alasan itu salah.** Mengantar punya `DELETE /order` yang menerima
`ids` (`_id`) atau `orderIds` (`ORDER_ID`) — bukan nomor resi. Yang benar-benar menghalangi adalah
kita tak pernah menyimpan kedua nomor itu: keduanya ada di respons booking, dibaca sebentar, lalu
dibuang. Migration `20260909120000` menutup itu, dan 11 pesanan lama sudah dipulihkan lewat
`POST /api/oms/orders/backfill-mengantar-ids` (satu gagal: `INV-20260820-3346`, resinya data uji
manual yang tak pernah ada di Mengantar).

### Membatalkan penjemputan — status pengerjaan

| | Keadaan |
|---|---|
| Kolom `mengantar_order_object_id` / `mengantar_order_id` / `mengantar_batch_id` | ✅ ada, terisi untuk seluruh pesanan ber-resi yang sah |
| Booking baru menyimpan ketiganya | ✅ sejak `shipment-booking.ts` 2026-09-09 |
| Pemanggilan `DELETE /order` saat admin membatalkan | ✅ sejak 2026-09-09 |

Membatalkan pesanan ber-resi di OMS kini **ikut menghapus penjemputannya di Mengantar**, di dalam
permintaan yang sama:

```
admin pilih Dibatalkan  →  PATCH /api/orders/update-status
  1. updateOrderStatus → CANCELLED
  2. restoreStock + recordOrderStockChanges
  3. cancelPickupFor()  →  DELETE /order
       ├─ berhasil  → shipment_status = 'CANCELLED'
       └─ gagal     → shipment_status = 'CANCEL_FAILED' + shipment_error
                      pembatalan TETAP berlaku
```

**Urutannya disengaja: status ditulis dulu, penghapusan menyusul.** Dua kegagalan yang mungkin
terjadi tidak setara. `DELETE` berhasil tapi tulis DB gagal → pengiriman lenyap sementara pesanan
masih tampak aktif, **tanpa jejak apa pun**. Tulis DB berhasil tapi `DELETE` gagal → pesanan batal
dan penjemputan hidup: buruk juga, tapi tercatat sebagai `CANCEL_FAILED` dan bisa ditindaklanjuti.
Kegagalan yang terlihat selalu lebih baik daripada kegagalan senyap.

**Kegagalan `DELETE` tidak pernah menggagalkan pembatalan.** Pembeli sudah meminta, uangnya sudah
masuk, stok sudah kembali. Menolak membatalkan gara-gara kurir keburu jalan hanya memindahkan
masalahnya kembali ke pembeli.

**Idempoten lewat catatan kita sendiri, bukan lewat jawaban Mengantar.** Terukur 2026-09-09:
`DELETE` membalas `"Orders already deleted"` untuk `_id` karangan **maupun** `_id` yang barusan
berhasil dihapus. Jawabannya karena itu tak bisa dipakai menyimpulkan apa pun saat mengulang —
`cancelPickupFor()` melewati panggilan bila `shipment_status` sudah `CANCELLED`.

### Yang terverifikasi di sandbox (2026-09-09)

| | Hasil |
|---|---|
| Penghapusan bekerja | ✅ `deletedCount: 1` pada kiriman berumur 13 hari |
| Ongkir dikembalikan | ✅ otomatis, Rp4.080, status `Cleared` dalam hitungan detik |
| Bentuk penolakan | HTTP **200** + `success:false` — bukan status HTTP error |
| Percobaan ulang bisa dibedakan | ❌ tidak, pesannya identik |
| Setelah paket dijemput kurir | ❓ belum terjawab — sandbox tak pernah menggerakkan paket |

⚠️ Baris `success:false` itu penting: memeriksa `res.ok` saja akan **meloloskan penolakan sebagai
keberhasilan**. Begitu pula `deletedCount: 0` dengan `success: true` — diperlakukan gagal
(`not-deleted`), karena itulah bentuk yang paling mungkin diambil "sudah terlambat dibatalkan".

**Yang masih menunggu dibangun:** antrean permintaan di OMS, tombol Setujui/Tolak, dan penandaan
"perlu refund" (refund uang pembeli masih sepenuhnya manual — tak ada satu pun kode refund di
project ini; yang otomatis hanyalah ongkir yang kembali ke saldo Mengantar).

Nomor WhatsApp CS ada di `WHATSAPP_CS_NUMBER` (`src/lib/data/contact.ts`). Selama kosong, tombolnya
**tidak dirender** dan digantikan teks instruksi berisi nomor invoice — tombol mati yang tampak
hidup jauh lebih buruk daripada tak ada tombol.

## Layanan Pesanan Guest (lacak / batalkan / review) — sudah terpasang

Keluarga fitur guest yang menemukan pesanan **tanpa login**. Entry lewat **hub `/pesanan-saya`**
(ikon profil header → hub; badge dot merah bila cookie `infarm_phone` ada).

> **PENCARIAN kini seragam: email** (sejak 2026-09-01). Yang TIDAK seragam adalah verifikasi —
> baca tabel ini sebelum menyentuh salah satunya.

> **Sejak 2026-10-09 ketiga layanan ada di SATU halaman `/pesanan-saya`** (`components/pesanan-saya/*`):
> satu pencarian email → tab Aktif/Selesai → aksi di kartu. `/track-order`, `/cancel-order`, `/review`
> tinggal redirect (`next.config.ts`).

| Layanan | Tempat | Kunci PENCARIAN | Endpoint | Query | Cookie |
|---|---|---|---|---|---|
| **Daftar + ulasan** | `/pesanan-saya` (`OrdersView`) | **email** | `track-by-email` (membawa keadaan ulasan tiap pesanan, terurut) | `getOrdersByEmail` + `getReviewedProductIdsByOrders` | `infarm_email` |
| **Batalkan** | halaman detail `/track` (`TrackOrderActions` → `CancelOrderSheet`), di bawah blok pembayaran | **email** + **no_telepon** di sheet | `verify-cancel` → `cancel-by-phone` | cocokkan `no_telepon` & `email` pesanan | email dari cookie boleh; telepon tak pernah di-prefill |
| **Beri ulasan** | sheet di kartu (`ReviewSheet`) | email | `create-by-email` | verifikasi email↔pesanan, produk∈pesanan, dedup, jendela | `infarm_email` |
| **Badge pesanan aktif** | header | dihitung `OrdersView` dari daftar email | — | — | `infarm_active_orders` |

**Kenapa Batalkan memakai DUA identitas**: pencariannya email seperti yang lain, tapi pembatalan
baru dieksekusi setelah pembeli memasukkan **no_telepon** pesanan itu. Kalau langkah konfirmasi
ikut memakai email, ia tak menambah apa pun — yang lolos pencarian otomatis lolos konfirmasi.
Dengan telepon, aksi yang tak bisa ditarik kembali menuntut DUA data berbeda dari pesanan yang
sama. Pencocokannya SERVER, dua kali dan saling bebas: `verify-cancel` lalu `cancel-by-phone`
yang sengaja tidak mempercayai hasil verifikasi sebelumnya. **Review tidak punya langkah ini** —
memberi ulasan tak merusak apa pun, jadi biayanya tak sepadan.

**Jalur `*-by-phone` tetap hidup, jangan di-rename atau dihapus**: `track-by-phone` masih dipakai
badge pesanan aktif, dan `cancel-by-phone` justru jadi langkah konfirmasi Batalkan.
`reviewable-by-phone`/`create-by-phone` tak lagi punya pemanggil di UI tapi dibiarkan utuh.

⚠️ **Pesanan ber-`email` NULL tak bisa ditemukan di ketiga halaman itu.** Kolom `orders.email`
baru terisi sejak field email kembali ke checkout (2026-08-31); pesanan sebelum itu tak punya
pemilik yang bisa dibuktikan lewat jalur email. Per 2026-09-01: 46 dari 69 pesanan.

Semua berbagi pola yang sama: input identitas → query → output NON-SENSITIF; **honeypot** field
`website`; **auto-recognize** cookie (Opsi A: auto-cari tanpa ketik) — kecuali langkah konfirmasi
Batalkan, yang **tak pernah di-prefill** dari cookie mana pun. **Rate-limit sudah terpasang** —
jalur telepon memakai `PHONE_LOOKUP_*`, jalur email memakai `EMAIL_LOOKUP_*`/`EMAIL_WRITE_*`
(ambang sama, konstanta terpisah). Lihat "Rate Limiting" di [CLAUDE.md](../CLAUDE.md) (section itu
tetap di root, tidak ikut dipecah ke sini).

### Lacak — `/pesanan-saya` (berdampingan dengan `/track` by invoice)
- **Kunci = email**, bukan no_telepon. `POST /api/orders/track-by-email`: kembalikan info
  non-sensitif (invoice, status, resi, kurir, tanggal, item nama+qty+foto), nama **di-mask**
  (`lib/mask.ts`). Detail timeline lengkap tetap via `/track?order=INV-…`.
- Email dinormalisasi (`normalizeEmail`) di client **dan** di server — pencocokan `.eq('email')`
  peka huruf besar/kecil, jadi bentuk yang disimpan dan yang dicari harus melewati helper yang sama.
- **Pesanan lama ber-email NULL tak akan muncul di sini.** Saat hasilnya kosong, halaman menampilkan
  arahan ke pencarian by NOMOR INVOICE (/track) agar pembeli tak mengira pesanannya hilang.
  Dulu arahannya ke pencarian by no. telepon di /cancel-order; sejak halaman itu ikut pindah ke
  email, janji itu tak bisa ditepati lagi.

#### `/track?order=INV-…` — tata letak & kartu produk
- **Tak ada verifikasi kepemilikan**: nomor invoice adalah satu-satunya kunci. Karena itu nama,
  no. telepon, dan detail jalan **di-mask** (`maskName`/`maskPhone`/`maskStreet`) sementara wilayah
  tetap tampil agar pembeli masih mengenali pesanannya. Kompensasi lain = entropi nomor invoice
  40 bit (lihat "Nomor invoice" di bagian skema `orders`).
- **`OrderItemsCard`** (`src/components/track/OrderItemsCard.tsx`, Server Component) menampilkan
  foto+nama+qty+harga tiap produk, lalu Subtotal → Ongkos Kirim & Biaya Lain → Pengiriman → Total.
  - Harga = `item.price` (snapshot `order_items.price_at_purchase`), **bukan** harga katalog saat ini.
  - Subtotal **mengecualikan** `isPromoItem` (hadiah promo berharga 0; tertulis "Gratis" + 🎁).
  - **Ongkir tak punya kolom sendiri** di `orders` → barisnya = `jumlah_total − subtotal`, jadi
    ongkir & diskon tak bisa dipisah. Selisih negatif dilabeli "Diskon". Bila kolom ongkir kelak
    ditambahkan (lihat ROADMAP.md), baris ini bisa dipecah jadi angka sebenarnya.
  - Nol query baru: `getOrderByOrderId` sudah me-resolve nama/foto/varian tiap item.
- **Layout**: `max-w-md` satu kolom di mobile, `max-w-5xl` dua kolom di `lg+` — kiri identitas +
  produk, kanan stepper/timeline/kurir/alamat. Urutan mobile mengikuti urutan DOM kolom kiri lalu
  kanan. `<header>` ikut `lg:max-w-5xl` agar logo sejajar tepi kartu.

### Batalkan — `/cancel-order` (2 LANGKAH, DUA IDENTITAS)
- LANGKAH 1: cari **by email** (reuse `track-by-email`) → daftar ringkas → pilih satu.
- LANGKAH 2: **ketik no_telepon pesanan itu** (tak pernah di-prefill dari cookie mana pun) →
  `POST /api/orders/verify-cancel` (query ulang DB: cocokkan phone↔order + cek status cancellable)
  → cocok & boleh → tombol "Ya, Batalkan Pesanan".
- Eksekusi: `POST /api/orders/cancel-by-phone` — **RE-verifikasi phone↔order ke DB** (tak percaya client),
  status boleh cancel (`Menunggu Pembayaran`/`Diproses`; tolak `Dikirim`/`Selesai`/`Dibatalkan`),
  `updateOrderStatus('Dibatalkan')` + `restoreStock` + revalidate/tag. (Alur token `/order-cancellation` tetap ada.)
- Langkah 2 sengaja memakai identitas BERBEDA dari langkah 1 — alasannya di atas tabel.

### Review terverifikasi — `/review` (GANTI flow invoice lama)
- `/review` kini **by email** (pembeli terverifikasi lewat riwayat beli). `POST /api/reviews/reviewable-by-email`:
  kumpulkan produk BELUM diulas dari semua pesanan email itu (exclude `Dibatalkan` & yang sudah diulas via
  `getReviewedProductIds` per invoice). Pilih produk → form rating + komentar. **Tanpa faktor kedua** —
  memberi ulasan tak merusak apa pun.
- `POST /api/reviews/create-by-email`: **verifikasi server email↔order (query ulang DB)** + produk∈order +
  not cancelled + dedup (`order_invoice`+product, unique index). Submit lama `create` (invoice) masih ada.
- **Nama penulis diisi SERVER dari pesanan, tak ada input "Nama Tampilan"**, dan
  `reviewable-by-email` **tidak** mengembalikan nama pelanggan sama sekali. Dua-duanya aturan yang
  sama dengan yang menutup SEC-007: endpoint publik jangan jadi alat menukar "email seseorang"
  menjadi "nama lengkapnya", dan nama penulis yang bisa diketik bebas berarti ulasan bisa dikirim
  atas nama orang lain. Jalur `reviewable-by-phone`/`create-by-phone` masih memakai pola lama
  (mengembalikan `customerName`, menerima `authorName` dari client) tapi sudah tak punya pemanggil.
- **Badge "Pembeli Terverifikasi"**: `ProductReview.verified = Boolean(order_invoice)` (`getReviewsByProduct`),
  dirender di `ProductReviews.tsx` (`BadgeCheck`). Ulasan lama `order_invoice` NULL → tanpa badge.
- **Schema**: TANPA kolom baru — reuse `order_invoice` (TEXT) + unique index yang sudah ada (bukan `order_id` UUID).
- Halaman sukses & hub mengarah ke `/review` polos (phone auto-fill cookie). `ReviewForm.tsx`/`ReviewProductCard.tsx`
  (flow invoice `?order=` lama) kini **dead code** (tak di-link).


---

## Mengantar (Logistik) — sudah terpasang sebagian

Semua helper client ada di **`src/lib/mengantar.ts`** (file, bukan folder). Endpoint Mengantar
bersifat publik (tanpa API key), tapi **keduanya (search alamat & cek ongkir) diproksi lewat route
handler internal** — search karena CORS, ongkir agar bisa di-rate-limit.

- **Search alamat** (`searchAddress`): UI di `AddressSearchCombobox` (debounce 500ms, min 3 karakter).
  Host alamat (wilayah) **tidak mengirim header CORS** → request diproksi lewat route handler internal
  `src/app/api/mengantar/address/search/route.ts` (BUKAN server action). `_id` kelurahan terpilih
  disimpan sebagai **`destination_id`** di state form alamat (dipakai cek ongkir).
- **Cek ongkir** (`fetchShippingOptions` → `POST /api/mengantar/shipping/options`; fungsi klien satu-gudang
  `fetchShippingEstimate` DIHAPUS 16 Nov 2026 karena tak punya pemanggil): endpoint estimasi Mengantar mengizinkan CORS (`*`), tapi
  fetch langsung browser→Mengantar **tidak bisa di-rate-limit** → sejak sekarang diproksi lewat
  `src/app/api/mengantar/shipping/estimate/route.ts` (rate limit `MENGANTAR_IP` + `origin_id` diisi
  di server). Client hanya kirim `destination_id` & `weight` (kg); pemetaan/pengurutan kurir tetap di
  `src/lib/mengantar.ts`. Origin toko dari env `MENGANTAR_ORIGIN_ID` (fallback:
  `NEXT_PUBLIC_MENGANTAR_ORIGIN_ID`, jangan hardcode). Response = object per-kurir; ambil
  `estimatedPrice` (ongkir yang ditagih ke pembeli) & `estimatedDate` (estimasi), **sembunyikan** kurir
  `unsupported: true`, urutkan termurah→termahal.
- **Ongkir ditagih = `estimatedPrice` (harga normal), saldo Mengantar dipotong `estimatedSpecialPrice`**
  (keputusan pemilik 27 Nov 2026, dulu ditagih `estimatedSpecialPrice`). Uji sandbox PR #142 (26 Nov,
  J&T Keputih → Driyorejo Gresik): kutipan 22.600 (normal) vs 15.820 (special), dan saldo terpotong
  **Rp15.820 di kedua pesanan** — selisihnya pendapatan toko. Pemetaan di `mapCourierEstimates`
  (`src/lib/mengantar-estimate.ts`, satu pintu untuk kutipan klien DAN verifikasi server); bila
  `estimatedPrice` kosong jatuh ke `estimatedSpecialPrice`. Tarif normal ≈ tarif publik J&T/SPX.
- **Diverifikasi ulang lewat ekspor CSV transaksi Mengantar (27 Nov 2026, 6 pesanan uji sandbox
  23–26 Nov, J&T, asal SUB → GSK/SUB)** untuk memastikan kedua angka memang berbeda dan memahami
  mekanismenya. Kolom ekspor: `Shipping Fee` = `Shipping Fee Without Discount` = **`estimatedPrice`**
  (22.600 / 43.400 / 47.460 / 54.240), `Shipping Discount` = **tepat 30%** dari angka itu (6.780 /
  13.020 / 14.238 / 16.272), dan `Estimated Pricing` = **`estimatedSpecialPrice`** = tarif normal −
  diskon (15.820 / 30.380 / 33.222 / 37.968) — angka inilah yang dipotong dari saldo. Mekanismenya:
  Mengantar selalu mencatat tarif normal lalu memberi diskon akun 30%, APA PUN yang kita kutip ke
  pembeli; kutipan kita tak memengaruhi potongan saldo. Cara mengecek ulang: dashboard Mengantar →
  Transaksi → Export, bandingkan `Estimated Pricing` dengan kolom Jumlah (potongan saldo) dan
  `Shipping Fee` dengan `orders.ongkos_kirim`.
- **UI cek ongkir**: `ShippingOptions` (tombol trigger → bottom sheet `BottomSheet`, pola seperti
  `PaymentModal`): skeleton saat loading, pesan + tombol retry saat gagal, "Belum ada kurir tersedia
  ke alamat tujuan" bila semua unsupported. Kurir terpilih disimpan ke state `selected_courier`,
  ongkir ditambahkan ke total. Tombol "Bayar Sekarang" baru aktif setelah kurir dipilih.
- **Roadmap (belum ada)**: booking kurir + tracking resi otomatis (via webhook pembayaran).

### Jadwal Pickup Harian — `time_id` untuk booking kurir

Booking kurir butuh `time_id` (slot penjemputan) dari **`POST /time`** Mengantar. Satu slot dipakai
untuk SEMUA paket hari itu, jadi memanggilnya per transaksi = satu round-trip tambahan di jalur
bayar + boros kuota + titik gagal baru tepat saat pembeli menekan bayar. Karena itu ada tabel
perantara yang diisi cron, dan checkout hanya **membaca**.

| Berkas | Peran |
|---|---|
| `supabase/migrations/20260820120000_init_mengantar_daily_pickup.sql` | tabel `mengantar_daily_pickup` (`date` UNIQUE, `time_id`) |
| `src/lib/pickup-schedule.ts` | **murni** — hari kerja, cutoff, **hari libur admin**, tanggal pickup efektif, validasi daftar libur |
| `src/lib/mock-db/pickup.ts` | akses tabel (server-only) |
| `src/lib/mengantar-pickup.ts` | **satu pintu** `POST /time` + `getTodayPickupTimeId()` |
| `src/app/api/cron/mengantar-pickup/route.ts` | GET, dipicu Vercel Cron, guard `CRON_SECRET` |
| `vercel.json` | `"schedule": "0 23 * * 0-5"` |
| `src/app/api/settings/pickup-holidays/route.ts` | GET/PATCH daftar libur (`store_settings.pickup_holidays`), tab **Hari Libur** di Pengaturan |
| `supabase/migrations/20261009120000_orders_pickup_date.sql` | `orders.pickup_date` & `pickup_time_id` — jadwal jemput yang dipakai saat booking |
| `supabase/migrations/20261014120000_pickup_slot_per_jam.sql` | `mengantar_daily_pickup.pickup_hour` + unique `(date, address_id, pickup_hour)` — slot per jam jemput, untuk jam per ekspedisi |
| `src/lib/mock-db/pickup-summary.ts` + `GET /api/oms/pickup-schedule` | angka untuk kartu **Penjemputan kurir** di halaman Pesanan |

- **Hari libur (gudang tutup) diatur ADMIN, bukan di kode** (2026-10-09). Minggu tetap aturan tetap;
  Idul Fitri, cuti bersama, dan tutup dadakan masuk `store_settings.pickup_holidays` (JSON
  `[{date, label?}]`) lewat tab **Hari Libur** di `/oms/dashboard/pengaturan`. `isPickupDay`,
  `nextPickupDate`, dan `resolvePickupDate` menerima daftar itu sebagai parameter (`PickupHolidays`)
  — modulnya tetap murni; cron membacanya **sekali** per jalan, `getTodayPickupTimeId()` sekali per
  pesanan lunas (satu SELECT kecil). **Gagal-terbuka**: gangguan membaca setting = dianggap tak ada
  libur, dicatat di log — booking yang tertahan lebih mahal daripada kurir dijadwalkan saat libur.
  Libur **harus terdaftar sebelum hari H**; booking yang sudah terkirim ke Mengantar tidak ditarik.
  Alasan `hari-libur` dibedakan dari `bukan-hari-pickup` (Minggu) supaya log & kartu bisa menyebutnya.
  Validasi masukan admin di `normalizePickupHolidays` (format, tanggal nyata, lampau dibuang &
  dilaporkan, ≤ `MAX_PICKUP_HOLIDAYS` = 60); pembacaan simpanan di `parsePickupHolidays` toleran.
- **Jadwal jemput DICATAT per pesanan** (`orders.pickup_date`, migration `20261009120000`): nilai
  `pickup.date`/`time_id` yang dikirim ke `POST /order`, ditulis `updateShipment`. Dipakai (1) kartu
  **Penjemputan kurir** di atas daftar Pesanan — hari ini ada penjemputan atau tidak (Minggu/libur,
  dengan labelnya), tabel paket per **gudang × kurir** (semua gudang aktif, yang kosong "—"), tombol
  "terlewat jadwal" (`?masalah=jadwal_jemput_terlewat[&gudang=]`) dan "tanpa jadwal tercatat"
  (`?jadwal=belum`), jadwal berikutnya — desain ulang 2026-10-14, hitungan di
  `lib/pickup-summary-aggregate.ts`, tampilan `PickupScheduleView` (pratinjau dev
  `/dev/kartu-penjemputan`), `?gudang=` di API disiapkan untuk admin per gudang; (2) alarm lonceng
  `jadwal_jemput_terlewat` (order-issues.ts) — jadwal lewat tapi masih Diproses, tepat ke hari dan
  **menggantikan** tebakan 2 hari untuk pesanan berjadwal (tebakan itu berbunyi palsu saat libur
  panjang); (3) estimasi tiba di halaman sukses dihitung dari tanggal jemput 17.00 WIB, bukan dari
  waktu resi terbit. Pesanan lama (NULL) sengaja **tidak di-backfill**; kartu menyebut jumlahnya
  sebagai "tanpa jadwal tercatat". Keputusan pemilik: jadwal rutin di **kartu**, penyimpangan di
  **lonceng** — kartu tidak pernah menghasilkan notifikasi.
- **Mengantar hanya menerima penjemputan H+0 sampai H+2** (hari ini, besok, lusa — MGT-85,
  2026-11-03). Bila libur admin + Minggu mendorong tanggal jemput ke H+3 atau lebih, booking **ditunda**:
  `bookShipmentForPaidOrder` menulis `shipment_status = 'DEFERRED'` + `pickup_date` tujuan
  (`deferShipment`, migration `20261103120000`) alih-alih mengirim `POST /order` yang pasti ditolak 400.
  Cron `mengantar-pickup` (06.00 WIB, Senin–Sabtu, **termasuk hari libur**) memanggil
  `bookDeferredShipments()` dan membookingnya begitu tanggalnya masuk jendela (aturan di
  `isWithinBookingWindow`, `MENGANTAR_MAX_PICKUP_AHEAD_DAYS = 2`). OMS menampilkan lencana biru
  "Dibooking otomatis · jemput …"; bila tanggalnya lewat dan masih DEFERRED, pesanan muncul di
  `lunas_tanpa_resi`. Migration belum jalan → constraint menolak DEFERRED → booking dilanjutkan
  seperti dulu (tak ada pesanan yang tertahan).

- **⚠️ Cron Vercel memakai UTC, bukan WIB.** 06:00 WIB = **23:00 UTC hari SEBELUMNYA**, jadi
  "Senin–Sabtu WIB" ditulis sebagai **Minggu–Jumat UTC** → `0 23 * * 0-5`. Menulis `0 6 * * 1-6`
  akan jalan 13:00 WIB dan salah hari untuk Sabtu/Senin. Jangan "diperbaiki" tanpa menghitung ulang.
- **Cutoff bawaan 15:00 WIB, jemput bawaan 17:00 WIB** — keduanya kini diatur admin di tab **Jam
  Penjemputan** (`/oms/dashboard/pengaturan`, sejak 2026-10-13; `store_settings.pickup_schedule` =
  `{ default: {pickupHour, cutoffHour}, overrides: [{date, pickupHour, cutoffHour, label?}] }`).
  Jam rutin + jam **khusus per tanggal**; nilai sebuah tanggal dibaca lewat `pickupHoursFor()`.
  `resolvePickupDate` menguji **cutoff hari ini** (khusus bila ada), `ensurePickupForDate` meminta
  slot dengan **jam jemput tanggal tujuan** (`toMengantarTime` → `"9:00"`…`"18:00"`). Aturan: jam
  jemput hanya 09–18 bulat (daftar POST /time Mengantar), cutoff ≥ 06.00 dan **≤ jemput − 2 jam**
  (Mengantar menolak slot < 90 menit dari booking); jam khusus pada Minggu ditolak, pada hari libur
  diterima tapi tak berlaku (libur menang). Jam jemput < 14.00 memunculkan peringatan SPX (pusat
  bantuan: SPX hanya 14.00–22.00, UNVERIFIED). Simpanan rusak/kosong → bawaan 17/15
  (gagal-terbuka).
- **Jam per ekspedisi** (sejak 2026-10-14): tiap aturan punya dropdown **"Berlaku untuk"** (Semua
  ekspedisi / J&T / Shopee Express, berlogo — `CourierSelect`). Simpanan bertambah
  `couriers: {[kode]: {pickupHour, cutoffHour}}` (rutin per ekspedisi) dan `courier?` pada jam
  khusus. Prioritas di `pickupHoursFor(date, schedule, courier)`: khusus ekspedisi → khusus semua →
  rutin ekspedisi → rutin semua. Booking membaca kurir pesanan (`courierIdFromLabel`) **sebelum**
  mencari slot, jadi cutoff & jam jemput mengikuti ekspedisinya. Daftar ekspedisi =
  `OFFERED_COURIER_IDS` (mengantar-estimate.ts) — kurir baru otomatis muncul di dropdown.
  **Slot per jam** (migration `20261014120000`, kolom `pickup_hour`, unique `(date, address_id,
  pickup_hour)`): satu tanggal bisa punya slot J&T 17:00 dan SPX 14:00; cron membuat satu slot per
  jam berbeda (`distinctPickupHours`). Mengubah jam tak perlu membuang slot — booking berikutnya
  mencari slot berjam baru. **Sebelum migration itu dijalankan**, kode jatuh ke perilaku lama
  (satu slot per tanggal; slot tanggal yang jamnya berubah dibuang lewat `slotDatesToReset`) dan tab
  Jam Penjemputan menampilkan peringatan; cutoff per ekspedisi tetap berlaku. Paket yang sudah
  terbooking tetap pada jam lamanya (tak ada reschedule di API); jumlahnya dihitung per ekspedisi
  (`countOrdersOnChangedHour`) dan dilaporkan ke admin. Yang dibandingkan adalah **jam slot yang
  benar-benar dipakai paket** (`orders.pickup_time_id` → `mengantar_daily_pickup.pickup_hour`)
  dengan jam baru, bukan jadwal sebelum vs sesudah: mengubah jam lalu mengembalikannya
  (15 → 17 → 15) tidak memunculkan peringatan palsu pada simpan kedua (temuan uji 2026-10-14).
- Lewat cutoff, pesanan memakai `time_id` **hari kerja berikutnya**. Sabtu sore →
  Senin. **Hari Minggu, jam berapa pun, juga → Senin** — cabang `bukan-hari-pickup` di
  `resolvePickupDate`; tanpa itu pesanan Minggu pagi meminta slot untuk hari yang kurirnya tidak
  datang.
- **`getTodayPickupTimeId()` tiga lapis**: (1) baca tabel — jalur normal, nol panggilan keluar;
  (2) fallback `POST /time` **yang hasilnya DISIMPAN**; (3) `MENGANTAR_PICKUP_TIME_ID` statis.
- **Fallback lapis 2 adalah jalur NORMAL setiap sore**, bukan pengecualian: cron hanya membuat slot
  untuk hari itu, sedangkan pesanan setelah 15:00 butuh tanggal besok yang cron-nya baru jalan besok
  pagi. Karena hasilnya disimpan, hanya pesanan PERTAMA sore itu yang memanggil Mengantar — dan cron
  esok hari otomatis melewati tanggal itu karena barisnya sudah ada. **Kalau panggilan sore ingin
  dihilangkan sama sekali**, ubah cron agar meng-generate hari ini **dan** hari kerja berikutnya.
- **Idempotensi**: `ensurePickupForDate` **membaca dulu, baru** memanggil Mengantar. Membaliknya
  membuat setiap re-run cron menumpuk slot pickup sampah di sistem kurir.
- **Balapan diselesaikan DB, bukan kode**: `savePickup` melakukan `insert` lalu menangkap
  `23505` (unique_violation) dan membaca ulang baris pemenang — bukan pola "cek dulu lalu insert"
  yang bocor saat cron re-run bersamaan dengan fallback checkout. Juga **bukan upsert**: menimpa
  `time_id` yang sudah dipakai order lain hari itu membuat sebagian paket terdaftar di slot berbeda
  dari yang tercatat di sistem.
- **`CRON_SECRET` wajib.** Tanpa guard, siapa pun yang tahu URL-nya bisa memicu pembuatan slot
  pickup baru di Mengantar. Env kosong → **500**, bukan 401 (salah konfigurasi kita, bukan serangan).
#### Kontrak `POST /time` — TERVERIFIKASI terhadap sandbox

```
POST {MENGANTAR_BASE_URL}/api/public/{MENGANTAR_API_KEY}/time
Content-Type: application/json          ← TANPA header auth
{ "address_id": "<MENGANTAR_STORE_ADDRESS_ID>", "date": "08-20-2026", "time": "17:00" }
```

Respons:

```json
{ "success": true,
  "data": { "_id": "6a8660eb458cf203c3cc498f", "date": "2026-08-20T00:00:00.000Z",
            "time": "17:00", "status": "empty", "isSunday": false, "address": { … } } }
```

Tiga jebakan yang sudah menggigit dan sekarang terkunci di kode:

1. **API key ada di dalam URL sebagai segmen path**, bukan header. Berarti URL-nya **rahasia** —
   `publicEndpoint()` tak pernah dicetak ke log, dan cabang `network` hanya melaporkan
   `error.name`, bukan `error.message` (yang di sebagian runtime memuat URL).
   Konsekuensi lain: key ini **tak boleh pernah** dipakai dari komponen klien — ia akan terbaca
   utuh di tab Network.
2. **Tanggal berformat `MM-DD-YYYY`** (gaya AS), bukan ISO dan bukan `DD-MM-YYYY`. Konversi hanya
   lewat `toMengantarDate()`. Terbukti benar karena respons memantulkan
   `date: "2026-08-20T00:00:00.000Z"` untuk kiriman `"08-20-2026"`. Salah urutan berpotensi
   diterima sebagai tanggal LAIN tanpa error — slot dibuat untuk hari yang salah dan baru terlihat
   saat kurir tak datang.
3. **`time_id` = `data._id`.** Mengantar tak memakai nama `time_id` di responsnya, padahal field
   itulah yang diminta saat create order. `extractTimeId` mencoba `data._id` lebih dulu, sisanya
   cadangan.

Juga: **body membawa `success`.** HTTP 200 dengan `success: false` = ditolak secara logis (mis.
`address_id` tak dikenal) dan diperlakukan sebagai gagal, bukan sukses.

**Mengantar TIDAK men-dedupe berdasarkan tanggal** — terbukti: dua permintaan untuk tanggal sama
menghasilkan dua `_id` berbeda. Inilah alasan `ensurePickupForDate` **membaca DB dulu**; tanpa itu
setiap re-run cron meninggalkan slot pickup terlantar di sistem kurir.

- **`MENGANTAR_BASE_URL` masih sandbox** (`https://sandbox.mengantar.com`) — jadwal pickup yang
  dibuat tidak nyata. Ganti ke host produksi **beserta API key produksi** sebelum go-live.

### Host Mengantar — SATU PINTU di `src/lib/mengantar-host.ts`

`MENGANTAR_BASE_URL` menentukan host untuk **cek ongkir, `POST /time`, DAN `POST /order`**.
Sebelumnya cek ongkir hardcode ke `app.mengantar.com` sementara booking memakai env → kita
**mengutip harga produksi lalu membooking di sandbox**.

**Tabel tarif sandbox BUKAN tarif nyata** (J&T, 1 kg, terukur):

| Rute | `app.mengantar.com` | `sandbox.mengantar.com` |
|---|---|---|
| Surabaya → Surabaya | Rp4.800 | Rp61.200 |
| Surabaya → Jakarta | Rp11.200 | Rp18.640 |
| Jakarta → Jakarta | Rp8.000 | Rp25.520 |

Bukti bahwa sandbox dummy: intra-Surabaya di sandbox **lebih mahal** daripada Surabaya→Jakarta —
mustahil pada tarif nyata. **Aturan pembulatan berat juga beda**: produksi memakai
`ceil(kg − 0,3)`, sandbox mengalikan **linear** (18.640 × 1,03 = 19.199). Jadi jangan pernah
memvalidasi aturan pembulatan terhadap sandbox.

- **Beralih lingkungan = ganti satu env var + redeploy.** Tak ada perubahan kode.
- **Search alamat SENGAJA tetap ke `app.mengantar.com`** dan tidak mengikuti env: master data
  wilayah identik di kedua host (pencarian "Kemayoran" mengembalikan `_id` yang sama persis, dan
  `_id` dari produksi terbukti diterima saat booking di sandbox). Membiarkannya di produksi membuat
  pencarian alamat tetap hidup walau `MENGANTAR_BASE_URL` salah isi.
- **⚠️ Selama sandbox aktif, perbandingan gudang jadi terbalik.** Dengan tarif sandbox, Gudang Utama
  (Surabaya) tampak LEBIH MURAH (±Rp19k) daripada Gudang Jakarta (±Rp26k), padahal di produksi
  justru sebaliknya (Rp11.200 vs Rp8.000). Jadi selama pengujian setiap pesanan akan diarahkan ke
  gudang Surabaya — sementara booking selalu berangkat dari alamat pickup Cengkareng.
  Lihat "Origin gudang vs alamat pickup" di bawah.

### Origin gudang vs alamat pickup — BELUM selaras

| Gudang (tabel `warehouses`) | `mengantar_origin_id` menunjuk ke | Alamat pickup booking |
|---|---|---|
| Gudang Utama Infarm (**default**) | **SURABAYA** / Sukolilo / Keputih | Cengkareng, Jakarta Barat |
| Gudang Jakarta | Jakarta Barat / Cengkareng / Kedaung Kali Angke | Cengkareng, Jakarta Barat |

Cek ongkir membandingkan **origin per gudang**, tapi booking memakai **satu**
`MENGANTAR_STORE_ADDRESS_ID` (`PICKUP_ADDRESS "Jl Melati no 9"`, `CENGKARENG BARAT`). Artinya paket
SELALU dijemput di Cengkareng, kurirnya menagih rute dari Cengkareng, tapi pembeli bisa dikutip
tarif dari Surabaya. Hanya **Gudang Jakarta** yang konsisten.

#### Penyelarasan sekarang: `MENGANTAR_PICKUP_ORIGIN_ID`

Diselaraskan lewat **satu env**, dibaca hanya oleh `getQuoteOriginId()` di `src/lib/warehouse.ts`:

```
MENGANTAR_PICKUP_ORIGIN_ID=5fc62f5ff8f44b34aa4c0dbc   # CENGKARENG BARAT — kelurahan alamat pickup
```

Bila di-set, **seluruh kutipan ongkir** memakai origin ini, apa pun gudang pemenuhnya → harga yang
dilihat pembeli = harga yang benar-benar ditagih saat booking. Kosong → perilaku lama (origin per
gudang) tanpa perubahan kode.

Seluruh kelurahan Cengkareng berbagi `ORIGIN_CODE: CGK10000` dan `JT_Code: JKT001`, jadi kelurahan
mana pun di Cengkareng memberi tarif identik — nilai di atas tak perlu persis sama dengan kelurahan
`PICKUP_ADDRESS`, cukup satu zona asal yang sama.

**Konsekuensi yang disengaja:** semua gudang jadi berharga sama, jadi pemilihan gudang **tak lagi
berbasis ongkir**. Pemenangnya cukup gudang ber-stok, deterministik lewat `resolveWarehouseForOrder`
(gudang default didahulukan). `resolveShippingOptions` kini mengelompokkan gudang per origin dan
memanggil Mengantar **satu kali per origin**, bukan per gudang.

Jalan keluar permanen (belum dikerjakan — lihat ROADMAP.md): tambah kolom `mengantar_address_id` per
gudang, booking memakai alamat pickup milik gudang pemenuh, lalu **cabut env ini**. Butuh alamat
gudang Surabaya didaftarkan lebih dulu di dashboard Mengantar + slot `time_id` per alamat (cron
sekarang hanya membuat satu slot).

### Logo kurir — `src/lib/courier-logo.ts` + `CourierLogo.tsx`

Tampil di baris trigger "Metode Pengiriman" (36px) dan di tiap opsi bottom sheet (44px).
Susunan baris: `[logo] [nama + estimasi tiba] … [harga] [centang bila terpilih]`.

- **Peta kurir→file** di `src/lib/courier-logo.ts` (`COURIER_LOGOS`). Kunci = kode kurir yang sudah
  dinormalkan `normalizeCourierKey()` (huruf besar, buang non-alfanumerik) sehingga `'JT'` dari
  `courier.id`, `'J&T'` dari `courier.name`, dan `orders.nama_ekspedisi` **menghasilkan logo yang
  sama**. File di `public/images/couriers/<kode huruf kecil>.png` (lihat README di folder itu).
- **Menambah kurir = taruh file + satu baris di peta.** Tak ada gaya/ukuran yang perlu disentuh.
- **Radio button lama DIHAPUS**; logo mengambil tempatnya. Penanda terpilih = border+ring hijau
  kartu, ditambah centang di ujung kanan. Ruang centang tetap disediakan saat tak aktif supaya
  harga tak bergeser ketika buyer berpindah pilihan. `role="radio"`/`aria-checked` dipertahankan.
- **Kotak logo SELALU putih**, termasuk saat kartu aktif berlatar `brand-surface`. Logo kurir
  umumnya PNG transparan berwarna gelap; membiarkannya di atas latar hijau membuatnya menempel ke
  ring penanda pilihan. Karena itu README mensyaratkan logo BERWARNA, bukan versi putih.
- **File belum ada → jatuh ke ikon truk** lewat `onError` (karena itu `CourierLogo` `'use client'`).
  Terverifikasi: `GET /images/couriers/jt.png` 404 → ikon truk, tanpa gambar rusak. Catatan: 404-nya
  tetap muncul di console browser, jadi entri di `COURIER_LOGOS` sebaiknya hanya ditambahkan setelah
  filenya benar-benar ada.

### Kurir yang ditawarkan: J&T dan Shopee Express

Daftar putih ada di **`src/lib/mengantar-estimate.ts`** (`ALLOWED_COURIER_IDS` = `JT` dan, sejak
2026-10-02, **`spx`** = Shopee Express). Kurir pilihan pembeli mengalir utuh sampai Mengantar:

- Checkout mengirim **`courierId`**; `orders/create` mencocokkan pasangan (gudang, harga, **kurir**)
  dengan tarif sah, fallback gudang hanya ke tarif kurir yang sama, dan `nama_ekspedisi` diisi dari
  tarif sah itu (`courierDisplayName`), bukan dari teks klien.
- Booking (`mengantar-shipment.ts`) dan pembatalan penjemputan (`mengantar-cancel.ts`) membaca kurir
  dari `nama_ekspedisi` lewat `courierIdFromLabel()`; kosong/tak dikenal → `JT` (pesanan lama).
- **SPX menurut docs sandbox.mengantar.com:** `dropOff` hanya bila SPX Drop Off aktif (kita pakai
  `scheduledPickup`); `time_id` divalidasi ke slot penjemputan SPX hari itu; sandbox SPX hanya
  menerima origin Jakarta. **Booking & pembatalan SPX BELUM diuji** — catat di Testing Mengantar.
- Tautan cek resi J&T & SPX (resi terisi otomatis): `courier-tracking-url.ts`, dipakai tombol Cek Resi di `/track`.

Menambah kurir lain = tambah satu entri di `ALLOWED_COURIER_IDS` + `COURIER_DISPLAY_NAMES`, lalu uji
booking & pembatalannya.

- **Kode kurir J&T = `JT`** — dua huruf kapital, TANPA `&` dan tanpa spasi. Terverifikasi lewat
  probe 4 rute; respons `allEstimatePublic` memuat 16 key (`JNE, JNECargo, SiCepat, SiCepatCargo,
  SAP, SAPLite, SapCargo, iDexpress, iDlite, JT, lion, iDexpressCargo, anteraja, paxel, Ninja,
  pos`; per 2026-10-02 juga `spx`). Nama `"J&T"` hanya ada di `COURIER_DISPLAY_NAMES` (label kita)
  dan di `orders.nama_ekspedisi` — **bukan** di respons Mengantar.
- **Respons cek ongkir TIDAK punya field `nama_ekspedisi`/`jenis_layanan`.** Bentuknya objek
  ber-key kode kurir: `{ data: { JT: { estimatedPrice, estimatedSpecialPrice, estimatedDate, unsupported } } }`.
  Kolom `nama_ekspedisi`/`jenis_layanan` adalah kolom tabel `orders` kita. Jadi filter
  "nama_ekspedisi mengandung J&T" tidak akan cocok apa pun.
- **Dicocokkan EKSAK (`id === 'JT'`), bukan substring `includes('jt')`** — pencocokan longgar akan
  menyambar key baru yang kebetulan memuat huruf itu, dan pembeli ditawari layanan yang booking-nya
  belum kita dukung.
- **Penyaringan DI SISI SERVER**, di `warehouse-shipping.ts` sebelum respons dikirim. Kurir lain
  tak pernah melewati batas jaringan — tak ada kedipan daftar kurir lain di UI.
- **Daftar kosong → `reason: 'NO_JT_SERVICE'`** (dulu `NO_COURIER_AVAILABLE`), dan checkout
  menampilkan *"Maaf, J&T tidak melayani pengiriman ke alamat ini saat ini."* Dibedakan dari
  `ESTIMATE_UNAVAILABLE` yang layak dicoba ulang.
- **Opsi termurah AUTO-SELECTED** saat dimuat (`selected` masih null). Nama kurir cuma satu, jadi
  memaksa buka-sheet-lalu-Konfirmasi adalah langkah kosong. Sheet tetap ada karena dengan beberapa
  gudang J&T muncul **beberapa kali dengan tarif berbeda**.
- **`optionKey()` = `warehouseId::courierId`.** WAJIB gabungan: daftar adalah gabungan beberapa
  gudang, jadi semua baris ber-id `JT`. Memakai `courier.id` saja menyebabkan duplicate React key
  DAN `find()` mengembalikan baris pertama — buyer melihat tarif gudang A tapi ordernya diarahkan
  ke gudang B.
- **SATU baris per kurir (termurah) yang dikirim ke pembeli** — `cheapestPerCourier()` diterapkan di
  `/api/mengantar/shipping/options` sebelum respons. Tanpa ini, produk yang stoknya ada di beberapa
  gudang memunculkan dua baris berlabel **persis sama** (`"J&T"`, estimasi sama) yang hanya beda
  harga, tanpa cara apa pun bagi pembeli membedakannya — dan tak ada alasan seseorang memilih yang
  lebih mahal. Gejalanya baru telanjang setelah kurir difilter J&T saja; sebelumnya tersamar di
  antara 16 nama kurir.
  **Daftar LENGKAP tetap disimpan di cache** `shippingOptionsKey` — `orders/create` memakainya untuk
  jatuh ke gudang termurah BERIKUTNYA bila gudang pilihan gagal verifikasi stok. Men-dedupe sebelum
  cache akan menghapus jalur fallback itu.
- Route `GET /api/mengantar/shipping/estimate` (satu gudang) masih ada untuk pemanggil lama, tapi
  TIDAK menerapkan daftar putih kurir. Jangan dipakai untuk checkout.

### Booking Kurir (`POST /order`) — TERPASANG

| Berkas | Peran |
|---|---|
| `src/lib/mengantar-shipment.ts` | **satu pintu** `POST /order` (server-only, memegang API key) |
| `src/lib/shipment-booking.ts` | orkestrasi: panggil Mengantar → catat hasil ke pesanan |
| `src/app/api/webhooks/xendit/route.ts` | pemicu NYATA, di dalam `handlePaid()` |
| `src/app/api/dev/simulate-payment/route.ts` | pemicu SIMULASI, **development-only** |
| `supabase/migrations/20260820130000_add_orders_shipment.sql` | kolom `shipment_status/error/booked_at` |

Kontrak terverifikasi terhadap sandbox:

```
POST {MENGANTAR_BASE_URL}/api/public/{MENGANTAR_API_KEY}/order
{ "courier": "JT",
  "pickup": { "type": "scheduledPickup", "volume": "volumeMotor",
              "address_id": "<MENGANTAR_STORE_ADDRESS_ID>", "time_id": "<getTodayPickupTimeId()>" },
  "orders": [{ "goodsValue": 46000, "customerName": "…", "customerPhone": "08…",
               "customerAddress": "<detail jalan saja>", "customerAddressDataId": "<destination_id>",
               "parcelContent": "…", "weight": 1, "quantity": 1 }] }
```

Respons: `{ success, data: [ { _id, cnote_no, ORDER_ID, SERVICE_CODE, batch_id, … } ], batch,
batch_id, courier, errors: [], ordersClosedDestination: [] }`

**Tiga nomor, tiga kegunaan berbeda — ketiganya disimpan sejak migration `20260909120000`:**

| Field | Kolom `orders` | Dipakai untuk |
|---|---|---|
| `cnote_no` | `no_tracking` | melacak (`GET /order?tracking_id=`), tercetak di label paket |
| `_id` | `mengantar_order_object_id` | **membatalkan** (`DELETE /order`, field `ids`) |
| `ORDER_ID` | `mengantar_order_id` | membatalkan, jalur alternatif (field `orderIds`) |
| `batch_id` | `mengantar_batch_id` | `DELETE /batch` — membatalkan sebatch sekaligus |

⚠️ **`DELETE /order` tidak menerima nomor resi.** Menyimpan `cnote_no` saja — yang dilakukan kode
ini sampai 2026-09-09 — membuat pembatalan mustahil tanpa lebih dulu menanyakan `_id`-nya balik ke
Mengantar. Lihat "Membatalkan penjemputan — status pengerjaan" di bagian pembatalan pesanan.

⚠️ **`batch_id`, bukan `batch`.** `batch` adalah kode terbaca (`"26013014BBQFMM"`); `DELETE /batch`
meminta ObjectId. Versi awal menyimpan `batch` — kolomnya terisi rapi tapi pembatalan batch akan
tetap gagal, kegagalan yang paling sulit terlihat.

```
DELETE {MENGANTAR_BASE_URL}/api/public/{MENGANTAR_API_KEY}/order
{ "courier": "JT", "ids": ["6a8fa18a0088b39607d5a991"] }
```

Respons: `{ success, message, deletedCount, deletedOrderIds, deletedOrderIdsHumanReadable }`.
Dipanggil `src/lib/mengantar-cancel.ts`, lewat alur pembatalan OMS. Terverifikasi terhadap sandbox
2026-09-09; batas waktunya setelah paket dijemput masih belum diketahui (lihat bagian pembatalan).

- **⚠️ `courier` harus `"JT"` KAPITAL.** Huruf kecil `"jt"` ditolak `400 {"message":"Invalid courier"}`
  — sudah diuji. Kebetulan sama dengan key di cek ongkir, jadi satu konstanta.
- **Nomor resi = `data[0].cnote_no`** (mis. `JO9303785004`). `jenis_layanan` diisi dari
  `data[0].SERVICE_CODE` (mis. `REG`).
- **`success: true` BUKAN jaminan sukses.** Mengantar bisa menaruh order bermasalah di `errors` /
  `ordersClosedDestination` sambil tetap `success: true` — keduanya diperiksa
  (`collectPartialErrors`) dan dianggap **gagal**.
- **`customProducts` = tabel produk di label resi** (sejak 29 Nov 2026,
  `src/lib/mengantar-custom-products.ts`; kontrak: [create-order.md](https://api-public.mengantar.com/docs/id/create-order.md)).
  Satu baris per produk (`name` = **SKU** sejak 1 Des 2026 agar gudang mudah mencocokkan saat
  packing — tanpa `variant`, karena SKU varian sudah membedakannya; SKU kosong → nama produk +
  `variant`. **Deskripsi Paket `parcelContent` juga berisi SKU**: "JumlahX SKU" dipisah koma, mis.
  `2x NT-POC-BUAH500, 1x NT-PKT-CABE`, maks. 100 karakter — terbukti di sandbox 1 Des 2026 bahwa
  label standar Mengantar hanya mencetak Deskripsi Paket, bukan tabel customProducts), `qty`,
  `weight` kg per satuan; `price` sengaja tidak
  dikirim karena dokumentasinya bertentangan soal field itu). Dua syarat Mengantar, pelanggarannya
  = seluruh booking ditolak 400: **`quantity` = Σ qty** dan **`weight` = Σ qty × weight**.
  Berat pesanan tetap = berat yang dikutip ke pembeli (`shippingWeightKg`); selisih pembulatan &
  minimal 1 kg dititipkan ke satu baris, dan Σ dijaga tak pernah melebihi berat yang dikutip.
  Bila tak bisa disusun aman, booking jatuh ke bentuk lama (tanpa customProducts, `quantity` 1).
- **`quantity` = jumlah barang** (dokumentasi Mengantar), bukan koli. Catatan lama di sini
  ("jumlah KOLI, mengirim total pcs ditagih beberapa paket", 20 Agt 2026) tak pernah punya sumber
  atau bukti uji. Apakah ongkir berubah saat `quantity > 1` dibuktikan lewat booking sandbox PR #143
  (bandingkan ongkir yang dikutip dengan potongan saldo).
- **`weight` dihitung ulang server** dari `products.berat` (bukan dari client, bukan dari
  `order_items` yang tak menyimpan berat). `goodsValue` dari `SUM(price × qty)` `order_items` —
  bukan `totalAmount` yang sudah memuat ongkir & dikurangi diskon.
- **`customerAddress` hanya detail jalan.** Kota/kecamatan/kelurahan di-resolve Mengantar dari
  `customerAddressDataId`.

Penanganan kegagalan (poin penting — uang pembeli sudah masuk):

- Pesanan **TETAP tersimpan**. Yang ditandai: `shipment_status = 'FAILED'` + `shipment_error`
  (alasan + detail), resi TIDAK disentuh. Tabel Pesanan OMS menampilkan badge merah
  **"Booking gagal"** di kolom No. Resi (tooltip = pesan errornya), dan CSV ekspor punya kolom
  **"Status Booking Kurir"**.
- `shipment_status` **NULL ≠ FAILED**: NULL = belum pernah dicoba (pesanan lama / belum dibayar).
  Tanpa pembedaan ini resi kosong tak bisa dibedakan dari pesanan yang memang belum waktunya.
- **Idempoten**: resi yang sudah terbit tak pernah diganti resi baru (paket fisiknya sudah
  berlabel). Callback ulang → `ALREADY_BOOKED`.
- **Satu pembayaran = DUA callback serentak** (`payment_session.completed` + `payment.capture`,
  terukur 0,17 detik berselisih pada 2026-10-05). Dua penjaga mencegah booking ganda:
  1. `claimPaidTransition` — perpindahan ke Lunas adalah compare-and-swap; hanya callback yang
     menang yang membooking kurir dan mengirim `purchase` GA4.
  2. `claimShipmentBooking` — `shipment_status = 'BOOKING'` dipasang sebelum `POST /order`, dengan
     syarat belum ber-resi dan status NULL/FAILED. Butuh migration `20261005120000`; tanpa itu
     booking tetap jalan tanpa kunci (dicatat di log).
  Pemeriksaan "sudah Lunas?" dari baris yang dibaca lebih dulu BUKAN penjaga — dua callback
  serentak sama-sama lolos dari sana.
- **Booking yang terputus dilanjutkan (audit U5, 19 Nov 2026).** Webhook membooking kurir SEBELUM
  membalas gateway; bila fungsinya mati di tengah, pesanan tertinggal Lunas tanpa resi. Tiga lapis:
  1. `maxDuration = 60` di kedua webhook dan cron `mengantar-pickup` (timeout terburuk ±40 dtk).
  2. Kunci `BOOKING` dicap waktu (`shipment_booking_started_at`, migration `20261119120000`) dan
     basi setelah 10 menit (`SHIPMENT_BOOKING_STALE_MS`, `lib/shipment-actions.ts`).
  3. Notifikasi ulang gateway untuk pesanan yang sudah Lunas tapi `needsBookingResume` (Diproses,
     tanpa resi, shipment NULL atau BOOKING) memanggil booking lagi; kunci yang masih baru ditolak.
     Tombol Booking ulang juga terbuka untuk kunci basi.
  Mengambil alih kunci basi aman: kunci idempotensi `POST /order` (invoice + `shipment_attempt`)
  sama dengan percobaan yang mati, jadi Mengantar mengembalikan order yang sudah terbentuk.
  Yang TIDAK dilanjutkan: event `purchase` GA4/Meta yang belum sempat terkirim (risiko ganda).
- **Penolakan kurir ber-`success: true`** (item `status: "error"` tanpa `cnote_no`) → alasan
  `courier-rejected`, `_id` dan alasannya disimpan di `shipment_error`
  (`src/lib/mengantar-booking-response.ts`). Saldo tidak terpotong untuk kiriman seperti ini.
- **Saldo Mengantar kurang** (MGT-91, 3 Des 2026): Mengantar TIDAK menolak — menjawab `success: true`
  dengan pesanan `isPaid: false`, `status: "active"`, tanpa `cnote_no` ("Belum Dibayar" di dashboard).
  Dikenali sebagai alasan `unpaid-balance` (`lib/mengantar-order-doc.ts`), identitas Mengantar
  (`ORDER_ID`/`_id`/`batch_id`) TETAP disimpan, kunci idempotensi tak diganti, dan **Booking ulang
  diblokir**: kunci lama hanya memutar ulang jawaban tanpa resi, kunci baru membuat pesanan kedua.
  OMS & lonceng menulis "Saldo Mengantar tidak cukup" + langkahnya: **isi saldo → tombol "Bayar &
  terbitkan resi"** di OMS (`POST /api/oms/shipments/pay-unpaid` → Mengantar `POST /order/pay-unpaid`
  dengan `batch_id` tersimpan; BERBAYAR, admin + konfirmasi, lewat `mengantarWriteHost()`). Top-up
  saja TIDAK membayar otomatis. Dashboard Mengantar sengaja tak dipakai lagi: CS yang membuat pesanan
  BARU di sana selagi pesanan Belum Dibayar masih ada = kirim/resi ganda (keputusan pemilik 4 Des 2026).
  Pay unpaid tak pernah membuat pesanan baru dan melewati batch yang sudah lunas (tak ditagih dua
  kali). Resi 1 → dicatat langsung; selain itu dibaca ulang lewat ORDER_ID. Cadangan: **"Cek resi di
  Mengantar"** (`POST /api/oms/shipments/check-awb` → `GET /order?order_id=`, BACA/gratis) untuk
  pesanan yang terlanjur dibayar di dashboard atau batch-nya tak tersimpan.
- **Kegagalan booking TIDAK membuat webhook membalas non-2xx.** Pembayarannya sah dan sudah
  tercatat; mengulang callback tak memperbaiki alamat yang salah, hanya menumpuk percobaan booking.
- `BOOKED_BUT_NOT_SAVED` = resi terbit di Mengantar tapi gagal tercatat. Paling berbahaya (tak ada
  jejak) → dicatat sekeras mungkin di log.
- Kolom `shipment_*` belum di-migrate → `updateShipment` **tetap menyimpan resi** lewat fallback
  `PGRST204`/`42703`, hanya status booking yang tak tercatat.

**⚠️ Ongkir yang dikutip vs biaya booking bisa BEDA bila `MENGANTAR_PICKUP_ORIGIN_ID` kosong.**
`POST /order` tak punya field origin — Mengantar menagih dari `pickup.address_id`. Terbukti pada
`INV-20260820-4876`: gudang pemenuh Surabaya, dikutip Surabaya→Kemayoran Rp18.000, ditagih
Cengkareng→Kemayoran ±Rp25.000. Selisihnya keluar dari saldo Mengantar dan **tak tercatat di pesanan
mana pun** (tabel `orders` tidak punya kolom ongkir sama sekali — lihat ROADMAP.md).
Penyelarasannya: bagian "Origin gudang vs alamat pickup" di atas.
- **Belum ada call site.** Booking kurir belum dibuat, jadi `getTodayPickupTimeId()` belum dipanggil
  dari alur order mana pun. Saat booking dikerjakan, panggil dari route handler
  (`POST /api/orders/create` atau endpoint booking terpisah) — **bukan** Server Action; project ini
  tidak memakai Server Action sama sekali.

### Berat Kirim — SATU PINTU di `src/lib/shipping-weight.ts`

**Berat produk disimpan GRAM (integer) di `products.berat`, tapi Mengantar meminta KILOGRAM.**
Konversi hanya boleh terjadi lewat `src/lib/shipping-weight.ts` — jangan pernah membagi 1000
sendiri di komponen atau route. Salah satuan bukan galat kecil: mengirim gram apa adanya membuat
ongkir **1000× lebih mahal** (terbukti: `weight=1` → JNE Rp30.000, `weight=1000` → Rp30.000.000).

- **Rumus**: `totalBerat = SUM(berat_produk × quantity)` gram → `shippingWeightKg()` → kg, minimum
  1 kg, dibulatkan 2 desimal (agar kunci cache `shippingOptionsKey` stabil, bukan `3.3299999…`).
- **Produk hadiah promo IKUT ditimbang** — barangnya tetap dikirim fisik. Mengabaikannya membuat
  ongkir yang dikutip lebih murah dari tarif kurir sebenarnya.
- **`berat` NULL/tak valid → `DEFAULT_WEIGHT_GRAM` (1000 g/pcs)**, yaitu perilaku persis sebelum
  fitur ini ada. Angka ini **bukan** penanda "belum diisi" — untuk itu pakai `isWeightUnset()`,
  jangan membandingkan `berat === 1000` (produk yang beratnya memang 1 kg akan salah dibadge).
- **JANGAN membulatkan kg sendiri.** Mengantar sudah menerapkan aturan kurir Indonesia
  ">0,3 kg dibulatkan ke atas" di sisi server: kg ditagih = `ceil(kg − 0,3)`, minimum 1
  (terverifikasi: 1,3 → 1 kg; 1,31 → 2 kg; 2,3 → 2 kg; 2,31 → 3 kg). Membulatkan ganda hanya
  membebani buyer satu kilogram ekstra yang tak pernah ditagih kurir.
- **Reaktivitas**: `shippingWeight` di `/checkout` adalah `useMemo` atas item cookie
  (`useSyncExternalStore`) → berubah otomatis saat isi keranjang/quantity berubah, dan
  `ShippingOptions` memakainya sebagai dependency efek fetch → ongkir ikut di-refresh sendiri.
  **Jangan tambah pemicu manual.**
- **Server TIDAK memercayai berat dari client.** `POST /api/orders/create` menghitung ulang
  (`serverWeight`) dari `products.berat` di DB. Kalau berat dipercaya dari payload, pembeli bisa
  mengirim berat kecil untuk ongkir murah sementara kurir menagih tarif berat sebenarnya —
  selisihnya ditanggung toko. Field `weight` di payload masih diterima demi klien lama tapi
  **diabaikan**.
- **Saat booking kurir dikerjakan nanti**: hitung berat dari `order_items` di DB memakai modul yang
  sama, JANGAN dari nilai apa pun yang dikirim client saat checkout.
- **Catatan pra-ada**: kunci cache ongkir di client memakai `shippingItems` **tanpa** item hadiah
  promo, sedangkan server memakai `requirements` **dengan** item hadiah. Bila ada promo hadiah aktif,
  lookup cache fallback pemilihan gudang tak akan cocok dan turun ke `resolveWarehouseForOrder`
  (aman, tapi kurang optimal). Bukan akibat fitur berat — sudah begitu sebelumnya.

### Webhook Status Paket — `POST /api/webhooks/mengantar` (29 Nov 2026)

Kontrak resmi: [webhook.md](https://api-public.mengantar.com/docs/id/webhook.md). Mengantar
MENDORONG `{ cnote_no, order_id, courier, service_code, status_category }` setiap status paket
berubah; tiga pemicu lama (sinkron saat halaman Pesanan OMS dibuka, `/track`, cron `sync-delivered`)
tetap jalan sebagai jaring pengaman karena pengiriman webhook best effort.

- **Tanda tangan wajib** (`lib/mengantar-webhook.ts`): HMAC-SHA256 hex atas `{x-timestamp}.{isi
  mentah}` dengan `MENGANTAR_WEBHOOK_SECRET`, dibandingkan waktu-konstan; `x-timestamp` (milidetik)
  maksimal 5 menit. Salah/basi → 401 tanpa menyentuh DB. Isi MENTAH — JSON yang di-parse lalu
  diserialisasi ulang tak akan cocok. Contoh uji resmi dokumentasi ada di unit test.
- **Satu aturan dengan sinkron OMS** (`lib/courier-status-sync.ts`): pesanan dicari dari
  `orders.no_tracking` (syarat sama: Lunas + Diproses/Dikirim). DELIVERED → `delivered_at` dikunci +
  Diproses → Dikirim; PICKED UP / ON DELIVERY → Dikirim; tak pernah otomatis Selesai.
  CANCELED/CANCELLED hanya dicatat — pembatalan tetap keputusan admin.
- **⚠️ UNDELIVERED** memuat kata "delivered"; tanpa entri khusus di `COURIER_STATUS_MAP` paket yang
  GAGAL diantar dianggap diterima (membuka hak ulasan). Entri itu sengaja di atas 'delivered'.
- **⚠️ Scan hub J&T "Paket Telah Diterima Oleh DC_SUKOLILO"** juga memuat "diterima". Penerima
  berkode garis bawah (DC_…, SUB_GATEWAY, TH_…) = gudang sortir → tahap Dikirim, bukan diterima
  (`SCAN_HUB_DITERIMA` di `lib/tracking.ts`, ditemukan 1 Des 2026 pada INV-20261201-V8FPYS67).
- **Penjemputan gagal tak punya status webhook sendiri.** SPX 1 Des 2026: riwayat pelacakan memuat
  "Pesanan gagal di-pick up . Segera jadwalkan ulang pick up pesanan." pukul 13.03, tapi webhook
  yang datang 13.19 hanya `PENDING PICKUP`. Karena itu `PENDING PICKUP` pada pesanan Diproses
  membaca riwayat (`fetchTrackingDetail(awb, { fresh: true })`) lalu `applyCourierLabels` mengisi
  `orders.pickup_failed_at` → notifikasi `gagal_pickup` di lonceng OMS (KRM-20). Pola kalimatnya
  di `PENJEMPUTAN_GAGAL` (`lib/tracking.ts`); kalimat J&T belum pernah teramati.
- **Jawaban**: semua kiriman SAH dijawab 200, termasuk yang diabaikan (resi bukan milik toko, status
  yang tak menggerakkan apa pun). Mengantar MENJEDA webhook setelah 20 gagal beruntun dalam 24 jam
  (aktifkan lagi di Pengaturan → Integrasi → Webhook), jadi galat hanya untuk salah konfigurasi
  (500, secret kosong) dan penulisan status yang gagal (500, minta diulang).
- **Pemasangan**: isi env `MENGANTAR_WEBHOOK_SECRET` dulu, baru Webhook URL — secret muncul setelah
  URL pertama kali disimpan (kode verifikasi email akun), jadi urutannya: simpan URL → salin secret
  ke Vercel → redeploy. Sandbox & production punya secret sendiri.
- **Uji sandbox**: `POST {sandbox}/api/public/{KEY}/order/simulation` `{ courier, trackingId,
  statusCategory: ON DELIVERY | DELIVERED | RTS }` memindahkan status satu pesanan sandbox dan
  mengirim satu webhook ([simulate-order-status.md](https://api-public.mengantar.com/docs/id/simulate-order-status.md)).
  Hanya ada di sandbox (production 404); API key di URL → dijalankan pemilik, bukan asisten.

## Validasi Form Checkout (client-side)

Section Alamat Pengiriman divalidasi di client sebelum request order dikirim. Logika terpusat di
`src/lib/checkout-validation.ts` (`validateAddress`) + helper `phone.ts` & `email.ts`:

- **Nama**: min 3 karakter. **Alamat lengkap**: min 10 karakter.
- **Telepon** (`phone.ts`): hanya angka (non-digit diblok saat mengetik via onKeyDown/onChange),
  wajib diawali `08`, panjang 10–12 digit. Disimpan sebagai angka bersih `08xxxxxxxxx`.
- **Email** (`email.ts`): **WAJIB**, dikembalikan ke form pada 2026-08-31. Regex sengaja sederhana
  (ada `@`, domain bertitik, TLD ≥ 2 huruf, tanpa spasi, maks 254 karakter) — bukan RFC 5322 penuh,
  karena format seketat apa pun tak bisa membuktikan kotak suratnya ada; tugasnya hanya menolak yang
  jelas salah ketik. **Dinormalisasi ke huruf kecil + trim** (`normalizeEmail`) sebelum disimpan
  DAN sebelum dipakai mencari; tanpa itu `Budi@Gmail.com` saat checkout dan `budi@gmail.com` saat
  melacak menjadi dua identitas berbeda. Di UI, kotaknya menampilkan teks apa adanya saat mengetik
  lalu disamakan ke bentuk ternormalisasi saat `onBlur`.
  `getEmailError` mengembalikan pesan spesifik per jenis kesalahan ("Email harus mengandung tanda @",
  "Domain email harus mengandung titik…"), bukan satu pesan generik.
- **Domain email dicek lewat DNS** (`lib/email-domain.ts`, sejak 2026-10-09). Format lolos ≠ email
  bisa menerima surat: `budi@glaim.com` atau `@tidakada.xyz` dulu lolos, pesanan terbuat, tagihan
  Xendit terkirim ke kotak surat yang tak ada, dan pembeli tak bisa melacak pesanannya sendiri.
  - Dua titik pemeriksaan, fungsi yang sama: **(1)** saat field email blur, form memanggil
    `POST /api/email/check-domain` dan menampilkan **pesan kecil merah di bawah field**
    (`EMAIL_DOMAIN_NOT_FOUND_MESSAGE`) — tanpa popup; **(2)** `/api/orders/create` memeriksa ulang
    dan menolak `422 { code: 'EMAIL_DOMAIN_NOT_FOUND' }` sebelum stok dipotong; checkout lalu
    menampilkan toast + fokus ke field email.
  - **Ragu = loloskan.** Hanya NXDOMAIN, null MX (RFC 7505), atau tanpa MX + tanpa A/AAAA yang
    dianggap `no-mail`. Timeout (1,5 dtk), SERVFAIL, galat jaringan, rate limit → diloloskan.
  - Domain populer (gmail, yahoo, outlook, icloud, dst.) dijawab tanpa DNS; jawaban pasti
    di-cache per instance (ok 6 jam, no-mail 30 menit). Rate limit `EMAIL_DOMAIN_CHECK_IP` 20/menit.
  - **Batas**: salah ketik ke domain yang TERDAFTAR dan punya server email (mis. `gmial.com` bila
    domain itu punya MX) tetap lolos — hanya email verifikasi yang bisa menutupnya.
- **Alamat**: wajib dipilih dari search Mengantar (`destination_id` tidak boleh kosong).
- **Kurir**: wajib dipilih (`selected_courier`).
- Tombol "Bayar Sekarang": disabled-visual + **guard di handler** (bukan hanya atribut `disabled`).
  Saat ditekan tapi belum lengkap → toast + auto-scroll ke field pertama yang invalid + border merah.

## Email Konfirmasi Pesanan

> **Update 2026-08-31**: form checkout **mengumpulkan email lagi** dan field itu WAJIB. Order baru
> mengirim `customerEmail` berisi nilai asli ke `/api/orders/create` → tersimpan di kolom
> `orders.email`. Fitur kirim email otomatis di bawah ini **masih roadmap**, tapi kini sudah punya
> alamat tujuan. Email juga menjadi kunci pencarian SELURUH layanan pesanan guest (lacak, batalkan, review)
> — lihat "Layanan Pesanan Guest".
>
> ⚠️ **Nama kolomnya `email`, BUKAN `customer_email`.** Migration
> `20260624120000_add_orders_customer_email.sql` menyebut `customer_email`, tapi kolom itu **tak
> pernah ada** di database (`.eq('customer_email')` → `42703 undefined_column`). Kolom `email` sudah
> ada sejak tabel dibuat dan itulah yang diisi RPC `create_order_with_items` lewat `p_email`. File
> migration itu mendeskripsikan kolom yang tak pernah dibuat — jangan dijadikan acuan.
>
> **Pesanan lama ber-email NULL** (dibuat selama field email absen) tidak bisa dilacak lewat
> `/track-order`, `/cancel-order`, maupun `/review`; ketiganya mengarahkan pembelinya ke jalur
> yang masih berbasis nomor invoice (pencarian /track, atau tautan bertoken pada bukti pesanan).

- Template HTML: **`src/emails/order-confirmation.html`** — table-based + inline CSS (kompatibel
  Gmail/Outlook/Mail iOS), fluid `max-width:600px; margin:0 auto`, palet brand (`#46b33c`).
- Placeholder backend: `{{logo_url}}`, `{{order_id}}`, `{{item_list}}`, `{{total_price}}`,
  `{{tracking_url}}`, `{{cancel_url}}`. **Email wajib URL absolut** (path relatif hanya untuk preview).
- Aset gambar email di **`public/images/email/`** (mis. `logo-infarm.png`; lihat README folder tsb).
- Preview lokal: **`/dev/email-preview`** (route handler membaca file template + isi placeholder
  dengan data contoh). Hanya untuk development.
- Kolom **`email`** (TEXT, nullable) di tabel `orders` — nullable dipertahankan karena pesanan lama
  memang tak punya nilainya; order baru selalu mengisinya. `saveOrder` punya fallback aman bila
  kolom belum di-migrate (cek kode error `PGRST204`/`42703`).

## Paket & Combo dan Promosi (OMS + Storefront)

Dua fitur OMS yang sudah Supabase + tampil real di storefront keranjang. Pola data sama seperti
produk/order: tipe di `src/types/*`, akses di `src/lib/mock-db/*` (server-only via `createAdminClient`),
validasi server di `src/lib/*-validation.ts`, UI lewat API Routes (BUKAN server action).

### Paket & Combo
- **Tabel**: `product_combos` + `product_combo_items` (FK `combo_id` ON DELETE CASCADE).
  Item menyimpan **snapshot** `name`/`unit_price` (tanpa FK ke products). Harga normal TIDAK
  disimpan — dihitung dari `calcNormalPrice(items)` (`src/types/combo.ts`).
- **OMS**: `/oms/dashboard/paket-combo` (daftar), `.../baru`, `.../[id]/edit` (form bersama `ComboForm`).
  Data via `src/lib/mock-db/combos.ts` + API `/api/combos/{create,update,delete,toggle,list}`.
- **Produk utama — cross-sell SATU ARAH (2026-09-18)**: `product_combo_items.is_primary`
  (migration `20260918120000`) menandai satu anggota sebagai produk utama, dan
  **paket hanya tayang di halaman detail produk itu** (`comboShowsOnProduct`, `src/types/combo.ts`).
  Sebelumnya paket tayang di halaman SETIAP anggotanya, jadi paket "A + B" ikut memajang dirinya di
  halaman B — padahal margin B bisa tipis dan B lebih cocok disandingkan produk lain.
  - **Tepat satu** produk utama per paket, dijaga tiga lapis: radio di `ComboForm`, `validateComboInput`
    (`src/lib/combo-validation.ts`), dan index unik parsial `product_combo_items_primary_idx`.
  - Migration mengisi data lama dengan anggota ber-subtotal terbesar; pemilik toko bisa memindahkannya
    lewat form. Daftar OMS menampilkan baris "Tayang di: <produk>".
  - Paket **tanpa** produk utama (mis. lingkungan yang migrationnya belum dijalankan) jatuh ke perilaku
    lama — tayang di semua anggotanya — bukan hilang dari etalase.
- **Harga per produk (2026-09-18)**: `product_combo_items.deal_price` (migration `20260918140000`) =
  harga SATUAN produk itu **di dalam paket**. Admin tidak lagi mengetik harga paket:
  `combo_price` = Σ (`deal_price` × `quantity`), dihitung ulang server di `validateComboInput`
  (`comboPrice` kiriman client diabaikan).
  - Sebelumnya potongan dibagi PROPORSIONAL ke semua produk, jadi produk bermargin tipis ikut
    menanggung diskon. Sekarang potongan bisa ditumpuk di produk bermargin tebal.
  - `allocateComboPrices` (`src/lib/promo-cart.ts`) memakai `deal_price` **hanya bila** semua anggota
    punya dan jumlahnya persis `combo_price`; selain itu jatuh ke pembagian proporsional lama. Satu
    harga paket tetap satu sumber kebenaran (SEC-033).
  - `deal_price` NULL = paket lama; **tidak** diisi oleh migration (menuliskan hasil pembagian
    proporsional ke DB berisiko meleset dari perhitungan kode). Terisi sendiri saat paket disimpan
    ulang lewat OMS.
  - Form OMS jadi dua kolom: **Produk Utama** (kiri) dan **Pasangan Produk** (kanan), tiap
    baris punya qty + harga di paket + subtotal; ringkasan bawah menampilkan harga gabungan satuan
    (dicoret), harga combo hasil penjumlahan, lalu hemat.

### Promosi
- **Tabel**: `promotions` (kolom: `type`, `min_purchase`, `free_product_id`/`free_product_name`
  [snapshot], `discount_value`, `start_at`/`end_at`, `progress_message`, `is_active`).
  `type` ∈ `free_shipping | free_product | discount_nominal | discount_percent`.
  Status **Kedaluwarsa TIDAK disimpan** — dihitung dari `end_at` (`isPromotionExpired`).
- **OMS**: `/oms/dashboard/promosi` (daftar + filter Aktif/Nonaktif/Kedaluwarsa, badge "Stok Habis"
  bila produk hadiah free_product stoknya 0), `.../baru`, `.../[id]/edit` (form bersama `PromotionForm`,
  detail hadiah kondisional + preview pesan `{sisa}`). Data via `src/lib/mock-db/promotions.ts` +
  API `/api/promotions/{create,update,delete,toggle,list}`.

### Tampil di keranjang (storefront)
- Endpoint **publik server-filtered**: `GET /api/promotions/active` (hanya `is_active` & belum
  kedaluwarsa, urut `min_purchase` ASC) dan `GET /api/combos/active` (hanya `is_active`).
  Query Supabase tetap server-only di route handler → tidak ter-expose ke client.
- Logika promo/combo keranjang murni di `src/lib/promo-cart.ts`:
  - `computePromoProgress` (progress bar + pesan `{sisa}` → rupiah; tercapai → pesan sukses)
  - `computePromoRewards` (agregasi hadiah tercapai: free_shipping → ongkir GRATIS,
    discount_nominal/percent → kurangi total, free_product → produk hadiah)
  - `selectRelevantCombos` (combo aktif, semua produk stok > 0, minimal 1 produk di keranjang,
    bukan yang semua produknya sudah di keranjang; urut relevansi, maks 3)
  - `allocateComboPrices` (bagi `combo_price` ke tiap produk; total ≈ harga combo)
- UI: `CartPromoList`, `CartComboList`, `CartPaymentSummary`. Tombol "Tambah Paket ke Keranjang"
  memakai `addComboToCart` (`cart-client.ts`) — produk yang sudah ada quantity-nya DISESUAIKAN,
  harga = harga combo, item ditandai `comboId`.
- **Section "Beli Kombo Lebih Hemat" di DETAIL produk** (`BundleOffer`, `components/product/`):
  tiap kartu combo punya **checkbox pojok kiri atas** — centang = seluruh produk combo masuk keranjang
  (`addComboToCart`, harga combo); uncheck = `removeComboFromCart(comboId)` (`cart-client.ts`).
  Status checked **disinkron reaktif** dengan isi keranjang (`useSyncExternalStore`) → tetap sinkron
  setelah reload. Rincian isi paket (nama ×qty) tampil di `<details>` collapsible (kartu tetap ringkas).
  Checkmark kanan = indikator status (hijau bila sudah di keranjang).
- Saat menuju checkout, snapshot promo/combo disimpan ke cookie `infarm_checkout_promo`
  (`setCheckoutPromo`, tipe `CheckoutPromoSnapshot`) untuk diteruskan ke order nanti *(wiring ke
  tabel orders masih roadmap)*.

## Skema Order & Checkout (Supabase) — sudah diperbarui

Tabel `orders` **memakai kolom Bahasa Indonesia** + tabel anak `order_items`. Enum di DB
Inggris, dipetakan ke label Indonesia di data layer (`rowToOrder`), jadi UI dashboard/track/cancel
tidak perlu berubah saat skema DB berganti.

- **`orders`** (kolom utama): `nomor_invoice` (unik), `email`, `no_telepon`, `nama_customer`,
  `jumlah_total`, `shipping_address`, `provinsi`/`kota`/`kecamatan`/`kelurahan`/`kodepos`,
  `nama_ekspedisi`, `jenis_layanan`, `no_tracking`, `id_transaksi`, `destination_id`,
  `status_pembayaran`, `order_status`, `created_at`.
- **`orders.metode_pembayaran`** (migration `20260828120000_add_orders_metode_pembayaran.sql`) —
  metode/channel yang BENAR-BENAR dipakai pembeli, apa adanya dari callback Xendit (`BCA`, `OVO`,
  `QRIS`, `ALFAMART`, …). Sebelum kolom ini, pilihan pembeli di halaman Xendit tak pernah kembali ke
  kita; `id_transaksi` tak memberi tahu cara bayarnya. **Diisi HANYA oleh webhook pembayaran**
  (`handlePaid`) — saat tagihan diterbitkan pembeli belum memilih apa pun. Jadi NULL = belum
  dibayar / kedaluwarsa / pesanan sebelum migration, **bukan** "datanya hilang". Tanpa CHECK daftar
  nilai: Xendit menambah channel kapan saja, dan constraint yang ketinggalan akan menggagalkan
  penyimpanan status LUNAS pesanan yang uangnya sudah masuk. **Tanpa backfill.**
- **`orders.paid_at`** (migration `20261123130000_orders_paid_at.sql`, SRS BYR-16) — kapan uang
  masuk, untuk laporan bulanan & rekonsiliasi tim FAT. Ditulis bersama status Lunas di
  `claimPaidTransition` / `recordPaymentAfterCancel` (ikut syarat compare-and-swap, jadi callback
  kembar tak menggesernya). Nilainya `settlement_time` Midtrans (format `YYYY-MM-DD HH:mm:ss` dalam
  WIB, dibaca `midtransTimeToIso` → `+07:00`); bila tak ada, waktu server. Ini penting untuk cron
  `expire-orders`, yang bisa menemukan pembayaran berjam-jam kemudian. **Jangan** isi dari
  `created_at` — itu tanggal pesanan dibuat, dan laporan akan tampak lengkap padahal salah bulan.
  Pesanan sebelum 23 Nov 2026 = NULL; bila perlu, isi dari Get Status / ekspor Midtrans.
- **`order_items`**: `order_id` → `orders.id`, `product_id` (nullable — dummy non-UUID → null),
  `quantity`, `price_at_purchase` (**snapshot harga saat beli**, bukan harga produk sekarang).
- **Enum ↔ label**:
  - `status_pembayaran` `PENDING|PAID|FAILED` ↔ `Menunggu|Lunas|Gagal`
  - `order_status` `PENDING|PROCESSING|SHIPPED|COMPLETED|CANCELLED` ↔
    `Menunggu Pembayaran|Diproses|Dikirim|Selesai|Dibatalkan`
- **Checkout atomik**: `POST /api/orders/create` → `saveOrder` (`src/lib/mock-db/orders.ts`) memanggil
  **RPC `create_order_with_items`** (`supabase/migrations/20260702120000_...`, plpgsql `security definer`):
  dalam SATU transaksi — insert `orders` + `order_items` + kurangi `products.stock`. Stok salah satu
  produk kurang → `raise exception 'INSUFFICIENT_STOCK:<nama>'` → **seluruh transaksi rollback**;
  app melempar `OrderStockError` ("Stok produk … tidak mencukupi").
- **Nomor invoice**: `generateInvoiceNumber()` = `INV-{YYYYMMDD}-{8 karakter Crockford base32}`,
  mis. `INV-20260820-MW2S47ZX`. Unik via index `orders_nomor_invoice_key`; `saveOrder` retry
  beberapa kali bila tabrakan (unique violation).
  - **Dulu 4 digit desimal** (9.000 kemungkinan per tanggal) — bisa dienumerasi habis dalam
    hitungan menit, dan `/track` tidak memverifikasi kepemilikan apa pun. Sejak halaman itu juga
    menampilkan isi belanja + nominal (kartu Produk Dipesan), entropinya dinaikkan ke **40 bit**
    (≈1,1 × 10¹²). Sumber acak `crypto.randomUUID()`, BUKAN `Math.random()`.
  - Alfabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ` — tanpa I/L/O/U agar tak tertukar saat dibacakan;
    panjang tepat 32 supaya pemetaan 5-bit tidak berbias.
  - **Pesanan lama tetap bernomor 4 digit** dan tetap bisa dilacak. Format lama tak divalidasi di
    mana pun (hanya placeholder di `TrackSearchForm`), jadi keduanya hidup berdampingan.
- **Baris warisan**: `rowToOrder` pakai `orderId: nomor_invoice ?? id` (aman untuk baris lama
  tanpa `nomor_invoice`).

### Kunci idempotensi pembuatan pesanan (audit U3, SRS CHK-14)

Respons `POST /api/orders/create` yang hilang di jalan (sinyal putus, refresh, gateway timeout)
padahal pesanannya sudah tersimpan dulu berakhir dengan pesanan KEDUA saat pembeli menekan bayar
lagi — stok tertahan dua kali dan pembeli bisa membayar keduanya. PR #132 menutup putus SETELAH
respons diterima (penerbitan tagihan); ini menutup putus SEBELUMNYA.

- **Klien** (`src/lib/checkout-attempt.ts`): satu kunci acak (`crypto.randomUUID`) per ISI pesanan,
  disimpan di `sessionStorage` (`infarm_checkout_attempt`, selamat dari refresh). Kunci yang sama
  dipakai lagi hanya bila isinya sama persis dan jawaban sebelumnya TIDAK PASTI (koneksi putus, 5xx,
  409 `ORDER_IN_PROGRESS`). Jawaban pasti (2xx, atau 4xx lain) membuang kuncinya.
- **Server** (`src/lib/order-create-idempotency.ts` + tabel `order_idempotency_keys`, migration
  `20261111130000`): sidik isi = SHA-256 teks kanonik body tanpa kuncinya.
  - Di AWAL (sebelum cek ongkir/stok): kunci sudah berinvoice & isi sama → **200
    `{ invoice, replayed: true }`** (hanya nomor invoice); isi beda → **422
    `IDEMPOTENCY_KEY_REUSED`**; klaim masih berjalan → **409 `ORDER_IN_PROGRESS`**.
  - Tepat SEBELUM `saveOrder`: kunci DIKLAIM (insert; primary key menolak klaim kedua → klik
    kembar hanya satu yang sampai ke RPC). Berhasil → invoice dicatat di kunci. Gagal (stok, kuota
    promo, galat) → klaim DILEPAS supaya bisa dicoba lagi.
  - Klaim tanpa invoice lebih tua dari 2 menit = permintaan yang mati → boleh diambil alih.
- **Sengaja tabel terpisah, bukan parameter RPC `create_order_with_items`.** Celah yang tersisa:
  proses mati tepat di antara RPC sukses dan pencatatan invoice (milidetik), lalu diulang setelah
  2 menit → pesanan kedua. Menutupnya butuh mengubah RPC; risikonya tak sepadan.
- Kunci tak dikirim (klien lama) → perilaku lama. Kunci berbentuk salah → 422
  `IDEMPOTENCY_KEY_INVALID`. Tabel belum ada → jalan tanpa perlindungan (tercatat di log).


---

## Minimum Pembelian (produk murah) — sudah terpasang

Dua lapis, harus jalan bersamaan (A saja tak menjamin B: gabungan beberapa produk murah tetap
bisa di bawah minimum payment gateway):

- **A. Minimum qty per produk** — kolom `products.min_order_qty` (INT, default 1, CHECK ≥ 1).
  Berlaku **per BARIS keranjang** (produk+varian), konsisten dengan tombol `+`/`−` yang per baris.
  Diisi admin di form tambah/edit produk; validasi `validateMinOrderQty` (`product-validation.ts`).
- **B. Minimum total belanja** — tabel **`store_settings`** (key-value, RLS aktif TANPA policy
  publik) baris `min_order_amount` (TEXT, di-cast INTEGER; seed `15000`). Diubah admin di
  **`/oms/dashboard/pengaturan`** via `PATCH /api/settings/min-order` (`requireAdmin`).
  Storefront membaca lewat `GET /api/settings/min-order` (publik, hanya satu angka — tabelnya
  sendiri tak pernah ter-expose). Cache: `getCachedMinOrderAmount` + tag **`settings`**
  (di-`revalidateTag` saat admin menyimpan).

**Dasar perbandingan = SUBTOTAL BARANG** (tanpa ongkir/diskon). Alasannya di komentar
`orders/create`: itu angka yang dilihat pembeli di keranjang sebelum memilih kurir, sehingga pesan
"kurang Rp X lagi" sama persis di keranjang, checkout, dan penolakan server.

- **UI**: label "Min. beli N pcs" di `CartItemRow` & `StickyBuyBar`; tombol `−` disabled di batas;
  klik "+ Keranjang" pertama mengisi sampai `minOrderQty`, berikutnya +1 (`quantityToAdd`); bilah keranjang & checkout mengunci tombol
  + menampilkan kekurangannya.
- **Server (WAJIB, jangan andalkan client)**: `POST /api/orders/create` re-fetch produk fresh
  (`readProducts`, bukan cache) lalu tolak `422` dengan `code: 'MIN_ORDER_QTY'` /
  `'MIN_ORDER_AMOUNT'` **sebelum** menyentuh RPC order maupun (nanti) API Xendit.
- Migration: `supabase/migrations/20260810120000_add_min_order.sql`. Semua jalur baca/tulis punya
  fallback bila kolom/tabel belum di-apply (`PGRST204`/`42703` → `minOrderQty` 1,
  `min_order_amount` → `DEFAULT_MIN_ORDER_AMOUNT`).


---

## Pembayaran Xendit — Payment Sessions (JALUR AKTIF sejak 2026-09-28)

Checkout memakai **Payment Sessions** mode `PAYMENT_LINK`: pembeli dibawa ke halaman pembayaran
yang di-host Xendit (`payment_link_url`) dan memilih metodenya di sana — keputusan pemilik proyek
2026-09-18 ("satu tempat memilih, di halaman Xendit") tetap berlaku.

> **Kenapa pindah dari Invoice API v2 (dilepas 2026-09-28).** Xendit menggolongkan
> `POST /v2/invoices` dan eWallets API (`/ewallets/charges/…`) sebagai **legacy**; mulai
> **1 Okt 2026** akun yang masih memakainya dikenai *Monthly Maintenance Fee* USD 250
> ([Xendit Pricing Policy](https://help.xendit.co/hc/en-us/articles/59516240127129-Xendit-Pricing-Policy)).
> Pengganti resmi untuk halaman pembayaran ter-host adalah Payment Sessions
> ([panduan migrasi](https://docs.xendit.co/docs/migrate-to-payment-session)). Migrasi dilakukan
> **sebelum go-live**, jadi tak ada masa transisi: kode v2 dihapus utuh, bukan dijaga berdampingan.
>
> **Kenapa bukan `/v3/payment_requests`.** Endpoint itu menuntut `channel_code` dipilih SEBELUM
> permintaan — pemilih metode, halaman nomor VA/QR, dan penanganan `REQUIRES_ACTION` per kanal
> harus dibangun sendiri. Itu membalik keputusan 2026-09-18 dan menambah ±50% pekerjaan.

| Berkas | Peran |
|---|---|
| `src/lib/xendit/config.ts` | satu pintu kredensial + penjaga lingkungan |
| `src/lib/xendit/session.ts` | `POST /sessions` (buat), `GET /sessions/{id}` (baca), `POST /sessions/{id}/cancel` (batalkan) |
| `src/lib/xendit/refund.ts` | `POST /refunds` — pengembalian dana ke sumber (e-wallet/QRIS/direct debit/kartu) |
| `src/lib/xendit/webhook.ts` | verifikasi token + parser callback `payment_session.*` & `payment.*` |
| `src/lib/xendit/refund-callback.ts` | parser callback `refund.*` |
| `src/lib/xendit/util.ts` | pembantu murni bersama (baca angka/string, deskripsi galat) |
| `src/app/api/payments/invoice/route.ts` | endpoint yang dipanggil checkout — **nama path & bentuk respons dipertahankan** |
| `src/lib/order-invoice-expiry.ts` | membatalkan sesi saat pesanan dibatalkan |
| `src/components/payment/PayNowButton.tsx` | tombol bayar ulang bila penerbitan gagal / halaman ditutup |

### Alurnya

```
"Bayar Sekarang" di /checkout
  → POST /api/orders/create        (RPC atomik: orders + order_items + potong stok)
  → POST /api/payments/invoice     { invoice: nomor_invoice }
  → Xendit POST /sessions          (session_type PAY, mode PAYMENT_LINK)
  → window.location.assign(payment_link_url)     ← FULL redirect, bukan router.push
  → pembeli memilih metode & bayar di halaman Xendit
  → callback payment.capture + payment_session.completed → /api/webhooks/xendit → Lunas + booking kurir J&T
  → Xendit mengembalikan pembeli ke /checkout/success?invoice=…
```

### Pemetaan dari Invoice API (untuk membaca kode & data lama)

| Invoice API v2 | Payment Sessions | Disimpan di |
|---|---|---|
| `external_id` | `reference_id` | kunci webhook = `orders.nomor_invoice` |
| `invoice_duration` (detik) | `expires_at` (ISO 8601) | `SESSION_DURATION_SECONDS` = 24 jam |
| `payer_email` + `customer` + `customer_notification_preference` | `customer` + `notification_channels: ['EMAIL']` | — |
| `success/failure_redirect_url` | `success/cancel_return_url` (**wajib https**) | — |
| `id` (invoice id) | `payment_session_id` `ps-…` | `orders.id_transaksi` |
| `invoice_url` | `payment_link_url` | `orders.invoice_url` |
| `expiry_date` | `expires_at` | `orders.invoice_expires_at` |
| `POST /invoices/{id}/expire!` | `POST /sessions/{id}/cancel` | `orders.invoice_expired_at` / `invoice_expire_error` |
| `payment_id` `ewc_…` (eWallet charge) | `payment_request_id` `pr-…` (dibaca dari `GET /sessions/{id}`) | tidak disimpan; dibaca saat refund |
| `POST /ewallets/charges/{id}/refunds` & `/void` | `POST /refunds` (satu endpoint; tak ada lagi void/refunds per tanggal) | `orders.refund_reference` |
| `ewr_…` (nomor refund eWallet) | `rfd-…` | `orders.refund_reference` |
| `payment_channel` 'BCA' / 'OVO' | `channel_code` 'BCA_VIRTUAL_ACCOUNT' / 'DANA' / 'BRI_DIRECT_DEBIT' | `orders.metode_pembayaran` (dibaca `lib/payment-method.ts` — kedua bentuk dikenali) |

**Nama kolom & path endpoint lama sengaja dipertahankan** (`id_transaksi`, `invoice_url`,
`/api/payments/invoice`, `invoiceUrl` di respons): maknanya sama, dan mengganti namanya berarti
migration + perubahan client tanpa manfaat.

### Aturan yang tak boleh dilanggar

- **`reference_id` WAJIB `orders.nomor_invoice`**, bukan `orders.id` (UUID). Webhook mencari pesanan
  dengan `.eq('nomor_invoice', reference_id)`; mengisi UUID = SETIAP callback gagal menemukan
  pesanannya dan pembayaran tak pernah tercatat meski uangnya masuk.
- **Sesi diterbitkan SETELAH order tersimpan**, bukan sebelum. Penerbitan gagal **tidak**
  menghilangkan pesanan; ia tetap ada berstatus Menunggu, dan pembeli diarahkan ke
  `/checkout/success?invoice=…&pay_error=1` yang menyediakan tombol bayar ulang.
- **Client hanya mengirim nomor invoice.** Nominal/nama/telepon/email dibaca dari tabel `orders`.
- **`expires_at` 24 jam** (`SESSION_DURATION_SECONDS`). Sengaja pendek: pesanan menunggu bayar
  MENAHAN STOK, dan `payment_session.expired`-lah yang melepasnya kembali. Cron `expire-orders`
  memakai konstanta yang sama. ⚠️ Xendit menyebut ada batas maksimum tanpa menyebut angkanya —
  bila panggilan pertama dijawab `INVALID_EXPIRY_DATE`, turunkan konstanta itu (lihat *UNVERIFIED*).
- **Return URL wajib https.** Di `next dev` (http://localhost) keduanya DIHILANGKAN dari payload
  — pembayaran tetap tercatat lewat webhook, hanya pembeli tak dipulangkan otomatis. Di Vercel
  origin selalu https, dan `NEXT_PUBLIC_SITE_URL` menang bila diisi.
- **`customer.reference_id` WAJIB, dan unik per percobaan** (`<nomor_invoice>-<epoch ms>`).
  Tanpanya Xendit membalas 400 `API_VALIDATION_ERROR` (terbukti 2026-09-30). Tak boleh nomor
  invoice saja: ia kunci unik pelanggan (409 `DUPLICATE_ERROR`), dan "Bayar Sekarang" bisa
  membuat sesi baru untuk pesanan yang sama.
- **`items` sengaja TIDAK dikirim**: jumlah harga item ≠ `amount` (amount memuat ongkir dan
  dikurangi diskon). `metadata.nomor_invoice` ikut dikirim supaya terbaca di laporan Xendit.
- **`allowed_payment_channels` hanya bila `XENDIT_ALLOWED_CHANNELS` diisi.** Kosong = semua kanal
  aktif di akun tampil (perilaku lama). Kanal yang disebut tapi belum aktif di akun membuat Xendit
  menolak SELURUH sesi (`INVALID_PAYMENT_CHANNEL`) — checkout mati total. Isi hanya bila daftar
  di dashboard sudah pasti. **Metode bayar terbaru — keputusan 2026-11-20 (berlaku juga untuk
  Midtrans):** QRIS, e-wallet GoPay/ShopeePay/OVO/DANA, dan **VA** (refund VA tetap manual). Kartu
  kredit TIDAK dipakai. Menggantikan keputusan 2026-10-21 (masih dengan kartu kredit), 2026-10-20
  (tanpa VA), dan kesepakatan 2026-09-28. Lihat CLAUDE.md → "Metode bayar yang dipakai".
  Batas refund QRIS lewat `POST /refunds` = 7 hari sejak bayar (docs.xendit.co/qr-codes; terbukti
  2026-10-20: INV-20261009-GF0NDJSZ ditolak `INELIGIBLE_TRANSACTION` di hari ke-11, sedangkan
  INV-20261020-STKV9YEJ di hari yang sama berhasil sampai SUDAH_REFUND).

### Notifikasi lewat EMAIL

`notification_channels: ['EMAIL']` + `customer.email` dikirim bila pesanan punya email (selalu,
untuk pesanan baru — field-nya wajib di checkout, SEC-022). Tanpa email blok itu tak dikirim dan
log menulis peringatan; sesi tetap terbit. Nomor telepon hanya ikut sebagai `customer.mobile_number`
bila formatnya sah (`toE164Phone()`), tidak dikirim kosong.

⚠️ Berbeda dari Invoice API, Sessions **tidak punya `customer_notification_preference`** — jadi
pengaturan Customer notifications di dashboard Xendit yang menentukan email mana yang terkirim.
Cocokkan slide 4 deck Sales ("dua email otomatis dari Xendit") dengan email sungguhan pada uji
pertama.

### `success_return_url` = `cancel_return_url`

Keduanya menuju `/checkout/success?invoice=…`. Halaman itu membaca status **FRESH dari Supabase**,
jadi ia menampilkan keadaan sungguhan tanpa mempercayai parameter redirect — status yang sah hanya
datang dari webhook, dan URL bisa diketik siapa pun.

| Keadaan di DB | Yang tampil |
|---|---|
| `Lunas` | "Pesanan Berhasil" + "Yeay! Pesananmu Sedang Disiapkan" + Estimasi Tiba |
| `Menunggu` | "Menunggu Pembayaran" + "Selesaikan Pembayaran" + kartu amber 24 jam + **tombol Bayar Sekarang** |
| `Dibatalkan` | "Pesanan Dibatalkan" + catatan stok sudah dilepas |

### Webhook: DUA callback untuk SATU pembayaran

Satu pembayaran memicu dua callback dengan bentuk `{ event, business_id, created, data }`:

| | `payment.*` (tingkat pembayaran) | `payment_session.*` (tingkat sesi) |
|---|---|---|
| Event | `payment.capture` (docs lama: `payment.succeeded` — keduanya dikenali), `payment.failure`, `payment.expiry`, `payment.authorization` | `payment_session.completed`, `payment_session.expired` |
| Referensi kita | `data.reference_id` | `data.reference_id` |
| Status | `data.status` (SUCCEEDED/FAILED/…), cadangan dari nama event | `data.status` (COMPLETED/EXPIRED/…), cadangan dari nama event |
| Nominal | Σ `captures[].capture_amount` → `amount` → `request_amount` (string!) | `amount` (string) |
| id | `payment_id` `py-`, `payment_request_id` `pr-` | `payment_session_id` `ps-` (+ `pr-`/`py-` bila ada) |
| Metode bayar | **`channel_code`** → `orders.metode_pembayaran` | tidak ada |

Aturan di `resolvePaymentOutcome()` (`src/lib/xendit/webhook.ts`):

- **Lunas**: `payment` SUCCEEDED/CAPTURED **atau** `payment_session` COMPLETED, dengan nominal ≥
  `orders.jumlah_total` (dari DB, bukan payload). Keduanya boleh menandai Lunas; route idempoten
  lewat cabang `ALREADY_PAID`. Urutan kedatangan tak dijamin.
- **Batal + stok dilepas**: HANYA `payment_session` EXPIRED/CANCELED.
- **`payment.failure` TIDAK membatalkan pesanan** (`attempt-failed`): itu SATU percobaan yang
  gagal, sesinya masih hidup, pembeli bisa mencoba metode lain. Membatalkan pada percobaan pertama
  berarti melepas stok untuk pembeli yang sedang mencoba membayar.
- Nominal kurang → **tak pernah** Lunas (`underpaid`). Nominal tak terbaca → 0 → kurang bayar.
- Callback **Invoice v2 lama** (`external_id` di akar) dibalas 200 `LEGACY_INVOICE_CALLBACK` dan
  diabaikan — hanya mungkin dari tagihan uji sebelum migrasi.

Token: tetap header `x-callback-token` vs `XENDIT_CALLBACK_TOKEN`, diverifikasi sebelum body dibaca.
**Daftarkan URL webhook untuk Payments, Payment Sessions, dan Refunds** di dashboard Xendit
(Settings → Webhooks) — event yang tak didaftarkan tak pernah dikirim.

### Pengembalian dana (`POST /api/oms/refunds/xendit`)

1. `GET /sessions/{id_transaksi}` → `payment_request_id` `pr-…` (dibaca saat dibutuhkan, tak disimpan).
2. Klaim baris (PERLU_REFUND → SEDANG_DIPROSES) dengan `refund_reference = pr-…` — SEBELUM Xendit
   disentuh (SEC-045).
3. `POST /refunds { payment_request_id, reason: 'CANCELLATION', currency: 'IDR', reference_id: nomor_invoice }`
   + header `Idempotency-key` acak (best-effort; klaim DB adalah jaring utama).
4. SUCCEEDED → SUDAH_REFUND; PENDING/lainnya → tetap SEDANG_DIPROSES sampai callback
   `refund.succeeded`/`refund.failed` (`settleRefundByReference` mencoba `rfd-…`, lalu `pr-…`, lalu `py-…`).
5. 403 `REFUND_NOT_SUPPORTED` (VA) → 422 ke admin, klaim dilepas, kembalikan manual dari dashboard.

### Laporan refund ke GA4 (event `refund`)

Event `purchase` dikirim webhook saat Lunas; sejak 2026-10-05 pesanan yang dananya **sudah
kembali** juga dilaporkan lewat event `refund` (Measurement Protocol), supaya revenue GA4 & Looker
Studio tak lebih tinggi dari kenyataan. Orkestrasi: `reportRefundToGa` di `src/lib/ga-refund.ts`;
payload: `buildRefundPayload` di `src/lib/analytics-server.ts`.

- **Kapan:** saat `refund_status` berpindah ke `SUDAH_REFUND` — bukan saat `PERLU_REFUND`
  (refund yang akhirnya ditutup `TIDAK_PERLU` tak bisa "ditarik" dari GA4). Tiga jalur, semuanya
  memanggil `reportRefundToGa` **hanya bila ia pemenang compare-and-swap**:
  1. callback `refund.succeeded` → `settleRefundByReference` (webhook Xendit)
  2. `POST /api/oms/refunds/xendit` yang langsung `SUCCEEDED` → `finalizeClaimedRefund`
  3. `PATCH /api/oms/refunds` status `SUDAH_REFUND` (refund VA manual) → `resolveRefund`
- **Payload:** `transaction_id` = nomor invoice (sama dengan purchase), `value` = `totalAmount`
  (bukan `refund_amount` — pesanan batal utuh; potongan biaya transfer adalah biaya toko),
  `currency` IDR, tanpa `items` (= refund penuh), tanpa `session_id`.
- **Satu event per pesanan:** lapis 1 = CAS penutupan refund (`settleRefundByReference` kini ikut
  `.select()` — dulu callback kembar sama-sama "menang"); lapis 2 = klaim
  `orders.ga_refund_sent_at` (migration `20261005130000`) sebelum mengirim.
- **Dilewati tanpa klaim** bila env GA kosong atau pesanan tanpa `ga_client_id` (purchase-nya pun
  tak pernah terkirim — refund untuknya akan jadi revenue minus).
- **Gagal kirim:** non-2xx → klaim dilepas (masuk daftar susulan); timeout/jaringan → klaim
  **dipertahankan** (mungkin sudah sampai; susulan = refund ganda). Tak pernah menggagalkan refund
  atau balasan webhook.
- **Daftar susulan:** `refund_status = 'SUDAH_REFUND' AND ga_refund_sent_at IS NULL AND
  ga_client_id IS NOT NULL`. Measurement Protocol menolak event bertanggal > 72 jam, jadi susulan
  tercatat pada hari dikirim. Pastikan purchase-nya memang pernah terkirim sebelum menyusulkan.
- **Tak terlihat sistem:** refund yang dimulai langsung dari dashboard Xendit (callback tak cocok
  dengan pesanan mana pun) — selalu jalankan refund dari OMS.
- ⚠️ **UNVERIFIED** sampai terlihat di GA4 dari refund sungguhan: (a) refund mengurangi
  *Purchase revenue*/*Total revenue*, tapi **tidak** jumlah transaksi/"Pembelian"; kartu Looker
  harus memakai metrik bersih; (b) tanpa `session_id`, refund kemungkinan tampil di kanal
  "Unassigned" pada laporan Akuisisi. Bentuk payload lolos `/debug/mp/collect` (2026-10-05).

Transfer bank / VA **tidak bisa** lewat sini (Xendit menolak); refund-nya adalah payout BARU ke
rekening pembeli — sementara manual dari dashboard, otomatisasinya lewat Payouts API (`POST
/v3/payouts`) dijadwalkan terpisah. Direct debit BRI **bisa** (keluarga `direct-debit` di
`lib/payment-method.ts`).

### ⚠️ Yang masih UNVERIFIED (cocokkan pada uji pertama di mode test)

Seluruh bentuk di atas disusun dari referensi API Xendit (docs.xendit.co, 2026-09-28) — **belum
satu pun callback Sessions/Payments v3 sungguhan pernah diterima**. Pelajaran 2026-09-14 (callback
eWallet ditolak parser yang ditulis dari dokumentasi) berlaku penuh. Yang harus dicek:

- ✅ *Terbukti 2026-09-30 (INV-20260930-HR7KNVX1, VA BCA simulasi):* event sukses bernama
  `payment.capture` (status SUCCEEDED, `paid` terbaca benar); `payment_session.completed` tiba
  **lebih dulu** dan menandai Lunas **tanpa** `channel_code`, lalu `payment.capture` menyusul
  ±0,2 dtk kemudian. Karena itu cabang ALREADY_PAID mengisi `metode_pembayaran` bila masih
  kosong (`fillPaymentMethodIfEmpty`) — status tetap tak disentuh. `expires_at` 24 jam diterima.
- Header idempotency yang dihormati `POST /refunds` (`Idempotency-key` dikirim; tak didokumentasikan
  untuk endpoint ini).
- Domain `payment_link_url` (contoh dokumentasi memakai `https://xen.to/…`) — selektor & pola URL
  di `tests/e2e/checkout-full-payment-flow.spec.ts` menunggu `xendit.co`.
- Email notifikasi: apakah Sessions mengirim email tagihan & konfirmasi seperti Invoice dulu.

Setelah callback pertama masuk, cocokkan dengan log `[xendit-webhook] masuk …`, kunci contohnya di
`tests/unit/xendit-webhook.test.ts`, lalu hapus butir yang sudah terbukti dari daftar ini.

### Pesanan uji dari era Invoice v2

`orders.id_transaksi` pesanan yang dibuat sebelum 2026-09-28 berisi **invoice id**, bukan `ps-…`.
Membatalkannya memanggil `POST /sessions/{invoice id}/cancel` → 404 (`not-found`, dicatat di
`invoice_expire_error`); me-refund-nya lewat OMS gagal di `GET /sessions` (`INVOICE_READ_FAILED`).
Keduanya diselesaikan **manual di dashboard Xendit**. Tak ada pesanan pembeli sungguhan di antaranya.


## Flowchart Sistem Ecommerce (target end-to-end)

Alur lengkap sistem sebagai acuan saat membangun fitur. Data produk/order/review sudah Supabase;
search alamat + **cek ongkir Mengantar sudah real**; bagian Xendit (pembayaran) & booking/tracking
resi masih roadmap (dijalankan dengan mock).

### Alur Browsing & Keranjang
1. User membuka web → data produk diambil via `GET /api/products/list` (Supabase; katalog & terlaris pure OMS)
2. Server menyiapkan tampilan halaman (Server Component)
3. User klik "Tambah ke Keranjang" → disimpan ke cookie (`infarm_cart`) via `cart-client.ts`
4. Angka keranjang di navbar update (+1) tanpa reload (custom event)
5. User akses `/keranjang` → render item berdasarkan ID di cookie
6. Keranjang tampilkan: progres promo aktif (`/api/promotions/active`), rekomendasi combo relevan
   (`/api/combos/active`), dan ringkasan pembayaran (subtotal − diskon promo, ongkir GRATIS bila tercapai)

### Alur Checkout & Pembayaran
7. User klik "Checkout" / "Beli Langsung" → item terpilih disimpan ke cookie `infarm_checkout`
   (keduanya WAJIB `setCheckoutItems`); snapshot promo/combo tercapai → `infarm_checkout_promo`
8. Halaman `/checkout`: form Nama, No. HP, **Email**, Alamat (search Mengantar → `destination_id`),
   lalu **cek ongkir otomatis** (pilih kurir → `selected_courier`, ongkir masuk total), Metode
   Pembayaran. Semua field & kurir divalidasi client; tombol "Bayar Sekarang" aktif hanya bila valid.
   (Email WAJIB dan menjadi kunci Lacak Pesanan — lihat "Validasi Form Checkout" & "Layanan Pesanan Guest".)
9. User isi form → klik "Bayar Sekarang" → `POST /api/orders/create` → RPC atomik `create_order_with_items`
   (insert `orders` + `order_items` + kurangi stok; rollback bila stok kurang; nomor invoice `INV-…`)
   Sebelum RPC, server bisa menolak dengan **409** yang meminta pembeli melihat angka baru lalu
   menekan bayar lagi: `SHIPPING_CHANGED`/`SHIPPING_MISMATCH` (ongkir), `PROMO_QUOTA_EXHAUSTED`
   (kuota promo habis), dan `PRICE_CHANGED` (harga berubah — lihat di bawah).

#### 409 `PRICE_CHANGED` — harga berubah sejak halaman dibuka

Server selalu menagih harga otoritatif dari DB (K-3), tapi TIDAK diam-diam: bila admin mengubah
harga selagi halaman produk/checkout pembeli terbuka (uji preview 28 Okt 2026: Rp15.000 → Rp10.000,
checkout menampilkan Rp37.000 sementara pesanan dibuat Rp27.000), pesanan ditolak sebelum apa pun
disimpan. Aturan perbandingannya satu fungsi murni, `src/lib/price-change.ts` (`detectPriceChange`):

- **Per baris**: `items[].price` kiriman checkout vs harga satuan server (promo_price / harga varian /
  alokasi paket `allocateComboPrices`). Hadiah promo tak dibandingkan (klien tak mengirimnya).
- **Total**: `totalAmount` kiriman checkout vs total server (`subtotal + ongkir − diskon − subsidi
  ongkir`) yang dihitung pada **ongkir pilihan pembeli** — pindah ke gudang bertarif lebih murah tetap
  diterima tanpa bertanya seperti sebelumnya. Selisih total saja (mis. promo mulai/berakhir) juga
  memicu `PRICE_CHANGED`, dengan `items` kosong.
- Semua angka dibulatkan ke rupiah utuh.

Respons: `{ code: 'PRICE_CHANGED', error, items: [{ productId, variantId?, comboId?, name, oldPrice,
newPrice }], newTotal }`. Checkout (`src/app/checkout/page.tsx`) lalu memperbarui harga baris di cookie
`infarm_checkout` (dicocokkan produk+varian+paket), memuat ulang produk (`by-ids`) dan promo dengan
`?fresh=1`, menampilkan pesan menetap "Nama: Rp15.000 → Rp10.000" + "Total baru Rp…", dan TIDAK
mengarahkan ke pembayaran. Percobaan kedua membawa harga baru, jadi cocok. Detail produk di checkout
juga selalu ditarik dengan `?fresh=1` (lolos cache CDN). Klien API lama yang mengirim `totalAmount`
asal (mis. 0) kini mendapat 409 ini.
10. Backend **terbitkan sesi pembayaran** → `POST /api/payments/invoice` → Xendit Payment Sessions (`POST /sessions`) *(sudah ada, dipakai checkout)*
11. Xendit kirim balik `payment_link_url` + `expires_at`; `payment_session_id` disimpan ke `orders.id_transaksi`, tautan & kedaluwarsanya ke `invoice_url`/`invoice_expires_at` *(sudah ada)*
12. Pembeli diarahkan ke halaman pembayaran Xendit dan memilih metodenya di sana; menekan "Bayar Sekarang" lagi memakai ULANG sesi yang sama selama belum kedaluwarsa *(sudah ada)*
13. User melakukan pembayaran

### Alur Post-Payment (Webhook) — SUDAH TERPASANG
14. Xendit kirim notifikasi ke webhook (`/api/webhooks/xendit`)
15. Backend verifikasi `x-callback-token` (Xendit tak menandatangani body) → update `orders`; stok TIDAK disentuh saat lunas karena checkout sudah memotongnya, tapi DIKEMBALIKAN saat `payment_session.expired`
16. Kirim data ke API Mengantar untuk proses booking kurir
17. Mengantar kirim balik no. resi / booking ID resmi
18. Update tabel order dengan no. resi
19. **Hapus cookie keranjang** (`infarm_cart` + `infarm_checkout`)
20. Kirim email otomatis ke user berisi no. pesanan & link pelacakan
21. User kembali ke web → tampil halaman "Order Confirmed" (`/checkout/success`)
22. User bisa tracking pesanan via no. resi (`/track`), atau **membatalkan** lewat
    `/order-cancellation?id=&token=` selama status masih `Menunggu Pembayaran`/`Diproses`

### Catatan Implementasi Penting
- Langkah 3 & 7: operasi cookie via `src/lib/cart-client.ts`
- Langkah 8: cek ongkir Mengantar via `src/lib/mengantar.ts` (`fetchShippingEstimate`), UI `ShippingOptions` *(sudah real)*
- Langkah 9 & 22: data order via `src/lib/mock-db/orders.ts` (Supabase)
- Langkah 10-12: logika Xendit di `src/lib/xendit/` (`config.ts` + `session.ts`), jangan di frontend *(sudah ada)*
- Langkah 14-18: `src/app/api/webhooks/xendit/route.ts` *(sudah ada)*. Langkah 19-20 (hapus cookie, email) belum
- Langkah 16-17: booking/tracking kurir Mengantar (pakai `MENGANTAR_API_KEY`) *(roadmap)*
- Langkah 19: pastikan cookie dihapus **hanya setelah** webhook dikonfirmasi sukses, bukan setelah redirect
- Langkah 20: template email ada di `src/emails/order-confirmation.html` (preview `/dev/email-preview`); pengiriman email otomatis *(roadmap)*
