// src/lib/mock-db/orders-read.ts
// Baca pesanan: daftar OMS (filter), detail, kandidat cron (sinkron resi, tanggal terima,
// tagihan kedaluwarsa), pencarian by telepon/email, dan pencarian cepat header OMS.
// Dipecah dari orders.ts (audit kerapian 16 Nov 2026) — isi fungsi tidak berubah.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { readWarehouses } from '@/lib/mock-db/warehouses'
import {
  ORDER_ISSUE_CANDIDATE_FILTER,
  ORDER_ISSUE_CANDIDATE_FILTER_LEGACY,
  classifyOrderIssue,
  type OrderIssueKind,
} from '@/lib/order-issues'
import type { RevenueOrderRow } from '@/lib/dashboard-revenue'
import { paymentMethodLabel } from '@/lib/payment-method'
import type { OmsSearchResult } from '@/types/oms-search'
import type { Order, OrderItem, OrderPaymentStatus, OrderFulfillmentStatus } from '@/types/order'
import {
  DB_TO_PAYMENT,
  DB_TO_STATUS,
  OrderRow,
  PAYMENT_TO_DB,
  STATUS_TO_DB,
  itemRowToItem,
  readOrderItemRows,
  resolveItemInfo,
  resolveWarehouseNames,
  rowToOrder,
} from '@/lib/mock-db/orders-shared'

// === Filter Options untuk query dinamis ===

// Nilai khusus filter gudang: hanya pesanan yang BELUM punya gudang pemenuh
// (orders.warehouse_id NULL — pesanan sebelum fitur multi-gudang ada). Dipakai agar pesanan lama
// tetap bisa ditemukan & diaudit, bukan hilang dari daftar.
export const WAREHOUSE_FILTER_NONE = 'none'

export type OrderFilterOptions = {
  dari?: string
  sampai?: string
  kurir?: string
  pembayaran?: OrderPaymentStatus
  status?: OrderFulfillmentStatus // status alur pesanan (tab di halaman OMS)
  // Gudang pemenuh — BANYAK nilai (filter multi-select di UI). Isi = id gudang dan/atau
  // WAREHOUSE_FILTER_NONE untuk warehouse_id NULL. Array kosong/undefined = tanpa filter gudang.
  gudang?: string[]
  sortBy?: 'total' | 'tanggal'
  order?: 'asc' | 'desc'
  // Hanya pesanan yang PERLU TINDAKAN jenis ini (lihat src/lib/order-issues.ts). Tujuan tautan
  // dari kotak "Perlu tindakan" di dashboard & notifikasi lonceng.
  masalah?: OrderIssueKind
  // Hanya paket yang menunggu kurir TANPA jadwal jemput tercatat: Diproses, resi terbit (BOOKED),
  // pickup_date kosong — dibooking sebelum kolomnya ada. Tujuan tombol kuning di kartu penjemputan;
  // definisinya sama dengan lib/pickup-summary-aggregate.ts.
  tanpaJadwal?: boolean
}


// === Baca ===

