// src/lib/mock-db/orders-write.ts
// Tulis pesanan: simpan pesanan baru (saveOrder), pengenal analitik, ubah status dengan
// compare-and-swap, transisi pembayaran, dan kunci penerbitan tagihan.
// Dipecah dari orders.ts (audit kerapian 16 Nov 2026) — isi fungsi tidak berubah.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { recordOrderStockChanges } from '@/lib/stock-audit'
import type {
  Order,
  CreateOrderInput,
  OrderPaymentStatus,
  OrderFulfillmentStatus,
} from '@/types/order'
import {
  OrderStockError,
  PAYMENT_TO_DB,
  PromoQuotaError,
  STATUS_TO_DB,
  generateInvoiceNumber,
  isUnknownColumnError,
} from '@/lib/mock-db/orders-shared'
import {
  getOrderByOrderId,
  getOrderUuidByInvoice,
} from '@/lib/mock-db/orders-read'
import {
  markRefundNeeded,
} from '@/lib/mock-db/orders-refund'

// === Tulis ===

// Menyimpan pesanan baru + item + kurangi stok, ATOMIK lewat Postgres RPC
// create_order_with_items (lihat supabase/migrations). Mengembalikan Order tersimpan.
// Melempar OrderStockError bila stok salah satu produk tidak cukup (transaksi di-rollback DB).
// Menitipkan penanda analitik — GA4 (client_id & session_id) dan Meta Pixel (_fbp & _fbc) — ke
// pesanan yang BARU tersimpan.
//
// UPDATE terpisah, bukan parameter RPC create_order_with_items. Menambah parameter ke RPC berarti
// overload baru, dan overload RPC di project ini punya riwayat panjang (20260922110000) untuk
// sesuatu yang bukan uang dan tak perlu atomik. Kegagalan di sini paling buruk berarti satu
// pesanan kehilangan atribusi GA4 — pesanannya sendiri sudah aman tersimpan.
//
// Keduanya ditulis dalam SATU update, bukan dua: mereka selalu dibaca bersama oleh webhook, dan
// menulisnya terpisah membuka keadaan setengah jadi yang tak ada gunanya.
//
// Sengaja mengembalikan boolean dan TIDAK melempar: pemanggilnya ada di jalur checkout, tepat
// setelah pesanan berhasil dibuat. Tak ada kegagalan analitik yang boleh membatalkan pesanan yang
// stoknya sudah dipotong.
export async function attachAnalyticsIdentifiers(
  invoice: string,
  ids: { clientId?: string; sessionId?: string; metaFbp?: string; metaFbc?: string },
): Promise<boolean> {
  // `session_id` bisa terbaca tanpa `client_id` (mis. cookie `_ga` diblokir tapi `_ga_<id>`
  // tidak), dan `_fbc` hanya ada bila pembeli datang dari iklan — jadi semuanya opsional dan yang
  // kosong tidak ikut ditulis: jangan menimpa nilai yang sudah ada dengan null.
  const patch: Record<string, string> = {}
  if (ids.clientId) patch.ga_client_id = ids.clientId
  if (ids.sessionId) patch.ga_session_id = ids.sessionId
  if (ids.metaFbp) patch.meta_fbp = ids.metaFbp
  if (ids.metaFbc) patch.meta_fbc = ids.metaFbc
  if (Object.keys(patch).length === 0) return true

  const supabase = createAdminClient()
  const { error } = await supabase.from('orders').update(patch).eq('nomor_invoice', invoice)

  if (error) {
    // Termasuk kasus "kolomnya belum ada" (migration belum di-apply). Dicatat, tidak dilempar.
    console.error(`[orders] gagal menyimpan penanda analitik untuk ${invoice}:`, error.message)
    return false
  }
  return true
}

// Menyimpan estimasi lama pengiriman dari Mengantar ("2-4 hari") ke pesanan yang BARU tersimpan.
//
// UPDATE terpisah, bukan parameter RPC — alasan sama dengan attachAnalyticsIdentifiers di atas: ini bukan
// uang, tak perlu atomik, dan menambah parameter berarti overload RPC baru. Kegagalan di sini
// paling buruk membuat halaman sukses jatuh ke perkiraan lama 2–4 hari.
//
// Mengembalikan boolean, TIDAK melempar: pemanggilnya berada tepat setelah pesanan berhasil dibuat.
export async function attachDeliveryEstimate(invoice: string, estimate: string): Promise<boolean> {
  const value = estimate.trim().slice(0, 40)
  if (!value) return true

  const supabase = createAdminClient()
  const { error } = await supabase
    .from('orders')
    .update({ estimasi_kirim: value })
    .eq('nomor_invoice', invoice)

  if (error) {
    // Termasuk kasus "kolomnya belum ada" (migration 20260924130000 belum dijalankan).
    console.error(`[orders] gagal menyimpan estimasi kirim untuk ${invoice}:`, error.message)
    return false
  }
  return true
}

