// src/types/order.ts
// Tipe data pesanan (order) untuk OMS & ecommerce.
// CATATAN: tipe ini APP-FACING (camelCase, status Bahasa Indonesia). Skema DB Supabase
// memakai kolom Bahasa Indonesia + enum English (PENDING/PAID/...) yang dipetakan di
// src/lib/mock-db/orders.ts. UI tidak perlu tahu skema DB — cukup tipe ini.

import type { KomponenLabel, PaketItem } from '@/lib/paket'

// Satu baris item produk di dalam sebuah pesanan
export type OrderItem = {
  productId: string
  name: string // di-resolve dari tabel products saat baca (order_items tak menyimpan nama)
  imageUrl?: string // di-resolve dari products.image_url saat baca (order_items tak menyimpan foto)
  quantity: number
  price: number // harga satuan saat checkout (snapshot = price_at_purchase). 0 untuk produk gratis promo.
  isPromoItem?: boolean // true = produk GRATIS hadiah promosi (type='free_product'); tak menambah subtotal
  promotionId?: string | null // id promosi penyebab produk ini gratis (null untuk item normal)
  variantId?: string | null // varian produk yang dipilih (null bila produk tak bervarian)
  comboId?: string | null // paket asal baris ini → order_items.combo_id (dasar laporan penjualan combo)
  variantName?: string // nama varian di-resolve saat baca (mis. "50 Biji") — untuk tampilan invoice
  sku?: string // di-resolve saat baca: SKU varian bila ada, selain itu SKU produk (id item Midtrans)
  // Potret isi paket per SATU paket (order_items.komponen_paket), disimpan RPC saat pesanan dibuat.
  // Hanya baris produk paket; dipakai mengembalikan stok komponen saat pesanan batal.
  komponenPaket?: PaketItem[]
  // Nama/varian/SKU tiap isi paket (kunci = paketItemKey), di-resolve saat baca — daftar kemas OMS.
  komponenLabels?: Record<string, KomponenLabel>
  // Potret saat beli untuk ekspor PPN tim FAT (order_items.kena_ppn & harga_normal, 26 Nov 2026).
  kenaPpn?: boolean // produk dikenai PPN (harga sudah termasuk PPN)
  hargaNormal?: number // harga satuan sebelum potongan paket/combo; tak ada untuk baris lama
}

// Status pembayaran pesanan (app-facing). DB: PENDING→Menunggu, PAID→Lunas, FAILED→Gagal.
export type OrderPaymentStatus = 'Lunas' | 'Menunggu' | 'Gagal'

// Keadaan pengembalian dana. Nilainya dipakai apa adanya di DB (bukan dipetakan seperti
// order_status) supaya kolom, constraint, dan kode menyebut hal yang sama persis — satu lapis
// terjemahan lebih sedikit untuk salah.
// SEDANG_DIPROSES: sudah dikirim ke Xendit, hasilnya belum dipastikan. `POST /refunds` bisa
// menjawab PENDING lebih dulu dan hasil sesungguhnya menyusul lewat callback refund.succeeded /
// refund.failed. Keadaan ini yang mencegah dana terkirim dua kali TANPA berbohong bahwa urusannya
// sudah selesai.
export type RefundStatus = 'PERLU_REFUND' | 'SEDANG_DIPROSES' | 'SUDAH_REFUND' | 'TIDAK_PERLU'