// Membaca pesanan dengan filter (tanggal, kurir, status pembayaran) & sorting.
// Query dijalankan di Supabase (server-side), bukan fetch-all-then-filter.
//
// `issueFilter` hanya untuk pemanggilan ulang internal: penyaring kandidat pesanan bermasalah tanpa
// kolom stock_restore_pending, bila migration 20261111120000 belum dijalankan.
export async function readOrdersFiltered(
  opts: OrderFilterOptions = {},
  issueFilter: string = ORDER_ISSUE_CANDIDATE_FILTER,
): Promise<Order[]> {
  const supabase = createAdminClient()

  // Mulai dari base query
  let query = supabase.from('orders').select('*')

  // Filter range tanggal (created_at inclusive both ends)
  if (opts.dari) {
    query = query.gte('created_at', `${opts.dari}T00:00:00Z`)
  }
  if (opts.sampai) {
    query = query.lte('created_at', `${opts.sampai}T23:59:59Z`)
  }

  // Filter kurir (exact match)
  if (opts.kurir) {
    query = query.eq('nama_ekspedisi', opts.kurir)
  }

  // Filter status pembayaran
  if (opts.pembayaran) {
    query = query.eq('status_pembayaran', PAYMENT_TO_DB[opts.pembayaran])
  }

  // Filter status alur pesanan (tab di halaman OMS). Label Indonesia → enum DB.
  if (opts.status) {
    query = query.eq('order_status', STATUS_TO_DB[opts.status])
  }

  // Filter gudang pemenuh — BISA BEBERAPA sekaligus.
  // 'none' = pesanan lama yang belum punya gudang (warehouse_id NULL). NULL tak pernah cocok
  // dengan perbandingan biasa di SQL, jadi butuh `is.null`, bukan `eq`/`in`.
  //
  // Saat 'none' dipilih BERSAMA id gudang, keduanya WAJIB digabung dalam SATU .or(): merangkai
  // .in(...).is(...) akan menghasilkan AND ("warehouse_id ada di daftar DAN sekaligus NULL") yang
  // mustahil benar, sehingga tabel tampil kosong tanpa error apa pun.
  if (opts.gudang && opts.gudang.length > 0) {
    const ids = opts.gudang.filter((v) => v !== WAREHOUSE_FILTER_NONE)
    const includeNull = opts.gudang.includes(WAREHOUSE_FILTER_NONE)

    if (includeNull && ids.length > 0) {
      query = query.or(`warehouse_id.in.(${ids.join(',')}),warehouse_id.is.null`)
    } else if (includeNull) {
      query = query.is('warehouse_id', null)
    } else {
      query = query.in('warehouse_id', ids)
    }
  }

  // Filter pesanan bermasalah — dua tahap, seperti readOrderIssues (mock-db/order-issues.ts):
  // penyaringan KASAR di database (hanya pesanan berjalan / yang meninggalkan jejak galat),
  // lalu penilaian TEPAT di JS karena dua kriterianya bergantung waktu (15 menit, 2 hari).
  if (opts.masalah) {
    query = query.or(issueFilter)
  }

  if (opts.tanpaJadwal) {
    query = query.eq('order_status', 'PROCESSING').eq('shipment_status', 'BOOKED').is('pickup_date', null)
  }

  // Sorting
  const sortColumn = opts.sortBy === 'total' ? 'jumlah_total' : 'created_at'
  const ascending = opts.order === 'asc'
  query = query.order(sortColumn, { ascending })

  const { data, error } = await query

  if (
    error &&
    opts.masalah &&
    issueFilter !== ORDER_ISSUE_CANDIDATE_FILTER_LEGACY &&
    (error.code === '42703' || error.code === 'PGRST204')
  ) {
    return readOrdersFiltered(opts, ORDER_ISSUE_CANDIDATE_FILTER_LEGACY)
  }
  if (error) {
    console.error('Gagal membaca pesanan dari Supabase:', error.message)
    return []
  }

  let rows = (data as OrderRow[]) ?? []
  if (opts.masalah) {
    const nowMs = Date.now()
    const masalah = opts.masalah
    rows = rows.filter((r) => classifyOrderIssue(r, nowMs) === masalah)
  }
  if (rows.length === 0) return []

  // Ambil items & resolve produk (sama seperti readOrders)
  const itemRows = await readOrderItemRows(supabase, rows.map((r) => r.id))

  const { info, variantInfo } = await resolveItemInfo(supabase, itemRows)
  const itemsByOrder = new Map<string, OrderItem[]>()
  for (const ir of itemRows) {
    const list = itemsByOrder.get(ir.order_id) ?? []
    list.push(itemRowToItem(ir, info, variantInfo))
    itemsByOrder.set(ir.order_id, list)
  }

  const warehouseNames = await resolveWarehouseNames(rows)
  return rows.map((r) => rowToOrder(r, itemsByOrder.get(r.id) ?? [], warehouseNames))
}

// Membaca seluruh pesanan (terbaru dulu) beserta item-nya, untuk tabel & widget OMS.
// Array kosong bila terjadi error agar UI tidak crash.
export async function readOrders(): Promise<Order[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Gagal membaca pesanan dari Supabase:', error.message)
    return []
  }

  const rows = (data as OrderRow[]) ?? []
  if (rows.length === 0) return []

  // Ambil semua item untuk order-order ini dalam satu query, lalu kelompokkan
  const itemRows = await readOrderItemRows(supabase, rows.map((r) => r.id))

  const { info, variantInfo } = await resolveItemInfo(supabase, itemRows)
  const itemsByOrder = new Map<string, OrderItem[]>()
  for (const ir of itemRows) {
    const list = itemsByOrder.get(ir.order_id) ?? []
    list.push(itemRowToItem(ir, info, variantInfo))
    itemsByOrder.set(ir.order_id, list)
  }

  const warehouseNames = await resolveWarehouseNames(rows)
  return rows.map((r) => rowToOrder(r, itemsByOrder.get(r.id) ?? [], warehouseNames))
}

// Membaca N pesanan terbaru untuk widget "Pesanan Terbaru" di Dashboard OMS.
//
// Item pesanan TIDAK diambil (widget hanya menampilkan invoice/nama/total/status pembayaran),
// jadi `items` selalu array kosong. readOrders() menarik SELURUH tabel beserta seluruh
// order_items-nya — memakai itu hanya untuk mengambil 5 baris teratas akan makin mahal seiring
// pesanan bertambah.
export async function getRecentOrders(limit = 5): Promise<Order[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    console.error('Gagal membaca pesanan terbaru dari Supabase:', error.message)
    return []
  }
  return ((data as OrderRow[]) ?? []).map((r) => rowToOrder(r, []))
}