export async function saveOrder(input: CreateOrderInput): Promise<Order> {
  const supabase = createAdminClient()
  const paymentDb = PAYMENT_TO_DB[input.paymentStatus ?? 'Menunggu']
  const statusDb = STATUS_TO_DB[input.status ?? 'Menunggu Pembayaran']
  const itemsPayload = input.items.map((it) => ({
    product_id: it.productId,
    quantity: it.quantity,
    price_at_purchase: it.price,
    // Penanda produk gratis promo (RPC menyimpan bila kolom sudah di-migrate; aman diabaikan bila belum)
    is_promo_item: it.isPromoItem ?? false,
    promotion_id: it.promotionId ?? null,
    // Varian produk yang dipilih (null bila tak bervarian). RPC pakai ini untuk stok & simpan variant_id.
    variant_id: it.variantId ?? null,
    // Paket asal baris ini. Tanpa ini identitas combo hilang di perbatasan RPC dan tak ada cara
    // melaporkan berapa paket terjual. Aman diabaikan RPC versi lama (kolomnya belum ada).
    combo_id: it.comboId ?? null,
  }))

  // Coba beberapa kali untuk mengatasi tabrakan nomor_invoice acak (unique violation)
  let lastError: { message?: string } | null = null
  for (let attempt = 0; attempt < 5; attempt++) {
    const invoice = generateInvoiceNumber()
    const { error } = await supabase.rpc('create_order_with_items', {
      p_nomor_invoice: invoice,
      p_email: input.customerEmail ?? null,
      p_no_telepon: input.customerPhone ?? null,
      p_nama_customer: input.customerName,
      p_jumlah_total: input.totalAmount,
      p_shipping_address: input.address.shippingAddress,
      p_provinsi: input.address.provinsi,
      p_kota: input.address.kota,
      p_kecamatan: input.address.kecamatan,
      p_kelurahan: input.address.kelurahan,
      p_kodepos: input.address.kodepos,
      p_nama_ekspedisi: input.logistics?.courier ?? null,
      p_jenis_layanan: input.logistics?.service ?? null,
      p_status_pembayaran: paymentDb,
      p_order_status: statusDb,
      p_destination_id: input.address.destinationId,
      p_items: itemsPayload,
      // Gudang pemenuh pesanan (hasil resolveWarehouseForOrder). null → RPC memakai gudang default,
      // jadi pesanan tetap tercatat walau tabel warehouses belum di-seed.
      p_warehouse_id: input.warehouseId ?? null,
      // Ongkir hasil verifikasi server → kolom orders.ongkos_kirim (migration 20260827120000).
      p_ongkos_kirim: input.shippingCost ?? null,
      // Angka promo (migration 20260907130000). ongkos_kirim di atas tetap tarif ASLI Mengantar;
      // subsidi gratis ongkir dicatat terpisah di sini supaya tagihan kurir tetap bisa
      // direkonsiliasi.
      p_diskon: input.discount ?? 0,
      p_ongkos_kirim_ditanggung: input.shippingSubsidy ?? 0,
      p_promo_terpakai: input.appliedPromos ?? [],
    })

    if (!error) {
      // Catat pergerakan stok akibat pesanan ini. Dijalankan SETELAH RPC sukses (stok sudah
      // berkurang di DB) supaya nilai "sesudah" yang dibaca adalah kondisi nyata. Best effort:
      // gagal mencatat riwayat tak boleh menggagalkan pesanan yang sudah tersimpan.
      //
      // Pesanan dibaca ulang LEBIH DULU: baris produk paket baru membawa potret isinya
      // (komponenPaket) setelah tersimpan, dan riwayat mencatat stok KOMPONEN yang dipotong RPC.
      const orderUuid = await getOrderUuidByInvoice(invoice)
      const order = await getOrderByOrderId(invoice)
      await recordOrderStockChanges({
        items: (order?.items ?? input.items).map((it) => ({
          productId: it.productId,
          ...(it.variantId ? { variantId: it.variantId } : {}),
          quantity: it.quantity,
          ...(it.komponenPaket ? { komponenPaket: it.komponenPaket } : {}),
        })),
        ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
        orderInvoice: invoice,
        ...(orderUuid ? { orderId: orderUuid } : {}),
        direction: 'out',
      })

      if (order) return order
      // Fallback bila re-fetch gagal: kembalikan bentuk minimal dari input
      return {
        orderId: invoice,
        customerName: input.customerName,
        date: new Date().toISOString(),
        items: input.items,
        totalAmount: input.totalAmount,
        paymentStatus: input.paymentStatus ?? 'Menunggu',
        status: input.status ?? 'Menunggu Pembayaran',
      }
    }

    // Stok kurang → RPC me-raise 'INSUFFICIENT_STOCK:<nama>'. Jangan retry.
    //
    // Versi RPC yang sempat terpasang mengirim 'INSUFFICIENT_STOCK:<nama>:<sisa>', sementara
    // pengurai di sini hanya memotong pada token pertama — akibatnya pembeli membaca pesan
    // "Stok produk Bayam:3 tidak mencukupi". Angka sisa stok dibuang di sini (bukan cuma di RPC
    // baru) supaya database yang masih memakai RPC lama pun menghasilkan pesan yang benar.
    if (error.message?.includes('INSUFFICIENT_STOCK')) {
      const raw = error.message.split('INSUFFICIENT_STOCK:')[1]?.trim() ?? ''
      const name = raw.replace(/:\s*\d+\s*$/, '').trim() || 'produk'
      throw new OrderStockError(name)
    }
    // Kuota promo habis (migration 20260928120000). Jangan retry.
    if (error.message?.includes('PROMO_QUOTA_EXHAUSTED')) {
      const name = error.message.split('PROMO_QUOTA_EXHAUSTED:')[1]?.trim() || 'promo'
      throw new PromoQuotaError(name)
    }
    // Tabrakan nomor invoice unik → coba lagi dengan nomor baru
    if (error.code === '23505') {
      lastError = error
      continue
    }
    // RPC versi lama (PGRST202 = signature tak ditemukan; 42883 = undefined_function) → GAGAL,
    // tidak lagi diulang tanpa param promo/gudang (audit U7, 13 Nov 2026).
    //
    // Penurunan diam-diam itu dulu menyimpan pesanan dengan jumlah_total yang SUDAH terdiskon tetapi
    // tanpa kolom diskon, tanpa klaim kuota promo, dan tanpa gudang — tagihan benar, catatannya
    // bohong. Keempat migration yang menambah parameter itu (20260811120100, 20260827120000,
    // 20260907130000, 20260928120000) tercatat di ledger preview & production per 13 Nov, jadi
    // jalur ini hanya mungkin terpicu di database yang tertinggal — dan di situ checkout yang
    // berhenti dengan pesan jelas lebih baik daripada data yang diam-diam salah.
    if (error.code === 'PGRST202' || error.code === '42883') {
      throw new Error(
        `Gagal menyimpan pesanan: fungsi create_order_with_items di database belum versi terbaru ` +
          `(${error.code}). Jalankan migration yang tertinggal (lihat supabase/README.md).`,
      )
    }
    // Error lain → hentikan
    throw new Error(`Gagal menyimpan pesanan: ${error.message}`)
  }

  throw new Error(
    `Gagal menyimpan pesanan: ${lastError?.message ?? 'nomor invoice selalu bentrok'}`,
  )
}