// Satu baris di daftar kerja pengembalian dana OMS.
//
// SENGAJA BUKAN `Order` (SEC-048). Daftar itu boleh dibuka peran `staff` juga — CS perlu bisa
// menjawab "kapan uang saya kembali" — dan `Order` utuh membawa jauh lebih banyak daripada yang
// dibutuhkan pertanyaan itu: alamat lengkap pembeli, `invoiceUrl` (halaman pembayaran yang bisa
// jadi MASIH HIDUP), `transactionId`, serta `mengantarObjectId` yang cukup untuk menghapus
// penjemputan. Tak satu pun ditampilkan halamannya, tapi semuanya ikut terkirim ke browser.
//
// Bentuknya ditulis eksplisit supaya kolom baru di `orders` tak pernah lagi ikut terbawa ke klien
// hanya karena ia ada.
export type RefundWorkItem = {
  orderId: string
  customerName: string
  customerPhone?: string
  customerEmail?: string
  date: string
  totalAmount: number
  paymentMethod?: string
  refundStatus?: RefundStatus
  // Tiga di bawah hanya terisi untuk baris SEDANG_DIPROSES — nomor yang dicari admin di dashboard
  // Xendit, plus siapa yang memulainya dan kapan.
  refundReference?: string
  refundAt?: string
  refundBy?: string
  // Gateway yang menerbitkan tagihan pesanan ini (providerOfOrder) — menentukan label tombol dan
  // petunjuk di halaman Pengembalian Dana. Server tetap memilih gateway-nya sendiri saat refund.
  gateway?: 'xendit' | 'midtrans'
}

// Status alur (fulfillment) pesanan (app-facing) — dipakai tab filter di OMS.
// DB: PENDING→'Menunggu Pembayaran', PROCESSING→Diproses, SHIPPED→Dikirim,
//     COMPLETED→Selesai, CANCELLED→Dibatalkan.
export type OrderFulfillmentStatus =
  | 'Menunggu Pembayaran'
  | 'Diproses'
  | 'Dikirim'
  | 'Selesai'
  | 'Dibatalkan'

// Informasi logistik/pengiriman pesanan
export type OrderLogistics = {
  courier: string // nama_ekspedisi, mis. 'JNE'
  service: string // jenis_layanan, mis. 'Reguler'
}

// Alamat pengiriman terstruktur (dari input form + hasil search Mengantar)
export type OrderShippingAddress = {
  shippingAddress: string // nama jalan / detail alamat
  provinsi: string
  kota: string
  kecamatan: string
  kelurahan: string
  kodepos: string
  destinationId: string // _id kelurahan Mengantar (untuk cek ongkir & booking kurir)
}