// Membaca kolom minimum yang dibutuhkan Dashboard OMS untuk menghitung pendapatan pada satu
// rentang waktu. Sengaja tidak mengambil order_items maupun nama gudang: dashboard hanya
// menjumlahkan jumlah_total per status, dan menarik item ratusan pesanan hanya untuk dijumlahkan
// adalah pemborosan.
//
// `from` INKLUSIF, `to` EKSKLUSIF (memakai .lt, bukan .lte) — mengikuti batas periode di
// dashboard-period.ts, supaya pesanan tepat tengah malam tidak terhitung di dua periode
// berdampingan sekaligus (yang akan membuat delta pertumbuhan salah).
//
// Agregasi dilakukan di aplikasi (lihat dashboard-revenue.ts), bukan SQL, karena jumlah pesanan
// masih kecil dan logika kategorinya perlu identik dengan yang dipakai UI. Ambang pindah ke
// agregasi SQL/RPC: sekitar 10.000 pesanan per periode.
export async function readOrdersForRevenue(
  from: string,
  to: string,
): Promise<RevenueOrderRow[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('jumlah_total, status_pembayaran, order_status, created_at')
    .gte('created_at', from)
    .lt('created_at', to)

  if (error) {
    console.error('Gagal membaca pendapatan dari Supabase:', error.message)
    return []
  }

  type RevenueRow = Pick<
    OrderRow,
    'jumlah_total' | 'status_pembayaran' | 'order_status' | 'created_at'
  >
  return ((data as RevenueRow[]) ?? []).map((row) => {
    const status = DB_TO_STATUS[row.order_status]
    return {
      totalAmount: row.jumlah_total,
      paymentStatus: DB_TO_PAYMENT[row.status_pembayaran] ?? 'Menunggu',
      // order_status NULL pada baris warisan → status dibiarkan undefined (bukan ditebak),
      // sehingga kategorinya ditentukan oleh status pembayaran saja.
      ...(status ? { status } : {}),
      date: row.created_at,
    }
  })
}

// Membaca satu pesanan berdasarkan nomor invoice. null bila tidak ditemukan.
export async function getOrderByOrderId(orderId: string): Promise<Order | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('nomor_invoice', orderId)
    .maybeSingle()

  if (error) {
    console.error('Gagal membaca pesanan dari Supabase:', error.message)
    return null
  }
  if (!data) return null

  const row = data as OrderRow
  const itemRows = await readOrderItemRows(supabase, [row.id])
  const { info, variantInfo } = await resolveItemInfo(supabase, itemRows)
  // Nama gudang ikut di-resolve: modal detail pesanan OMS memakai objek Order yang sama.
  const warehouseNames = await resolveWarehouseNames([row])

  return rowToOrder(
    row,
    itemRows.map((ir) => itemRowToItem(ir, info, variantInfo)),
    warehouseNames,
  )
}

// === Sinkronisasi status dari kurir ===

// Pesanan yang layak diperiksa ke API kurir. Sengaja RAMPING (tanpa item, tanpa alamat, tanpa nama
// gudang): sinkronisasi hanya butuh status + resi, dan halaman Pesanan OMS memanggilnya untuk 20
// baris sekaligus. Memakai getOrderByOrderId() di sini berarti 20× (query order + item + produk +
// varian + gudang) hanya untuk membaca tiga kolom.
export type TrackingSyncCandidate = {
  orderId: string // nomor_invoice
  status: OrderFulfillmentStatus
  trackingNumber: string
}

// Menyaring daftar invoice → hanya yang benar-benar layak diperiksa ke kurir.
//
// Tiga syarat, semuanya dijalankan sebagai filter DB (bukan di JS) supaya baris yang tak relevan
// tak pernah ikut terbaca:
//   1. `status_pembayaran = PAID` — pesanan belum dibayar TIDAK boleh terdorong maju oleh peristiwa
//      kurir apa pun. Ini pagar terpenting di sini.
//   2. `order_status ∈ (PROCESSING, SHIPPED)` — hanya yang masih bisa maju. COMPLETED & CANCELLED
//      sudah final; memeriksanya cuma membuang panggilan API.
//   3. punya `no_tracking` — tanpa resi tak ada yang bisa dilacak.
//
// Array kosong bila `invoices` kosong (jangan kirim query `.in()` dengan daftar kosong).
export async function readTrackingSyncCandidates(
  invoices: string[],
): Promise<TrackingSyncCandidate[]> {
  if (invoices.length === 0) return []

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice, order_status, no_tracking')
    .in('nomor_invoice', invoices)
    .eq('status_pembayaran', PAYMENT_TO_DB['Lunas'])
    .in('order_status', [STATUS_TO_DB['Diproses'], STATUS_TO_DB['Dikirim']])
    .not('no_tracking', 'is', null)

  if (error) {
    console.error('Gagal membaca kandidat sinkronisasi tracking:', error.message)
    return []
  }

  const rows = (data as Pick<OrderRow, 'nomor_invoice' | 'order_status' | 'no_tracking'>[]) ?? []
  return rows.flatMap((row) => {
    const status = DB_TO_STATUS[row.order_status]
    const trackingNumber = row.no_tracking?.trim()
    // Baris tanpa invoice tak bisa dirujuk oleh updateOrderStatus (yang mencocokkan nomor_invoice),
    // dan status di luar peta = nilai DB yang tak dikenal app. Keduanya dilewati, bukan ditebak.
    if (!row.nomor_invoice || !status || !trackingNumber) return []
    return [{ orderId: row.nomor_invoice, status, trackingNumber }]
  })
}

// Potret status terkini beberapa pesanan — untuk penyegaran berkala tabel Pesanan OMS.
export type OrderStatusSnapshot = {
  orderId: string
  status: OrderFulfillmentStatus
  paymentStatus: OrderPaymentStatus
  trackingNumber?: string
}