// === Ubah status ===

// Field logistik opsional yang ikut diperbarui saat status berubah (mis. saat 'Dikirim').
export type OrderLogisticsPatch = {
  courier?: string // → nama_ekspedisi
  service?: string // → jenis_layanan
  trackingNumber?: string // → no_tracking
}

// Memperbarui status alur pesanan (mis. 'Dibatalkan' saat pembeli membatalkan, atau 'Dikirim'
// dari OMS dengan mengisi ekspedisi + no resi). Field logistik hanya ditulis bila disertakan.
// Mengembalikan order terbaru (beserta item), atau null bila tidak ditemukan / status lamanya
// sudah bukan salah satu `expectedFrom`.
//
// === COMPARE-AND-SWAP lewat `expectedFrom` (menutup SEC-020) ===
//
// Tanpa argumen ini, UPDATE-nya hanya bersyarat nomor_invoice — jadi ia BERHASIL berapa kali pun
// dipanggil, termasuk ketika status pesanan sudah berubah sejak pemanggil terakhir memeriksanya.
// Pada pembatalan, akibatnya nyata: dua permintaan yang tiba nyaris bersamaan (double-click, retry
// jaringan, dua tab) sama-sama lolos pemeriksaan "status masih boleh dibatalkan", sama-sama
// menulis CANCELLED, lalu MASING-MASING mengembalikan stok. Stok menggelembung tanpa jejak.
//
// Jarak antara pemeriksaan dan penulisan itulah TOCTOU-nya, dan ia tak bisa ditutup di sisi
// aplikasi — hanya database yang bisa memutuskan siapa yang menang. Dengan `expectedFrom`, syarat
// status ikut masuk ke WHERE, sehingga hanya SATU dari dua permintaan yang benar-benar mengubah
// baris; yang kalah tidak mendapat baris apa pun kembali dan pemanggilnya berhenti sebelum
// menyentuh stok.
//
// Argumennya OPSIONAL dengan sengaja. Jalur OMS (update-status) dan sinkronisasi resi punya mesin
// status sendiri dan boleh menulis tanpa syarat; yang WAJIB memakainya adalah jalur yang diikuti
// efek samping tak bisa diulang — pembatalan, karena ia mengembalikan stok.
export async function updateOrderStatus(
  orderId: string,
  status: OrderFulfillmentStatus,
  logistics?: OrderLogisticsPatch,
  expectedFrom?: OrderFulfillmentStatus[],
): Promise<Order | null> {
  const supabase = createAdminClient()
  const patch: Record<string, string> = { order_status: STATUS_TO_DB[status] }
  if (logistics?.courier !== undefined) patch.nama_ekspedisi = logistics.courier
  if (logistics?.service !== undefined) patch.jenis_layanan = logistics.service
  if (logistics?.trackingNumber !== undefined) patch.no_tracking = logistics.trackingNumber

  let query = supabase.from('orders').update(patch).eq('nomor_invoice', orderId)
  if (expectedFrom && expectedFrom.length > 0) {
    query = query.in(
      'order_status',
      expectedFrom.map((s) => STATUS_TO_DB[s]),
    )
  }

  const { data, error } = await query.select('id').maybeSingle()

  if (error) {
    console.error('Gagal memperbarui status pesanan di Supabase:', error.message)
    return null
  }
  if (!data) return null

  return getOrderByOrderId(orderId)
}