// Pesanan lengkap
export type Order = {
  orderId: string // = nomor_invoice (mis. INV-20260601-4821)
  customerName: string
  customerPhone?: string
  customerEmail?: string // untuk kirim konfirmasi pesanan ke buyer
  date: string // ISO date = created_at
  items: OrderItem[]
  totalAmount: number // = jumlah_total (subtotal + ongkir - diskon)
  // = ongkos_kirim. Bagian ongkir DARI totalAmount, disimpan terpisah supaya bisa direkonsiliasi
  // dengan tagihan Mengantar. `undefined` untuk pesanan yang dibuat sebelum kolomnya ada — itu
  // BUKAN berarti gratis ongkir (nilai 0 yang berarti gratis).
  shippingCost?: number
  // Promo yang diterapkan saat checkout — snapshot orders.promo_terpakai (nama tetap terbaca meski
  // promonya sudah dihapus). `value` = nilai MAKSUD promo (lihat AppliedPromo di promo-cart.ts);
  // angka penagihan yang otoritatif adalah `discount` dan `shippingSubsidy`. undefined/[] = tanpa promo.
  appliedPromos?: { id: string; name: string; type: string; value: number }[]
  discount?: number // = orders.diskon, potongan harga barang
  shippingSubsidy?: number // = orders.ongkos_kirim_ditanggung, ongkir yang ditanggung promo
  paymentStatus: OrderPaymentStatus
  status?: OrderFulfillmentStatus
  logistics?: OrderLogistics
  trackingNumber?: string // no_tracking (diisi setelah kurir pickup)
  transactionId?: string // id_transaksi: payment_session_id Xendit (`ps-…`) sejak sesi dibuat
  // client_id GA4 pembeli, dititipkan checkout dari cookie `_ga` (migration 20260923120000).
  // Dipakai webhook Xendit untuk mengirim event `purchase` atas nama pembeli yang benar — lihat
  // src/lib/analytics-server.ts. `undefined` bila pembeli memblokir GA atau pesanannya dibuat
  // sebelum kolom ini ada; keduanya normal dan tidak menghalangi apa pun selain atribusi.
  gaClientId?: string
  // session_id GA4 pembeli, dari cookie `_ga_<measurement-id>` (migration 20260924120000).
  // Dikirim bersama gaClientId supaya `purchase` menempel ke SESI yang benar — tanpa ini seluruh
  // pendapatan mendarat di baris "Unassigned" laporan Akuisisi traffic, dan kanal asal pembeli
  // tak bisa diketahui. `undefined` bila cookie tak terbaca; pesanan tetap sah.
  gaSessionId?: string
  // Penanda Meta Pixel pembeli, dititipkan checkout dari cookie `_fbp` (browser) dan `_fbc` (klik
  // iklan; hanya ada bila pembeli tiba lewat ?fbclid=…) — migration 20261015120000. Dipakai webhook
  // Xendit untuk mengirim `Purchase` lewat Conversions API (src/lib/meta-capi.ts). `undefined`
  // = pixel diblokir / bukan dari iklan / pesanan lama; semuanya normal.
  metaFbp?: string
  metaFbc?: string
  // Estimasi lama pengiriman dari Mengantar saat pesanan dibuat, teks mentah ("2-4 hari").
  // Diurai oleh src/lib/delivery-estimate.ts. Kosong = pesanan lama → perkiraan 2–4 hari.
  deliveryEstimate?: string
  // Sesi pembayaran Xendit yang masih berlaku, disimpan agar tombol "Bayar Sekarang" yang ditekan
  // berulang kali memakai ulang halaman pembayaran yang SAMA alih-alih menerbitkan sesi baru
  // (API-XND-027). Nama field warisan era Invoice API; isinya kini `payment_link_url` &
  // `expires_at` sesi. Keduanya `undefined` untuk pesanan yang belum pernah ditagih.
  invoiceUrl?: string
  invoiceExpiresAt?: string // ISO 8601, dari `expires_at` respons Xendit
  // Hasil upaya membatalkan sesi pembayaran saat pesanan dibatalkan.
  invoiceExpiredAt?: string // ISO 8601 — sesi BERHASIL dibatalkan, tak bisa dibayar lagi
  // Terisi = pesanan sudah batal tapi sesinya MASIH HIDUP dan masih bisa dibayar. Uang yang
  // terlanjur masuk lewat VA tak bisa di-refund Xendit, jadi ini WAJIB ditindaklanjuti manual.
  invoiceExpireError?: string
  // Unit stok yang GAGAL kembali ke gudang saat pesanan ini dibatalkan (audit U4); undefined = tak
  // ada. Dicoba ulang cron tiap pagi dan tombol "Coba kembalikan stok" di OMS Pesanan.
  stockRestorePendingUnits?: number
  // === Pengembalian dana ===
  // Hanya relevan untuk pesanan LUNAS yang dibatalkan. undefined = tak pernah relevan.
  //
  // Sengaja TIDAK memakai paymentStatus: kolom itu menjawab "apakah pembeli sudah membayar",
  // yang jawabannya tetap YA meski uangnya sudah dikembalikan — dan fakta itu dibutuhkan
  // rekonsiliasi maupun laporan penjualan.
  refundStatus?: RefundStatus
  refundAmount?: number // rupiah yang BENAR-BENAR dikembalikan; bisa < totalAmount bila dipotong biaya
  refundNote?: string // bank & rekening tujuan, nomor referensi transfer, atau alasan TIDAK_PERLU
  refundAt?: string // ISO 8601
  refundBy?: string // nama admin yang menjalankan
  // Nomor referensi dari Xendit, diisi SISTEM saat pengembalian otomatis berhasil.
  // undefined = dikembalikan manual oleh manusia (dan itu akan tetap umum: transfer bank tak
  // bisa dikembalikan lewat Xendit sama sekali).
  refundReference?: string
  // = metode_pembayaran. `channel_code` yang BENAR-BENAR dipakai pembeli menurut callback
  // pembayaran Xendit (mis. 'BCA_VIRTUAL_ACCOUNT', 'DANA', 'QRIS', 'BRI_DIRECT_DEBIT'; pesanan era
  // Invoice v2 menyimpan bentuk pendek 'BCA'/'OVO' — keduanya dibaca src/lib/payment-method.ts).
  // Hanya diketahui setelah callback pembayaran masuk — pembeli memilih metodenya di halaman
  // Xendit, jadi `undefined` selama sesi belum dibayar.
  paymentMethod?: string
  address?: OrderShippingAddress
  warehouseId?: string // gudang pemenuh pesanan (orders.warehouse_id); undefined untuk pesanan lama
  // Nama gudang pemenuh, di-resolve saat baca (join ke tabel warehouses). Hanya untuk TAMPILAN OMS —
  // tak pernah dikirim ke storefront. undefined bila pesanan lama (warehouse_id NULL) atau gudangnya
  // sudah dihapus; UI menampilkannya sebagai "Belum ditentukan".
  warehouseName?: string
  // Hasil booking kurir Mengantar. undefined = belum pernah dicoba (pesanan lama / belum dibayar).
  // FAILED = pembayaran sudah masuk tapi resi gagal terbit -> WAJIB ditindaklanjuti admin.
  // CANCELLED = penjemputan berhasil dihapus di Mengantar (ongkir kembali ke saldo).
  // CANCEL_FAILED = pesanan sudah dibatalkan tapi penghapusannya gagal → PERLU DIHAPUS MANUAL,
  // kalau tidak kurir tetap datang menjemput paket yang pembatalannya sudah disetujui.
  // Sengaja terpisah dari FAILED: FAILED berarti "booking gagal, perlu dibooking ULANG" —
  // tindakan yang berlawanan.
  // BOOKING = kunci sementara selama POST /order berjalan (claimShipmentBooking), supaya dua
  // pemicu serentak tak membooking pesanan yang sama dua kali.
  // DEFERRED = booking DITUNDA karena tanggal jemput (pickupDate) masih di luar jendela H+0..H+2
  // Mengantar; dibooking otomatis oleh cron mengantar-pickup (lib/shipment-booking.ts).
  shipmentStatus?: "DEFERRED" | "BOOKING" | "BOOKED" | "FAILED" | "CANCELLED" | "CANCEL_FAILED"
  shipmentError?: string // alasan kegagalan terakhir (untuk admin OMS)
  shipmentBookedAt?: string // ISO, kapan resi terbit
  shipmentBookingStartedAt?: string // ISO, kapan kunci BOOKING dipasang (audit U5; basi > 10 menit)
  // Tanggal (WIB, YYYY-MM-DD) kurir DIJADWALKAN mengambil paket dari gudang — slot pickup Mengantar
  // yang dipakai saat booking (lib/pickup-schedule.ts: hari kerja, cutoff 15.00, Minggu & libur
  // dilompati). Sumber kartu jadwal di halaman Pesanan dan alarm "tidak dijemput sesuai jadwal".
  // undefined untuk pesanan yang dibooking sebelum migration 20261009120000.
  pickupDate?: string
  // Kapan KURIR menyatakan paket diterima — diisi otomatis dari peristiwa pelacakan, dan inilah
  // yang memberi pembeli hak mengulas selama 14 hari (lihat lib/review-eligibility.ts).
  //
  // SENGAJA TERPISAH dari `status: 'Selesai'`. 'Selesai' itu final, tak bisa dibatalkan lewat UI,
  // dan menghentikan sinkronisasi resi — karena itu ia tak pernah ditulis otomatis. Kolom ini
  // menanggung hak ulas tanpa mengunci apa pun.
  //
  // Isinya waktu KITA MENGAMATI sinyal terkirim, bukan waktu yang diklaim kurir: timestamp
  // peristiwa dari Mengantar adalah teks bebas yang sengaja tak pernah diparse. Selalu lebih
  // lambat daripada penerimaan sesungguhnya, jadi jendela ulasan tak pernah tutup terlalu cepat.
  deliveredAt?: string // ISO 8601
  // Kapan uangnya masuk (migration 20261123130000). Waktu settlement dari Midtrans bila ada,
  // selain itu waktu server saat ditandai Lunas. Kosong untuk pesanan yang lunas sebelum kolom
  // ini ada — jangan diisi dari created_at, itu tanggal lain.
  paidAt?: string // ISO 8601
  // Nomor invoice pembukuan tim FAT, SI.WEB.YYYY.MM.NNNNN (migration 20261129120000). Diisi saat Lunas;
  // tak ada untuk pesanan yang belum dibayar. BUKAN untuk pembeli — kunci pembeli tetap orderId (acak).
  nomorInvoiceFat?: string
  // Identitas pengiriman di sisi MENGANTAR — bukan nomor invoice kita, bukan nomor resi.
  // Diperlukan untuk membatalkan penjemputan (DELETE /order), yang hanya menerima kedua nilai ini
  // dan menolak nomor resi. undefined pada pesanan yang dibooking sebelum 2026-09-09 sampai
  // diisi backfill, dan pada pesanan yang memang belum pernah dibooking.
  mengantarObjectId?: string // Mengantar `_id`      -> DELETE /order field `ids`
  mengantarOrderId?: string // Mengantar `ORDER_ID`  -> DELETE /order field `orderIds`
  mengantarBatchId?: string // Mengantar `batch_id`  -> DELETE /batch
}