// Status, pembayaran, dan resi pesanan-pesanan yang diminta, dari DB (satu query, tiga kolom).
//
// KENAPA ADA: sejak webhook Mengantar (29 Nov 2026) status bisa berubah di DB tanpa halaman OMS
// tahu. Penyegaran berkala tabel cukup MEMBACA kolom ini — tak perlu bertanya ke API kurir yang
// lambat (sampai 4 dtk per resi). Sengaja ramping: tanpa item, alamat, atau data pembeli, jadi tak
// ada yang perlu disensor untuk peran staff.
export async function readOrderStatusSnapshots(invoices: string[]): Promise<OrderStatusSnapshot[]> {
  if (invoices.length === 0) return []

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice, order_status, status_pembayaran, no_tracking')
    .in('nomor_invoice', invoices)

  if (error) {
    console.error('Gagal membaca status pesanan:', error.message)
    return []
  }

  const rows =
    (data as Pick<OrderRow, 'nomor_invoice' | 'order_status' | 'status_pembayaran' | 'no_tracking'>[]) ?? []
  return rows.flatMap((row) => {
    const status = DB_TO_STATUS[row.order_status]
    if (!row.nomor_invoice || !status) return []
    return [
      {
        orderId: row.nomor_invoice,
        status,
        paymentStatus: DB_TO_PAYMENT[row.status_pembayaran] ?? 'Menunggu',
        trackingNumber: row.no_tracking?.trim() || undefined,
      },
    ]
  })
}

// Satu kandidat sinkron status, dicari dari NOMOR RESI — untuk webhook Mengantar, yang hanya
// mengirim `cnote_no` (+ ORDER_ID Mengantar), bukan nomor invoice kita.
//
// Syaratnya SAMA PERSIS dengan readTrackingSyncCandidates (lunas + status masih bisa maju + punya
// resi): webhook hanyalah pemicu lain untuk aturan yang sama, bukan jalur dengan pagar berbeda.
// null bila tak ada — termasuk resi yang dibuat langsung di dashboard Mengantar, bukan oleh toko.
export async function readTrackingSyncCandidateByTracking(
  trackingNumber: string,
): Promise<TrackingSyncCandidate | null> {
  const awb = trackingNumber.trim()
  if (!awb) return null

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice, order_status, no_tracking')
    .eq('no_tracking', awb)
    .eq('status_pembayaran', PAYMENT_TO_DB['Lunas'])
    .in('order_status', [STATUS_TO_DB['Diproses'], STATUS_TO_DB['Dikirim']])
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('Gagal membaca pesanan dari nomor resi:', error.message)
    return null
  }

  const row = data as Pick<OrderRow, 'nomor_invoice' | 'order_status' | 'no_tracking'> | null
  const status = row ? DB_TO_STATUS[row.order_status] : undefined
  if (!row?.nomor_invoice || !status) return null
  return { orderId: row.nomor_invoice, status, trackingNumber: awb }
}

// === Tanggal terima dari kurir ===

// Kandidat pemeriksaan "sudah diterima?" yang DISUSUN SENDIRI dari database, tanpa daftar invoice
// dari pemanggil.
//
// Kenapa terpisah dari readTrackingSyncCandidates: fungsi itu menerima daftar invoice yang sedang
// TAMPIL di halaman Pesanan OMS — bentuk yang tak bisa dipakai cron, karena cron tak punya layar
// dan tak tahu harus menanyakan yang mana. Ini versinya yang mencari sendiri.
//
// Syaratnya sama (lunas + status masih bisa maju + punya resi) ditambah satu: `delivered_at`
// masih kosong. Baris yang tanggalnya sudah terkunci tak perlu ditanyakan lagi ke kurir —
// itulah yang membuat biaya cron ini menyusut sendiri seiring waktu, bukan tumbuh.
//
// Diurutkan dari yang TERLAMA supaya pesanan yang paling lama menunggu tak pernah tergeser ke
// belakang antrean oleh pesanan baru saat jumlahnya melebihi `limit`.
export async function readDeliveredCheckCandidates(
  limit = 50,
): Promise<TrackingSyncCandidate[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice, order_status, no_tracking')
    .eq('status_pembayaran', PAYMENT_TO_DB['Lunas'])
    .in('order_status', [STATUS_TO_DB['Diproses'], STATUS_TO_DB['Dikirim']])
    .not('no_tracking', 'is', null)
    .is('delivered_at', null)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (error) {
    // Termasuk 42703 bila migration 20260914120000 belum dijalankan. Daftar kosong = cron
    // melaporkan nol kandidat, bukan meledak — sama seperti penurunan bertahap di saveOrder.
    console.error('Gagal membaca kandidat cek penerimaan:', error.message)
    return []
  }

  const rows = (data as Pick<OrderRow, 'nomor_invoice' | 'order_status' | 'no_tracking'>[]) ?? []
  return rows.flatMap((row) => {
    const status = DB_TO_STATUS[row.order_status]
    const trackingNumber = row.no_tracking?.trim()
    if (!row.nomor_invoice || !status || !trackingNumber) return []
    return [{ orderId: row.nomor_invoice, status, trackingNumber }]
  })
}