// Memperbarui status PEMBAYARAN sebuah pesanan (dipakai webhook Xendit).
// Berbeda dari updateOrderStatus() yang mengurus status ALUR (fulfillment) — keduanya kolom
// terpisah di DB (`status_pembayaran` vs `order_status`) dan bisa bergerak tidak bersamaan.
//
// `orderStatus` opsional: webhook pembayaran memang ikut menggerakkan alur (lunas → Diproses,
// kedaluwarsa → Dibatalkan), tapi pemanggil lain boleh mengubah status bayar saja.
// `transactionId` hanya ditulis bila disertakan — jangan menimpa id transaksi yang sudah ada
// dengan nilai kosong.
//
// Mengembalikan order terbaru, atau null bila nomor invoice tak ditemukan.
export async function updatePaymentStatus(
  orderId: string,
  paymentStatus: OrderPaymentStatus,
  opts?: {
    orderStatus?: OrderFulfillmentStatus
    transactionId?: string
    // Metode/channel yang dipakai pembeli menurut callback Xendit → orders.metode_pembayaran.
    paymentMethod?: string
  },
): Promise<Order | null> {
  const patch: Record<string, string> = { status_pembayaran: PAYMENT_TO_DB[paymentStatus] }
  // Sama dengan claimPaidTransition: setiap penulisan Lunas wajib membawa tanggal lunas.
  if (paymentStatus === 'Lunas') patch.paid_at = new Date().toISOString()
  if (opts?.orderStatus) patch.order_status = STATUS_TO_DB[opts.orderStatus]
  if (opts?.transactionId) patch.id_transaksi = opts.transactionId
  // Hanya ditulis bila callback menyebutkannya. Callback EXPIRED/FAILED tak membawa metode apa pun
  // (tak ada yang pernah dibayar), dan urutan callback tak dijamin — menulis null akan menghapus
  // metode yang sudah tercatat dari callback sebelumnya.
  if (opts?.paymentMethod) patch.metode_pembayaran = opts.paymentMethod

  const result = await writePaymentPatch(orderId, patch, false)
  if (result !== 'written') return null
  return getOrderByOrderId(orderId)
}

// Hasil `claimPaidTransition`. NOT_CLAIMED BUKAN galat: artinya pesanan sudah Lunas (callback
// kembar menang lebih dulu) atau sudah dibatalkan — pemanggil membaca ulang untuk tahu yang mana.
export type PaidTransition =
  | { status: 'CLAIMED'; order: Order }
  | { status: 'NOT_CLAIMED' }
  | { status: 'ERROR' }