// Payload dari checkout ke API (sebelum disimpan). nomor_invoice digenerate di server.
// paymentStatus/status opsional — default 'Menunggu'/'Menunggu Pembayaran' (DB PENDING)
// karena pembayaran belum dikonfirmasi (Xendit menyusul).
export type CreateOrderInput = {
  customerName: string
  customerPhone?: string
  customerEmail?: string
  items: OrderItem[]
  totalAmount: number
  // Ongkir hasil verifikasi SERVER terhadap tarif Mengantar — bukan angka mentah dari client.
  // Diteruskan ke RPC agar tersimpan di kolomnya sendiri, bukan hanya melebur ke totalAmount.
  shippingCost?: number
  logistics?: OrderLogistics
  address: OrderShippingAddress
  paymentStatus?: OrderPaymentStatus
  status?: OrderFulfillmentStatus
  warehouseId?: string // gudang hasil resolveWarehouseForOrder; kosong → RPC pakai gudang default
  // === Promo (dihitung server lewat computeOrderPromos, TIDAK PERNAH dari client) ===
  discount?: number // potongan harga barang → orders.diskon
  shippingSubsidy?: number // ongkir yang ditanggung promo → orders.ongkos_kirim_ditanggung.
  // ⚠️ shippingCost di atas TETAP tarif Mengantar yang sebenarnya — jangan dinolkan saat gratis
  // ongkir. Kolom itu dipakai merekonsiliasi tagihan kurir; subsidinya dicatat terpisah di sini.
  appliedPromos?: { id: string; name: string; type: string; value: number }[] // → promo_terpakai
}

// Agregasi produk terlaris — jumlah unit terjual & total pendapatan per produk.
// Dihitung on-demand dari order_items (tidak disimpan sebagai kolom terpisah).
export type BestSellingProduct = {
  productId: string
  name: string
  totalSold: number // total unit terjual (jumlah quantity)
  totalRevenue: number // total pendapatan dari produk ini (quantity * price)
}