// Mengunci tanggal terima sebuah pesanan. `true` bila baris ini yang barusan menuliskannya.
//
// `where delivered_at is null` bukan sekadar penghematan — ia yang membuat SCAN PERTAMA menang.
// Tiga pemicu berbeda memanggil fungsi ini (halaman /track pembeli, sinkronisasi OMS, cron), dan
// tanpa pagar itu setiap pemicu akan menimpa tanggalnya dengan "sekarang", menggeser tenggat
// ulasan maju terus sehingga jendela 14 hari tak pernah benar-benar habis.
//
// `order_status` SENGAJA tidak ikut disentuh. Menaikkannya ke 'Selesai' akan mengunci pesanan
// (status final, tak bisa dibatalkan lewat UI) dan menghentikan sinkronisasi resi, sehingga paket
// yang ternyata retur ke pengirim berhenti terpantau. Pemisahan itulah seluruh alasan kolom ini ada.
export async function markOrderDelivered(
  orderId: string,
  deliveredAtIso = new Date().toISOString(),
): Promise<boolean> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({ delivered_at: deliveredAtIso })
    .eq('nomor_invoice', orderId)
    .is('delivered_at', null)
    .select('id')
    .maybeSingle()

  if (error) {
    console.error(`[orders] gagal menandai ${orderId} diterima:`, error.message)
    return false
  }
  return Boolean(data)
}

// Mencatat bahwa kurir melaporkan paket GAGAL DIJEMPUT (sumber notifikasi "Gagal pickup" di OMS).
// Hanya mengisi bila masih kosong, dan hanya untuk pesanan yang masih Diproses — kabar gagal yang
// terlambat datang untuk paket yang sudah dijemput tak boleh membunyikan alarm.
// true = baru saja ditandai. Kolom belum di-migrate (20261202120000) → dilewati dengan peringatan.
export async function markPickupFailed(
  orderId: string,
  failedAtIso = new Date().toISOString(),
): Promise<boolean> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({ pickup_failed_at: failedAtIso })
    .eq('nomor_invoice', orderId)
    .eq('order_status', STATUS_TO_DB['Diproses'])
    .is('pickup_failed_at', null)
    .select('id')
    .maybeSingle()

  if (error) {
    if (error.code === '42703' || error.code === 'PGRST204') {
      console.warn('[orders] kolom pickup_failed_at belum di-migrate — notifikasi gagal pickup dilewati')
    } else {
      console.error(`[orders] gagal menandai ${orderId} gagal pickup:`, error.message)
    }
    return false
  }
  return Boolean(data)
}