// Memindahkan pesanan ke Lunas/Diproses SEKALI SAJA, walau dipanggil serentak.
//
// ── Kenapa tidak cukup updatePaymentStatus ──
// Sejak Payment Sessions (2026-09-30), satu pembayaran memicu DUA callback — `payment_session.completed`
// dan `payment.capture` — yang terukur tiba hanya 0,17 detik berselisih (INV-20261005-YV2GX0NS).
// Webhook dulu memeriksa "sudah Lunas?" dari baris yang dibaca SEBELUM menulis, lalu menulis tanpa
// syarat. Dua callback sama-sama membaca "belum", sama-sama menulis, dan sama-sama membooking kurir:
// dua POST /order untuk satu pesanan — dua resi dan saldo terpotong dua kali bila rutenya dilayani.
//
// Di sini syaratnya ikut di WHERE (status_pembayaran <> PAID, order_status <> CANCELLED), jadi
// database sendiri yang memilih satu pemenang. Hanya pemanggil yang mendapat CLAIMED yang boleh
// melanjutkan ke efek samping (booking kurir, event GA4 purchase).
// Kedua kolom NOT NULL (migration init_orders), jadi `neq` tak diam-diam menyaring baris NULL.
export async function claimPaidTransition(
  orderId: string,
  opts?: { transactionId?: string; paymentMethod?: string; paidAt?: string },
): Promise<PaidTransition> {
  const patch: Record<string, string> = {
    status_pembayaran: PAYMENT_TO_DB.Lunas,
    order_status: STATUS_TO_DB.Diproses,
    // Tanggal lunas untuk laporan keuangan (FAT). Ikut syarat compare-and-swap di bawah, jadi hanya
    // perpindahan pertama ke Lunas yang menulisnya — callback kembar tak menggesernya.
    paid_at: opts?.paidAt ?? new Date().toISOString(),
  }
  if (opts?.transactionId) patch.id_transaksi = opts.transactionId
  if (opts?.paymentMethod) patch.metode_pembayaran = opts.paymentMethod

  const result = await writePaymentPatch(orderId, patch, true)
  if (result === 'error') return { status: 'ERROR' }
  if (result === 'no-row') return { status: 'NOT_CLAIMED' }

  const order = await getOrderByOrderId(orderId)
  // Penulisannya sudah berhasil; baca ulang yang gagal tak boleh membuat callback diulang (ulangan
  // akan jatuh ke NOT_CLAIMED dan booking tak pernah jalan). ERROR di sini = biarkan Xendit
  // mengulang, dan ulangan itu ditangani pemanggil sebagai "sudah Lunas".
  return order ? { status: 'CLAIMED', order } : { status: 'ERROR' }
}

// Hasil `claimExpiredTransition`. Hanya CLAIMED yang boleh mengembalikan stok.
export type ExpiredTransition = 'CLAIMED' | 'ALREADY_CANCELLED' | 'ALREADY_PAID' | 'ERROR'

// Menutup pesanan kedaluwarsa (Gagal/Dibatalkan) SEKALI SAJA, walau dipanggil serentak.
//
// Pasangan claimPaidTransition, dengan syarat WHERE yang sama: database yang memilih satu pemenang
// antara kedaluwarsa, pembayaran, dan pembatalan. Pemeriksaan dari baris yang dibaca lebih dulu tak
// cukup: pesanan yang baru Lunas bisa tertimpa Dibatalkan, dan dua penutupan serentak mengembalikan
// stok dua kali.
export async function claimExpiredTransition(
  orderId: string,
  opts?: { transactionId?: string },
): Promise<ExpiredTransition> {
  const patch: Record<string, string> = {
    status_pembayaran: PAYMENT_TO_DB.Gagal,
    order_status: STATUS_TO_DB.Dibatalkan,
  }
  if (opts?.transactionId) patch.id_transaksi = opts.transactionId

  const result = await writePaymentPatch(orderId, patch, true)
  if (result === 'written') return 'CLAIMED'
  if (result === 'error') return 'ERROR'

  // Tak ada baris yang lolos syarat: baca ulang untuk tahu siapa yang menang.
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('status_pembayaran, order_status')
    .eq('nomor_invoice', orderId)
    .maybeSingle()
  if (error || !data) return 'ERROR'
  const row = data as { status_pembayaran: string; order_status: string }
  if (row.order_status === STATUS_TO_DB.Dibatalkan) return 'ALREADY_CANCELLED'
  if (row.status_pembayaran === PAYMENT_TO_DB.Lunas) return 'ALREADY_PAID'
  return 'ERROR'
}

// Mencatat pembayaran yang masuk SETELAH pesanan dibatalkan — lalu memasukkannya ke daftar refund.
//
// Terjadi bila pembeli membayar tagihan yang tak bisa ditutup, mis. DANA (Midtrans menjawab 404 untuk
// expire & cancel; tagihannya baru kedaluwarsa sendiri ±15 menit). Terbukti di preview 2026-11-05:
// INV-20261105-5TTTC6D8 Settlement di Midtrans, tapi dulu hanya dicatat log — pesanan tetap
// Dibatalkan/Menunggu tanpa refund_status, jadi uangnya tak pernah muncul di daftar Pengembalian Dana.
//
// Pesanan TETAP Dibatalkan (stoknya sudah kembali saat pembatalan, kurir tak dibooking). Yang ditulis:
//   status_pembayaran = Lunas  → sama dengan pesanan Lunas yang dibatalkan admin
//   id_transaksi, metode       → tombol Refund OMS butuh keduanya (transaksi & deteksi VA)
//   ga_refund_sent_at = now    → event purchase-nya TAK PERNAH terkirim, jadi refund-nya tak boleh
//                                 dilaporkan ke GA4 (akan mengurangi revenue transaksi yang tak ada)
// Syarat di WHERE (Dibatalkan & belum Lunas) membuat notifikasi kembar hanya menulis sekali.
export async function recordPaymentAfterCancel(
  orderId: string,
  opts?: { transactionId?: string; paymentMethod?: string; paidAt?: string },
): Promise<'written' | 'no-row' | 'error'> {
  const patch: Record<string, string> = {
    status_pembayaran: PAYMENT_TO_DB.Lunas,
    ga_refund_sent_at: new Date().toISOString(),
    // Uangnya benar-benar masuk walau pesanan batal — FAT butuh tanggalnya untuk laporan refund.
    paid_at: opts?.paidAt ?? new Date().toISOString(),
  }
  if (opts?.transactionId) patch.id_transaksi = opts.transactionId
  if (opts?.paymentMethod) patch.metode_pembayaran = opts.paymentMethod

  const supabase = createAdminClient()
  const attempt = (body: Record<string, string>) =>
    supabase
      .from('orders')
      .update(body)
      .eq('nomor_invoice', orderId)
      .eq('order_status', STATUS_TO_DB.Dibatalkan)
      .neq('status_pembayaran', PAYMENT_TO_DB.Lunas)
      .select('id')
      .maybeSingle()

  let { data, error } = await attempt(patch)
  // Sama dengan writePaymentPatch: kolom yang belum di-migrate tak boleh menggagalkan seluruh catatan.
  if (error && isUnknownColumnError(error)) {
    console.warn(`[orders] kolom opsional belum ada (${error.message}) — dicatat tanpa metode/penanda GA4/tanggal lunas`)
    delete patch.metode_pembayaran
    delete patch.ga_refund_sent_at
    delete patch.paid_at
    ;({ data, error } = await attempt(patch))
  }
  if (error) {
    console.error(`[orders] gagal mencatat pembayaran setelah batal ${orderId}:`, error.message)
    return 'error'
  }
  if (!data) return 'no-row'

  await markRefundNeeded(orderId)
  return 'written'
}

// Menandai Gagal status bayar pesanan yang SUDAH dibatalkan tapi masih "Menunggu" (fase 2 cron
// expire-orders). Murni pembukuan, tanpa menyentuh stok.
//
// Syaratnya ikut di WHERE (Dibatalkan & masih Menunggu), bukan diperiksa dari baris yang dibaca lebih
// dulu: di antara baca dan tulis, notifikasi pembayaran bisa masuk dan recordPaymentAfterCancel mencatat
// Lunas + PERLU_REFUND. Tulisan tanpa syarat akan menimpanya jadi Gagal, dan uang yang nyata masuk
// hilang dari daftar Pengembalian Dana. 'no-row' = syaratnya sudah tak terpenuhi, bukan galat.
export async function markCancelledPaymentFailed(orderId: string): Promise<'written' | 'no-row' | 'error'> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({ status_pembayaran: PAYMENT_TO_DB.Gagal })
    .eq('nomor_invoice', orderId)
    .eq('order_status', STATUS_TO_DB.Dibatalkan)
    .eq('status_pembayaran', PAYMENT_TO_DB.Menunggu)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error(`[orders] gagal merapikan status bayar ${orderId}:`, error.message)
    return 'error'
  }
  return data ? 'written' : 'no-row'
}

// Kolom yang boleh dilepas dari patch bila migration-nya belum dijalankan di database tujuan.
const OPTIONAL_PAYMENT_COLUMNS = ['metode_pembayaran', 'paid_at'] as const