// Invoice pesanan yang pembayarannya SUDAH LEWAT TENGGAT dan tak akan pernah masuk.
//
// Dipakai penyapu kedaluwarsa (/api/cron/expire-orders). Mengembalikan nomor invoice saja, bukan
// Order utuh: pemanggil hanya butuh tahu MANA yang perlu ditutup, lalu membaca detailnya satu per
// satu — jumlahnya sedikit (pesanan basi per hari), jadi N+1 di sini jauh lebih murah daripada
// memuat item + produk + varian untuk baris yang mungkin tak jadi disentuh.
//
// Tiga syarat, seluruhnya filter DB:
//   1. `status_pembayaran = PENDING` — yang sudah Lunas/Gagal tak ada urusannya di sini.
//   2. `order_status = PENDING` — SENGAJA hanya yang masih murni menunggu bayar. Pesanan yang
//      sudah didorong maju admin (mis. PENDING/PROCESSING) TIDAK disentuh: admin melakukannya
//      dengan sadar, dan membatalkannya otomatis akan menghapus keputusan manusia tanpa bertanya.
//      Baris seperti itu memang perlu perhatian, tapi lewat mata admin, bukan lewat penyapu.
//   3. `created_at < cutoff` — pemanggil yang menentukan tenggatnya (umur invoice + tenggang).
//   4. `warehouse_id` TERISI — pagar keselamatan, bukan detail teknis. Lihat di bawah.
//
// ── Kenapa pesanan tanpa gudang SENGAJA dilewati ──
// Pesanan warisan (sebelum sistem multi-gudang & audit stock_mutations) tak punya warehouse_id dan
// tak punya satu pun baris mutasi. Kita TIDAK BISA membuktikan stoknya pernah dipotong dari gudang
// mana pun. Kalau tetap disapu, restoreStock() akan mengkreditkannya ke gudang DEFAULT — menambah
// stok yang mungkin tak pernah dikurangi di sana.
//
// Arah kesalahannya penting: melewatkan pesanan warisan berarti stok tercatat lebih SEDIKIT
// daripada kenyataan (aman — paling banter kehilangan penjualan, dan ketahuan saat stok opname),
// sedangkan menyapunya berarti stok tercatat lebih BANYAK (berbahaya — oversell, pembeli membayar
// barang yang tak ada). Saat ragu, gagal ke arah yang aman.
//
// Baris warisan tetap perlu dibereskan, tapi oleh manusia yang bisa mencocokkan stok fisik —
// bukan oleh penyapu yang berjalan tengah malam tanpa ada yang melihat.
//
// Terlama dulu, supaya batas `limit` memangkas yang paling baru, bukan yang paling lama tertahan.
export async function readExpiredPendingInvoices(
  cutoffIso: string,
  limit = 100,
): Promise<string[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice')
    .eq('status_pembayaran', PAYMENT_TO_DB['Menunggu'])
    .eq('order_status', STATUS_TO_DB['Menunggu Pembayaran'])
    .lt('created_at', cutoffIso)
    .not('warehouse_id', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (error) {
    console.error('Gagal membaca pesanan kedaluwarsa:', error.message)
    return []
  }

  const rows = (data as Pick<OrderRow, 'nomor_invoice'>[]) ?? []
  return rows.map((row) => row.nomor_invoice).filter((invoice): invoice is string => !!invoice)
}

// Pesanan yang SUDAH Dibatalkan tetapi status pembayarannya masih tertinggal di "Menunggu".
//
// Terjadi karena pembatalan manual lewat OMS hanya menyentuh `order_status` — hanya jalur otomatis
// (webhook / penyapu) yang mengubah KEDUA kolom. Akibatnya lencana pembayaran di OMS berbunyi
// "Menunggu" pada pesanan yang sudah mati, seolah uangnya masih mungkin masuk.
//
// TIDAK ADA STOK yang bergerak saat baris ini dibereskan — pesanannya sudah dibatalkan, jadi
// stoknya sudah dikembalikan saat itu. Yang diperbaiki murni pembukuan. Karena itu pula pesanan
// warisan tanpa `warehouse_id` ikut disertakan: pagar gudang pada readExpiredPendingInvoices ada
// untuk melindungi perhitungan stok, dan di sini tak ada perhitungan stok sama sekali.
//
// `created_at < cutoff` tetap dipakai supaya pesanan yang baru saja dibatalkan tidak diberi cap
// Gagal mendahului callback pembayaran yang mungkin masih dalam perjalanan.
export async function readCancelledWithPendingPayment(
  cutoffIso: string,
  limit = 100,
): Promise<string[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice')
    .eq('status_pembayaran', PAYMENT_TO_DB['Menunggu'])
    .eq('order_status', STATUS_TO_DB['Dibatalkan'])
    .lt('created_at', cutoffIso)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (error) {
    console.error('Gagal membaca pesanan batal berstatus bayar tertinggal:', error.message)
    return []
  }

  const rows = (data as Pick<OrderRow, 'nomor_invoice'>[]) ?? []
  return rows.map((row) => row.nomor_invoice).filter((invoice): invoice is string => !!invoice)
}

// Membaca SEMUA pesanan milik satu nomor telepon (untuk lacak/batalkan by no_telepon).
// phone di-cocokkan APA ADANYA (pemanggil wajib menormalkan dulu via normalizePhone).
// Terbaru dulu. Array kosong bila tak ada / error. Server-only.
export async function getOrdersByPhone(phone: string): Promise<Order[]> {
  return readOrdersByColumn('no_telepon', phone, 'by phone')
}

// Semua pesanan milik satu EMAIL, terbaru dulu. Dipakai halaman Pesanan Saya (/pesanan-saya).
//
// Kolomnya bernama `email`, BUKAN `customer_email`. Migration
// 20260624120000_add_orders_customer_email.sql menyebut nama yang kedua, tapi kolom itu tak pernah
// ada di database — `customer_email` membuat PostgREST membalas 42703 (undefined_column). Kolom
// `email` sudah ada sejak tabel dibuat dan itulah yang diisi RPC create_order_with_items lewat
// parameter p_email. Jangan "memperbaiki" nama ini mengikuti file migration tersebut.
//
// `email` yang masuk WAJIB sudah dinormalisasi (huruf kecil) oleh pemanggil — lihat lib/email.ts.
// Pencocokan di sini persis (case-sensitive), jadi email yang disimpan dan yang dicari harus
// melewati normalisasi yang sama.
export async function getOrdersByEmail(email: string): Promise<Order[]> {
  return readOrdersByColumn('email', email, 'by email')
}

// Inti bersama getOrdersByPhone & getOrdersByEmail: baca pesanan yang cocok pada satu kolom,
// lalu lengkapi itemnya. Dipisah agar kedua jalur pencarian tak pernah menyimpang perilakunya —
// satu memuat nama varian dan yang lain tidak, misalnya.
export async function readOrdersByColumn(
  column: 'no_telepon' | 'email',
  value: string,
  labelForLog: string,
): Promise<Order[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq(column, value)
    .order('created_at', { ascending: false })

  if (error) {
    console.error(`Gagal membaca pesanan (${labelForLog}) dari Supabase:`, error.message)
    return []
  }
  const rows = (data as OrderRow[]) ?? []
  if (rows.length === 0) return []

  // Ambil item semua order tsekaligus lalu kelompokkan (sama pola readOrders)
  const itemRows = await readOrderItemRows(supabase, rows.map((r) => r.id))
  const { info, variantInfo } = await resolveItemInfo(supabase, itemRows)
  const itemsByOrder = new Map<string, OrderItem[]>()
  for (const ir of itemRows) {
    const list = itemsByOrder.get(ir.order_id) ?? []
    list.push(itemRowToItem(ir, info, variantInfo))
    itemsByOrder.set(ir.order_id, list)
  }

  return rows.map((r) => rowToOrder(r, itemsByOrder.get(r.id) ?? []))
}

// === Pencarian cepat header OMS ===
//
// Dipakai GET /api/oms/search. Tiga jalur (invoice/resi, nomor HP, nama) sengaja memakai satu
// daftar kolom RAMPING yang sama: panel hasil tak menampilkan alamat, email, nomor HP, maupun item,
// jadi kolom itu tak ikut dibaca sama sekali — data pribadi yang tak diambil tak mungkin bocor.

// Batas hasil pencarian nama/HP. Admin mencari satu pembeli, bukan menelusuri daftar pelanggan.
export const OMS_SEARCH_RESULT_LIMIT = 20

export const OMS_SEARCH_COLUMNS =
  'nomor_invoice, nama_customer, created_at, order_status, status_pembayaran, metode_pembayaran, ' +
  'nama_ekspedisi, no_tracking, warehouse_id, jumlah_total, refund_status'

export type OmsSearchRow = Pick<
  OrderRow,
  | 'nomor_invoice'
  | 'nama_customer'
  | 'created_at'
  | 'order_status'
  | 'status_pembayaran'
  | 'metode_pembayaran'
  | 'nama_ekspedisi'
  | 'no_tracking'
  | 'warehouse_id'
  | 'jumlah_total'
  | 'refund_status'
>

// Baris hasil pencarian tanpa `matchedBy` — kolom itu diputuskan pemanggil yang tahu apa yang dicari.
export type OmsSearchRowResult = Omit<OmsSearchResult, 'matchedBy'>

export async function toSearchResults(rows: OmsSearchRow[]): Promise<OmsSearchRowResult[]> {
  const warehouseNames = new Map<string, string>()
  if (rows.some((r) => r.warehouse_id)) {
    for (const w of await readWarehouses()) warehouseNames.set(w.id, w.nama)
  }
  return rows.map((row) => {
    const result: OmsSearchRowResult = {
      orderId: row.nomor_invoice,
      customerName: row.nama_customer,
      date: row.created_at,
      paymentStatus: DB_TO_PAYMENT[row.status_pembayaran] ?? 'Menunggu',
      totalAmount: row.jumlah_total,
    }
    const status = DB_TO_STATUS[row.order_status]
    if (status) result.status = status
    const methodLabel = paymentMethodLabel(row.metode_pembayaran)
    if (methodLabel) result.paymentMethodLabel = methodLabel
    if (row.nama_ekspedisi) result.courier = row.nama_ekspedisi
    if (row.no_tracking) result.trackingNumber = row.no_tracking
    const warehouseName = row.warehouse_id ? warehouseNames.get(row.warehouse_id) : undefined
    if (warehouseName) result.warehouseName = warehouseName
    if (
      row.refund_status === 'PERLU_REFUND' ||
      row.refund_status === 'SEDANG_DIPROSES' ||
      row.refund_status === 'SUDAH_REFUND' ||
      row.refund_status === 'TIDAK_PERLU'
    ) {
      result.refundStatus = row.refund_status
    }
    return result
  })
}

// Mencari pesanan yang nomor invoice ATAU nomor resinya ada di `tokens`, terbaru dulu.
//
// Dua `.in()` terpisah, bukan satu `.or()`: nilai `.or()` dirangkai sebagai teks filter PostgREST,
// sedangkan `.in()` terparameter penuh. Masing-masing token juga dicoba dalam HURUF BESAR karena
// invoice & resi tersimpan kapital sementara admin sering mengetik huruf kecil.
export async function searchOrdersByInvoiceOrTracking(
  tokens: string[],
): Promise<{ byInvoice: OmsSearchRowResult[]; byTracking: OmsSearchRowResult[] }> {
  const values = [...new Set(tokens.flatMap((t) => [t, t.toUpperCase()]))]
  if (values.length === 0) return { byInvoice: [], byTracking: [] }

  const supabase = createAdminClient()
  const [invoiceRes, trackingRes] = await Promise.all([
    supabase.from('orders').select(OMS_SEARCH_COLUMNS).in('nomor_invoice', values),
    supabase.from('orders').select(OMS_SEARCH_COLUMNS).in('no_tracking', values),
  ])
  if (invoiceRes.error) console.error('Gagal mencari pesanan (invoice):', invoiceRes.error.message)
  if (trackingRes.error) console.error('Gagal mencari pesanan (resi):', trackingRes.error.message)

  const invoiceRows = (invoiceRes.data as unknown as OmsSearchRow[] | null) ?? []
  const invoices = new Set(invoiceRows.map((r) => r.nomor_invoice))
  // Pesanan yang cocok lewat keduanya cukup muncul sekali, sebagai hasil invoice.
  const trackingRows = ((trackingRes.data as unknown as OmsSearchRow[] | null) ?? []).filter(
    (r) => !invoices.has(r.nomor_invoice),
  )

  const [byInvoice, byTracking] = await Promise.all([
    toSearchResults(invoiceRows),
    toSearchResults(trackingRows),
  ])
  return { byInvoice, byTracking }
}

// Pesanan yang nomor invoice ATAU resinya MENGANDUNG salah satu `fragments` (tanpa beda huruf
// besar/kecil), terbaru dulu — mis. "GK8RF44F" atau "20261119" menemukan INV-20261119-GK8RF44F.
// Cadangan setelah pencocokan persis tak menemukan apa pun; pemanggil menyaring potongan < 4 karakter.
//
// Wildcard di-escape (pola SEC-023) walau potongan sudah tervalidasi huruf/angka/tanda hubung — dua
// lapis supaya perubahan validasi kelak tak diam-diam membuat "%" mencocokkan semua pesanan.
// `%teks%` tak bisa memakai indeks btree; dengan ribuan pesanan masih hitungan milidetik. Bila kelak
// lambat: indeks trigram (pg_trgm) pada nomor_invoice & no_tracking, tanpa mengubah kode ini.
export async function searchOrdersByInvoiceOrTrackingFragment(
  fragments: string[],
): Promise<{ byInvoice: OmsSearchRowResult[]; byTracking: OmsSearchRowResult[]; truncated: boolean }> {
  if (fragments.length === 0) return { byInvoice: [], byTracking: [], truncated: false }
  const supabase = createAdminClient()
  const escape = (s: string) => s.replace(/[\\%_*]/g, (ch) => `\\${ch}`)
  const cari = (kolom: 'nomor_invoice' | 'no_tracking', f: string) =>
    supabase
      .from('orders')
      .select(OMS_SEARCH_COLUMNS)
      .ilike(kolom, `%${escape(f)}%`)
      .order('created_at', { ascending: false })
      .limit(OMS_SEARCH_RESULT_LIMIT + 1)

  const hasil = await Promise.all(fragments.flatMap((f) => [cari('nomor_invoice', f), cari('no_tracking', f)]))
  const invoiceRows = new Map<string, OmsSearchRow>()
  const trackingRows = new Map<string, OmsSearchRow>()
  hasil.forEach((res, i) => {
    if (res.error) {
      console.error('Gagal mencari pesanan (potongan invoice/resi):', res.error.message)
      return
    }
    const tujuan = i % 2 === 0 ? invoiceRows : trackingRows
    for (const row of (res.data as unknown as OmsSearchRow[] | null) ?? []) tujuan.set(row.nomor_invoice, row)
  })
  // Pesanan yang cocok lewat keduanya cukup muncul sekali, sebagai hasil invoice.
  for (const inv of invoiceRows.keys()) trackingRows.delete(inv)

  const urut = (rows: OmsSearchRow[]) =>
    rows.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
  const semua = [...urut([...invoiceRows.values()]), ...urut([...trackingRows.values()])]
  const truncated = semua.length > OMS_SEARCH_RESULT_LIMIT
  const dipakai = semua.slice(0, OMS_SEARCH_RESULT_LIMIT)
  const dariInvoice = dipakai.filter((r) => invoiceRows.has(r.nomor_invoice))
  const dariResi = dipakai.filter((r) => !invoiceRows.has(r.nomor_invoice))

  const [byInvoice, byTracking] = await Promise.all([toSearchResults(dariInvoice), toSearchResults(dariResi)])
  return { byInvoice, byTracking, truncated }
}

// Pesanan milik satu nomor HP (sudah dinormalisasi 08xxxxxxxxxx), terbaru dulu.
// Mengambil satu baris lebih dari batas supaya pemanggil tahu hasilnya terpotong.
export async function searchOrdersByPhone(phone: string): Promise<OmsSearchRowResult[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select(OMS_SEARCH_COLUMNS)
    .eq('no_telepon', phone)
    .order('created_at', { ascending: false })
    .limit(OMS_SEARCH_RESULT_LIMIT + 1)
  if (error) {
    console.error('Gagal mencari pesanan (nomor HP):', error.message)
    return []
  }
  return toSearchResults((data as unknown as OmsSearchRow[] | null) ?? [])
}

// Pesanan yang nama pembelinya MENGANDUNG `name` (tanpa beda huruf besar/kecil), terbaru dulu.
//
// Wildcard pattern matching di-escape lebih dulu (pola sama dengan admins.ts, SEC-023): tanpa itu
// mengetik "%" saja akan mencocokkan SEMUA pesanan dan menjadikan pencarian nama daftar pelanggan
// lengkap. Satu baris lebih dari batas diambil supaya pemanggil tahu hasilnya terpotong.
export async function searchOrdersByCustomerName(name: string): Promise<OmsSearchRowResult[]> {
  const escaped = name.replace(/[\\%_*]/g, (ch) => `\\${ch}`)
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select(OMS_SEARCH_COLUMNS)
    .ilike('nama_customer', `%${escaped}%`)
    .order('created_at', { ascending: false })
    .limit(OMS_SEARCH_RESULT_LIMIT + 1)
  if (error) {
    console.error('Gagal mencari pesanan (nama):', error.message)
    return []
  }
  return toSearchResults((data as unknown as OmsSearchRow[] | null) ?? [])
}

// Mengambil UUID internal pesanan dari nomor invoice. Dipakai untuk mengisi
// stock_mutations.order_id (FK ke orders.id) — di lapisan app pesanan diidentifikasi oleh
// nomor_invoice, sementara FK butuh id aslinya.
export async function getOrderUuidByInvoice(invoice: string): Promise<string | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('id')
    .eq('nomor_invoice', invoice)
    .maybeSingle()

  if (error) {
    console.error('Gagal membaca id pesanan:', error.message)
    return null
  }
  return (data as { id: string } | null)?.id ?? null
}