// Menulis patch status pembayaran. `onlyIfUnpaid` = syarat compare-and-swap untuk claimPaidTransition.
// 'no-row' = tak ada baris yang cocok (invoice tak ada, atau syaratnya tak terpenuhi).
export async function writePaymentPatch(
  orderId: string,
  patch: Record<string, string>,
  onlyIfUnpaid: boolean,
): Promise<'written' | 'no-row' | 'error'> {
  const supabase = createAdminClient()

  const attempt = (body: Record<string, string>) => {
    let q = supabase.from('orders').update(body).eq('nomor_invoice', orderId)
    if (onlyIfUnpaid) {
      q = q.neq('status_pembayaran', PAYMENT_TO_DB.Lunas).neq('order_status', STATUS_TO_DB.Dibatalkan)
    }
    return q.select('id').maybeSingle()
  }

  let { data, error } = await attempt(patch)

  // Cadangan bila migration 20260828120000 belum di-apply. Migration dijalankan MANUAL lewat
  // Dashboard (CLI Supabase belum dipasang), jadi selalu ada jendela waktu kode-sudah/DB-belum.
  //
  // Tanpa cadangan ini satu kolom yang belum ada menggagalkan SELURUH update — termasuk
  // `status_pembayaran`. Webhook lalu membalas 500 dan pembeli yang SUDAH BAYAR tetap tercatat
  // Menunggu. Itu jauh lebih mahal daripada kehilangan catatan metode bayarnya.
  // Hal yang sama untuk paid_at (migration 20261123130000): tanpa kolom itu, status Lunas tetap
  // tersimpan — hanya tanggal lunasnya yang hilang.
  const optional = OPTIONAL_PAYMENT_COLUMNS.filter((c) => c in patch)
  if (error && optional.length > 0 && isUnknownColumnError(error)) {
    console.warn(
      `Kolom ${optional.join('/')} belum di-migrate (${error.message}) — status disimpan tanpa kolom itu`,
    )
    for (const c of optional) delete patch[c]
    ;({ data, error } = await attempt(patch))
  }

  if (error) {
    console.error('Gagal memperbarui status pembayaran di Supabase:', error.message)
    return 'error'
  }
  return data ? 'written' : 'no-row'
}

// Mengisi orders.metode_pembayaran HANYA bila masih kosong — status apa pun tak disentuh.
//
// Untuk callback `payment.capture` yang tiba SETELAH `payment_session.completed` sudah menandai
// Lunas (urutan yang terbukti terjadi 2026-09-30, INV-20260930-HR7KNVX1). Callback sesi tak membawa
// `channel_code`, jadi tanpa ini metode bayar pesanan tersebut tak pernah tercatat. Syarat
// `is null` membuatnya aman diulang dan tak pernah menimpa metode yang sudah ada.
export async function fillPaymentMethodIfEmpty(orderId: string, paymentMethod: string): Promise<boolean> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({ metode_pembayaran: paymentMethod })
    .eq('nomor_invoice', orderId)
    .is('metode_pembayaran', null)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('Gagal mengisi metode pembayaran di Supabase:', error.message)
    return false
  }
  return Boolean(data)
}

// Menyimpan id transaksi pembayaran (Xendit) TANPA menyentuh status pembayaran.
//
// Dipisah dari updatePaymentStatus karena urutannya berbeda: id transaksi terbit saat Virtual
// Account DIBUAT (pesanan masih Menunggu), sementara status baru berubah nanti ketika callback
// masuk. Memakai updatePaymentStatus di sini akan menulis ulang status_pembayaran dengan nilai
// yang belum tentu benar.
//
// true bila tersimpan; false bila nomor invoice tak ditemukan / gagal tulis.
export async function setOrderTransactionId(
  orderId: string,
  transactionId: string,
  // Tautan & masa berlaku tagihan. Opsional supaya pemanggil lama tetap bisa menyimpan id saja.
  invoice?: { url: string; expiresAt: string },
): Promise<boolean> {
  const supabase = createAdminClient()

  const patch: Record<string, string> = { id_transaksi: transactionId }
  if (invoice?.url) patch.invoice_url = invoice.url
  if (invoice?.expiresAt) patch.invoice_expires_at = invoice.expiresAt

  const attempt = (body: Record<string, string>) =>
    supabase.from('orders').update(body).eq('nomor_invoice', orderId).select('id').maybeSingle()

  let { data, error } = await attempt(patch)

  // Cadangan bila migration 20260908120000 belum di-apply. Migration dijalankan MANUAL lewat
  // Dashboard, jadi selalu ada jendela waktu kode-sudah/DB-belum.
  //
  // Tanpa cadangan ini, dua kolom yang belum ada menggagalkan SELURUH update — termasuk
  // `id_transaksi`, satu-satunya penghubung pesanan kita dengan objek pembayaran di dashboard
  // Xendit. Kehilangan pemakaian ulang tagihan jauh lebih murah daripada kehilangan jejak itu.
  if (error && 'invoice_url' in patch && isUnknownColumnError(error)) {
    console.warn(
      `Kolom invoice_url/invoice_expires_at belum di-migrate (${error.message}) — ` +
        'id transaksi disimpan tanpa tautan tagihan; pemakaian ulang tagihan TIDAK aktif',
    )
    delete patch.invoice_url
    delete patch.invoice_expires_at
    ;({ data, error } = await attempt(patch))
  }

  if (error) {
    console.error('Gagal menyimpan id transaksi di Supabase:', error.message)
    return false
  }
  return Boolean(data)
}

// === Kunci penerbitan tagihan (audit U11, migration 20261113120000) ===

// Klaim yang lebih tua dari ini dianggap milik permintaan yang sudah mati.
export const INVOICE_CLAIM_STALE_MS = 60_000

// 'UNAVAILABLE' = kolom belum di-migrate atau galat database → pemanggil jalan tanpa kunci
// (perilaku lama), bukan menolak pembeli.
export type InvoiceIssueClaim = 'CLAIMED' | 'BUSY' | 'UNAVAILABLE'

// Mengklaim hak menerbitkan tagihan untuk satu pesanan. Syaratnya dinilai Postgres saat menulis
// (belum ada klaim, atau klaimnya basi), jadi dari dua permintaan serentak hanya satu yang CLAIMED.
export async function claimInvoiceIssue(orderId: string, nowMs: number = Date.now()): Promise<InvoiceIssueClaim> {
  const supabase = createAdminClient()
  const basi = new Date(nowMs - INVOICE_CLAIM_STALE_MS).toISOString()
  const { data, error } = await supabase
    .from('orders')
    .update({ invoice_claimed_at: new Date(nowMs).toISOString() })
    .eq('nomor_invoice', orderId)
    .or(`invoice_claimed_at.is.null,invoice_claimed_at.lt."${basi}"`)
    .select('id')
    .maybeSingle()
  if (error) {
    if (isUnknownColumnError(error)) {
      console.warn(`[orders] invoice_claimed_at belum di-migrate (${error.message}) — tagihan terbit tanpa kunci`)
    } else {
      console.error('[orders] gagal mengklaim penerbitan tagihan:', error.message)
    }
    return 'UNAVAILABLE'
  }
  return data ? 'CLAIMED' : 'BUSY'
}

// Melepas klaim setelah penerbitan selesai (berhasil atau gagal). Best effort: bila gagal, klaim
// basi sendiri setelah INVOICE_CLAIM_STALE_MS.
export async function releaseInvoiceIssue(orderId: string): Promise<void> {
  const supabase = createAdminClient()
  const { error } = await supabase
    .from('orders')
    .update({ invoice_claimed_at: null })
    .eq('nomor_invoice', orderId)
  if (error && !isUnknownColumnError(error)) {
    console.error('[orders] gagal melepas klaim penerbitan tagihan:', error.message)
  }
}

// === Nomor invoice FAT (migration 20261129120000) ===
//
// Nomor pembukuan berurutan SI.WEB.YYYY.MM.NNNNN di orders.nomor_invoice_fat, terpisah dari
// nomor_invoice (INV-…) yang sengaja acak karena menjadi kunci pembeli membuka pesanannya. Seluruh
// aturannya (kapan diberi, reset bulanan, minimal 5 digit) ada di fungsi SQL — di sini hanya pemanggil.

// Pesanan Lunas sebelum batas ini tak diberi nomor: data uji sebelum go-live production 25 Nov 2026.
// Sama dengan batas pengisian awal di migration 20261129120000.
export const NOMOR_FAT_SEJAK = '2026-11-25T00:00:00+07:00'

// Memberi nomor FAT pada satu pesanan Lunas. Mengembalikan nomornya, atau null bila belum bisa
// (pesanan belum Lunas, migration belum jalan, atau DB gagal). TIDAK PERNAH melempar: dipanggil di
// jalur pelunasan, dan uang pembeli yang sudah masuk tak boleh tertahan oleh nomor pembukuan — yang
// tertinggal diisi cron lewat fillPendingFatInvoiceNumbers.
export async function assignFatInvoiceNumber(invoice: string): Promise<string | null> {
  try {
    const supabase = createAdminClient()
    const { data, error } = await supabase.rpc('beri_nomor_invoice_fat', { p_nomor_invoice: invoice })
    if (error) {
      console.error(`[nomor-fat] invoice=${invoice} gagal diberi nomor FAT: ${error.message}`)
      return null
    }
    return typeof data === 'string' ? data : null
  } catch (e) {
    console.error(`[nomor-fat] invoice=${invoice} gagal diberi nomor FAT:`, e instanceof Error ? e.message : e)
    return null
  }
}

// Mengisi nomor FAT pesanan Lunas yang tertinggal (sejak NOMOR_FAT_SEJAK), urut waktu bayar.
// Mengembalikan nomor invoice (INV-…) yang baru bernomor. Tak pernah melempar.
export async function fillPendingFatInvoiceNumbers(limit: number): Promise<string[]> {
  try {
    const supabase = createAdminClient()
    const { data, error } = await supabase.rpc('isi_nomor_invoice_fat_tertunda', {
      p_sejak: NOMOR_FAT_SEJAK,
      p_batas: limit,
    })
    if (error) {
      console.error(`[nomor-fat] gagal mengisi nomor FAT yang tertinggal: ${error.message}`)
      return []
    }
    return Array.isArray(data) ? data.filter((v): v is string => typeof v === 'string') : []
  } catch (e) {
    console.error('[nomor-fat] gagal mengisi nomor FAT yang tertinggal:', e instanceof Error ? e.message : e)
    return []
  }
}
