// src/lib/mock-db/orders-shared.ts
// Bagian bersama modul pesanan: pemetaan enum DB<->app, bentuk baris, galat checkout,
// nomor invoice, dan rowToOrder. Dipakai modul orders-* lain; pemanggil luar lewat @/lib/mock-db/orders.
// Dipecah dari orders.ts (audit kerapian 16 Nov 2026) — isi fungsi tidak berubah.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { readWarehouses } from '@/lib/mock-db/warehouses'
import { parseAppliedPromos } from '@/lib/applied-promos'
import { paketItemKey, parseKomponenSnapshot, type KomponenLabel } from '@/lib/paket'
import { parseStockRestorePending, pendingUnitCount } from '@/lib/stock-restore'
import type { Order, OrderItem, OrderPaymentStatus, OrderFulfillmentStatus } from '@/types/order'

// === Pemetaan enum DB <-> app ===

export const DB_TO_PAYMENT: Record<string, OrderPaymentStatus> = {
  PENDING: 'Menunggu',
  PAID: 'Lunas',
  FAILED: 'Gagal',
}
export const PAYMENT_TO_DB: Record<OrderPaymentStatus, string> = {
  Menunggu: 'PENDING',
  Lunas: 'PAID',
  Gagal: 'FAILED',
}
export const DB_TO_STATUS: Record<string, OrderFulfillmentStatus> = {
  PENDING: 'Menunggu Pembayaran',
  PROCESSING: 'Diproses',
  SHIPPED: 'Dikirim',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
}
export const STATUS_TO_DB: Record<OrderFulfillmentStatus, string> = {
  'Menunggu Pembayaran': 'PENDING',
  Diproses: 'PROCESSING',
  Dikirim: 'SHIPPED',
  Selesai: 'COMPLETED',
  Dibatalkan: 'CANCELLED',
}

// === Bentuk baris DB ===

export type OrderRow = {
  id: string
  nomor_invoice: string
  email: string | null
  no_telepon: string | null
  nama_customer: string
  jumlah_total: number
  shipping_address: string | null
  provinsi: string | null
  kota: string | null
  kecamatan: string | null
  kelurahan: string | null
  kodepos: string | null
  nama_ekspedisi: string | null
  jenis_layanan: string | null
  no_tracking: string | null
  status_pembayaran: string
  id_transaksi: string | null
  // Tagihan Xendit yang masih berlaku (migration 20260908120000) — optional, alasan sama seperti
  // kolom baru lain di bawah. Dipakai agar satu pesanan tak menerbitkan tagihan berkali-kali.
  invoice_url?: string | null
  invoice_expires_at?: string | null
  // Hasil upaya mematikan tagihan saat pembatalan (migration 20260910120000) — optional, alasan
  // sama. `invoice_expire_error` terisi = pesanan batal tapi tagihannya MASIH BISA DIBAYAR.
  invoice_expired_at?: string | null
  invoice_expire_error?: string | null
  // Stok yang gagal kembali saat batal (migration 20261111120000, audit U4) — optional, alasan sama.
  stock_restore_pending?: unknown
  // Pengembalian dana (migration 20260910130000) — optional, alasan sama.
  refund_status?: string | null
  refund_amount?: number | null
  refund_note?: string | null
  refund_at?: string | null
  refund_by?: string | null
  refund_reference?: string | null
  // Penanda GA4 pembeli (migration 20260923120000 & 20260924120000) — optional, alasan sama.
  ga_client_id?: string | null
  ga_session_id?: string | null
  // Penanda Meta Pixel pembeli (migration 20261015120000) — optional, alasan sama.
  meta_fbp?: string | null
  meta_fbc?: string | null
  // Estimasi lama pengiriman dari Mengantar (migration 20260924130000) — optional, alasan sama.
  estimasi_kirim?: string | null
  // Kolom baru (migration 20260827120000). Optional di tipe ini supaya kode tetap jalan bila
  // migration belum di-apply — PostgREST tak mengembalikan kolom yang belum ada.
  ongkos_kirim?: number | null
  // Angka & snapshot promo (migration 20260907130000) — optional, alasan sama.
  diskon?: number | null
  ongkos_kirim_ditanggung?: number | null
  promo_terpakai?: unknown
  // Metode pembayaran dari callback Xendit (migration 20260828120000) — optional, alasan sama.
  metode_pembayaran?: string | null
  order_status: string
  destination_id: string | null
  warehouse_id?: string | null // gudang pemenuh (kolom baru; null untuk pesanan lama)
  // Hasil booking kurir (kolom baru; undefined bila migration shipment belum di-apply)
  shipment_status?: string | null
  shipment_error?: string | null
  shipment_booked_at?: string | null
  shipment_booking_started_at?: string | null // migration 20261119120000 (audit U5)
  // Jadwal penjemputan kurir saat booking (migration 20261009120000) — optional, alasan sama.
  pickup_date?: string | null // YYYY-MM-DD (WIB)
  pickup_time_id?: string | null
  // Kapan kurir menyatakan paket diterima (migration 20260914120000) — optional, alasan sama
  // seperti kolom baru lain di atas: PostgREST tak mengembalikan kolom yang belum ada.
  delivered_at?: string | null
  // Tanggal lunas (migration 20261123130000) — optional, alasan sama.
  paid_at?: string | null
  // Kurir melaporkan penjemputan gagal (migration 20261202120000) — optional, alasan sama.
  pickup_failed_at?: string | null
  // Nomor invoice FAT (migration 20261129120000) — optional, alasan sama.
  nomor_invoice_fat?: string | null
  // Identitas pengiriman di sisi Mengantar (migration 20260909120000) — optional, alasan sama.
  // Dipakai untuk MEMBATALKAN penjemputan; DELETE /order tak menerima nomor resi.
  mengantar_order_object_id?: string | null
  mengantar_order_id?: string | null
  mengantar_batch_id?: string | null
  created_at: string
}

export type OrderItemRow = {
  order_id: string
  product_id: string
  quantity: number
  price_at_purchase: number
  is_promo_item?: boolean // penanda produk gratis promo (kolom baru; opsional untuk baris warisan)
  promotion_id?: string | null // id promosi penyebab gratis (kolom baru)
  variant_id?: string | null // varian produk yang dipilih (kolom baru; null bila tak bervarian)
  combo_id?: string | null // paket asal baris ini (migration 20260907130000) — dibaca untuk GA4 purchase
  komponen_paket?: unknown // potret isi produk paket (migration 20261027120000); null = produk biasa
  product_name?: string | null // potret nama produk saat beli (migration 20261116140000)
  variant_name?: string | null // potret nama varian saat beli (migration 20261116140000)
  kena_ppn?: boolean // potret products.kena_ppn saat beli (migration 20261126130000)
  harga_normal?: number | null // potret harga satuan sebelum potongan paket (migration 20261126130000)
}

export const ORDER_ITEM_COLUMNS =
  'order_id, product_id, quantity, price_at_purchase, is_promo_item, promotion_id, variant_id, combo_id'

// Membaca baris order_items beberapa pesanan sekaligus, termasuk kolom yang datang dari migration
// belakangan (komponen_paket 20261027120000; product_name & variant_name 20261116140000; kena_ppn &
// harga_normal 20261126130000 untuk ekspor PPN tim FAT). Bila
// sebuah kolom belum ada di database, dibaca ulang dengan daftar yang lebih pendek — tanpa cadangan
// ini SELURUH item pesanan akan terbaca kosong.
export const ORDER_ITEM_COLUMN_SETS = [
  `${ORDER_ITEM_COLUMNS}, komponen_paket, product_name, variant_name, kena_ppn, harga_normal`,
  `${ORDER_ITEM_COLUMNS}, komponen_paket, product_name, variant_name`,
  `${ORDER_ITEM_COLUMNS}, komponen_paket`,
  ORDER_ITEM_COLUMNS,
]

export async function readOrderItemRows(
  supabase: ReturnType<typeof createAdminClient>,
  orderIds: string[],
): Promise<OrderItemRow[]> {
  for (const columns of ORDER_ITEM_COLUMN_SETS) {
    const { data, error } = await supabase.from('order_items').select(columns).in('order_id', orderIds)
    if (error?.code === '42703' || error?.code === 'PGRST204') continue
    return (data as unknown as OrderItemRow[]) ?? []
  }
  return []
}

// === Error khusus stok tidak cukup (dilempar dari saveOrder) ===

// Dilempar bila stok salah satu produk tidak mencukupi saat checkout.
// Route menangkapnya untuk menampilkan pesan "Stok produk {nama} tidak mencukupi".
// Kuota promo habis saat pesanan disimpan (create_order_with_items me-raise
// 'PROMO_QUOTA_EXHAUSTED:<nama promo>'): pembeli lain mengambil kuota terakhir di antara
// pemeriksaan server dan transaksi. Transaksi sudah di-rollback DB — stok tak berkurang.
export class PromoQuotaError extends Error {
  promoName: string
  constructor(promoName: string) {
    super(`Kuota promo ${promoName} sudah habis`)
    this.name = 'PromoQuotaError'
    this.promoName = promoName
  }
}

export class OrderStockError extends Error {
  productName: string
  constructor(productName: string) {
    super(`Stok produk ${productName} tidak mencukupi`)
    this.name = 'OrderStockError'
    this.productName = productName
  }
}

// === Helper ===

// true bila galat ini berarti "kolomnya tidak ada".
//   PGRST204 — kolom tak ada di schema cache PostgREST (bentuk yang biasa muncul dari supabase-js)
//   42703    — undefined_column dari Postgres sendiri
export function isUnknownColumnError(error: { code?: string; message?: string }): boolean {
  if (error.code === 'PGRST204' || error.code === '42703') return true
  const message = error.message ?? ''
  return /column/i.test(message) && /(does not exist|could not find)/i.test(message)
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Membuat nomor invoice: INV-{YYYY}{MM}{DD}-{8 karakter acak}, mis. INV-20260601-K7QM4T2X.
//
// KENAPA 8 KARAKTER, BUKAN 4 DIGIT seperti sebelumnya: nomor invoice adalah satu-satunya kunci
// halaman /track — halaman itu tak memverifikasi kepemilikan apa pun (karena itu nama, telepon,
// dan detail jalan di sana sudah di-mask). Dengan 4 digit desimal hanya ada 9.000 kemungkinan per
// tanggal, jadi seluruh pesanan satu hari bisa dienumerasi dalam hitungan menit — dan sejak kartu
// produk ditambahkan, halaman itu juga menampilkan isi belanja beserta nominalnya.
// 8 karakter × 5 bit = 40 bit ≈ 1,1 × 10^12 kemungkinan per tanggal.
//
// Memakai crypto.randomUUID() sebagai sumber acak (bukan Math.random yang TIDAK aman secara
// kriptografis dan bisa diprediksi dari keluaran sebelumnya).
//
// Alfabet = Crockford base32: tanpa I, L, O, U sehingga tak ada pasangan huruf/angka yang mudah
// tertukar saat pembeli membacakan nomornya lewat telepon/WhatsApp. Panjangnya TEPAT 32 supaya
// pemetaan 5-bit → 1 karakter tidak berbias; alfabet yang bukan pangkat dua akan membuat sebagian
// karakter lebih sering muncul dan itu mengurangi entropi nyata.
export const INVOICE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const INVOICE_RANDOM_LENGTH = 8 // 8 × 5 bit = 40 bit acak

export function generateInvoiceNumber(): string {
  const d = new Date()
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  // randomUUID → 32 digit hex acak-aman; 10 digit pertama = 40 bit yang dipakai di bawah.
  // Dipecah dengan modulo/pembagian, BUKAN operator bit (`&`/`>>`): operator bit JavaScript
  // memotong operandnya ke 32 bit, sehingga 8 bit teratas akan hilang tanpa suara.
  // 2^40 masih jauh di bawah Number.MAX_SAFE_INTEGER, jadi aritmetikanya tetap eksak.
  let bits = parseInt(crypto.randomUUID().replace(/-/g, '').slice(0, 10), 16)
  let rand = ''
  for (let i = 0; i < INVOICE_RANDOM_LENGTH; i += 1) {
    rand = INVOICE_ALPHABET[bits % INVOICE_ALPHABET.length] + rand
    bits = Math.floor(bits / INVOICE_ALPHABET.length)
  }
  return `INV-${ymd}-${rand}`
}

// Info produk yang di-resolve saat baca order (order_items hanya simpan id/harga/qty).
export type ResolvedProduct = { name: string; imageUrl: string; sku?: string }

// Mengambil nama + foto produk untuk sekumpulan product_id (order_items tak menyimpannya).
// Hanya query id ber-format UUID (produk OMS); id dummy dilewati (fallback nama/foto generik).
export async function resolveProductInfo(
  supabase: ReturnType<typeof createAdminClient>,
  productIds: string[],
): Promise<Map<string, ResolvedProduct>> {
  const ids = [...new Set(productIds)].filter((id) => UUID_RE.test(id))
  const map = new Map<string, ResolvedProduct>()
  if (ids.length === 0) return map
  const { data } = await supabase.from('products').select('id, name, image_url, sku').in('id', ids)
  for (const p of (data as { id: string; name: string; image_url: string | null; sku: string | null }[] | null) ?? []) {
    map.set(p.id, { name: p.name, imageUrl: p.image_url ?? '', ...(p.sku ? { sku: p.sku } : {}) })
  }
  return map
}

// Mengambil nama + SKU varian untuk sekumpulan variant_id (order_items hanya simpan id).
export type ResolvedVariant = { name: string; sku?: string }
export async function resolveVariantNames(
  supabase: ReturnType<typeof createAdminClient>,
  variantIds: (string | null | undefined)[],
): Promise<Map<string, ResolvedVariant>> {
  const ids = [...new Set(variantIds)].filter((id): id is string => Boolean(id) && UUID_RE.test(id as string))
  const map = new Map<string, ResolvedVariant>()
  if (ids.length === 0) return map
  const { data } = await supabase.from('product_variants').select('id, nama_varian, sku').in('id', ids)
  for (const v of (data as { id: string; nama_varian: string; sku: string | null }[] | null) ?? []) {
    map.set(v.id, { name: v.nama_varian, ...(v.sku ? { sku: v.sku } : {}) })
  }
  return map
}

// Nama/foto/SKU produk + nama/SKU varian untuk sekumpulan baris order_items — TERMASUK isi paket
// dari potret komponen_paket, supaya Detail Pesanan OMS bisa menampilkan "Isi paket" (nama + SKU)
// tanpa query tambahan per baris. Tetap dua query (produk, varian) berapa pun jumlah barisnya.
export async function resolveItemInfo(
  supabase: ReturnType<typeof createAdminClient>,
  itemRows: OrderItemRow[],
): Promise<{ info: Map<string, ResolvedProduct>; variantInfo: Map<string, ResolvedVariant> }> {
  const productIds = itemRows.map((r) => r.product_id)
  const variantIds: (string | null | undefined)[] = itemRows.map((r) => r.variant_id)
  for (const r of itemRows) {
    for (const k of parseKomponenSnapshot(r.komponen_paket) ?? []) {
      productIds.push(k.productId)
      if (k.variantId) variantIds.push(k.variantId)
    }
  }
  const [info, variantInfo] = await Promise.all([
    resolveProductInfo(supabase, productIds),
    resolveVariantNames(supabase, variantIds),
  ])
  return { info, variantInfo }
}

// Mengubah baris order_items → OrderItem (nama & foto di-resolve dari peta produk; nama varian dari peta varian).
export function itemRowToItem(
  row: OrderItemRow,
  info: Map<string, ResolvedProduct>,
  variantInfo?: Map<string, ResolvedVariant>,
): OrderItem {
  const resolved = info.get(row.product_id)
  const item: OrderItem = {
    productId: row.product_id,
    // Potret nama saat beli didahulukan: riwayat pesanan tak ikut berubah saat produk diganti nama.
    name: row.product_name ?? resolved?.name ?? 'Produk',
    quantity: row.quantity,
    price: row.price_at_purchase,
  }
  if (resolved?.imageUrl) item.imageUrl = resolved.imageUrl
  if (resolved?.sku) item.sku = resolved.sku
  if (row.is_promo_item) item.isPromoItem = true
  if (row.promotion_id) item.promotionId = row.promotion_id
  if (row.combo_id) item.comboId = row.combo_id
  if (row.kena_ppn) item.kenaPpn = true
  if (typeof row.harga_normal === 'number') item.hargaNormal = row.harga_normal
  const komponen = parseKomponenSnapshot(row.komponen_paket)
  if (komponen) {
    item.komponenPaket = komponen
    // Label isi paket (nama terkini + SKU) — untuk daftar kemas di Detail Pesanan OMS.
    const labels: Record<string, KomponenLabel> = {}
    for (const k of komponen) {
      const product = info.get(k.productId)
      const variant = k.variantId ? variantInfo?.get(k.variantId) : undefined
      const sku = variant?.sku ?? product?.sku
      labels[paketItemKey(k)] = {
        name: product?.name ?? 'Produk',
        ...(variant?.name ? { variantName: variant.name } : {}),
        ...(sku ? { sku } : {}),
      }
    }
    item.komponenLabels = labels
  }
  if (row.variant_id) {
    item.variantId = row.variant_id
    const variant = variantInfo?.get(row.variant_id)
    const variantName = row.variant_name ?? variant?.name
    if (variantName) item.variantName = variantName
    // SKU varian lebih spesifik daripada SKU produk induknya.
    if (variant?.sku) item.sku = variant.sku
  }
  return item
}

// Peta id gudang → nama, untuk kolom "Gudang" di tabel Pesanan OMS.
// Membaca SELURUH gudang (termasuk yang nonaktif): pesanan lama bisa saja dipenuhi gudang yang
// kini dinonaktifkan, dan riwayatnya tetap harus terbaca. Jumlah gudang selalu sedikit (satuan),
// jadi satu query tanpa filter lebih murah daripada menyusun daftar id.
export async function resolveWarehouseNames(rows: OrderRow[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  // Tak ada pesanan ber-gudang → jangan buang satu query pun.
  if (!rows.some((r) => r.warehouse_id)) return map
  for (const warehouse of await readWarehouses()) map.set(warehouse.id, warehouse.nama)
  return map
}

// Mengubah baris orders + item-nya menjadi Order (app-facing).
// `warehouseNames` opsional: hanya diisi pemanggil OMS yang butuh kolom Gudang.
export function rowToOrder(row: OrderRow, items: OrderItem[], warehouseNames?: Map<string, string>): Order {
  const order: Order = {
    // Fallback ke id bila nomor_invoice kosong (baris warisan sebelum kolom nomor_invoice ada)
    orderId: row.nomor_invoice ?? row.id,
    customerName: row.nama_customer,
    date: row.created_at,
    items,
    totalAmount: row.jumlah_total,
    paymentStatus: DB_TO_PAYMENT[row.status_pembayaran] ?? 'Menunggu',
  }
  if (row.no_telepon) order.customerPhone = row.no_telepon
  if (row.email) order.customerEmail = row.email
  const status = DB_TO_STATUS[row.order_status]
  if (status) order.status = status
  if (row.nama_ekspedisi || row.jenis_layanan) {
    order.logistics = { courier: row.nama_ekspedisi ?? '', service: row.jenis_layanan ?? '' }
  }
  if (row.no_tracking) order.trackingNumber = row.no_tracking
  // Status pengiriman. Hanya nilai yang dikenal app yang diteruskan; nilai lain (atau kolom yang
  // belum di-migrate) dibiarkan undefined agar UI menampilkannya sebagai "belum dibooking".
  //
  // Daftar ini WAJIB sejalan dengan constraint orders_shipment_status_check di database
  // (migration 20260909130000). Menambah nilai di satu sisi saja menghasilkan kegagalan yang sulit
  // dilacak: kalau hanya di sini, database menolak tulisannya (23514); kalau hanya di database,
  // nilainya tersimpan tapi hilang saat dibaca dan pesanan tampak "belum pernah dibooking".
  if (
    row.shipment_status === "DEFERRED" ||
    row.shipment_status === "BOOKING" ||
    row.shipment_status === "BOOKED" ||
    row.shipment_status === "FAILED" ||
    row.shipment_status === "CANCELLED" ||
    row.shipment_status === "CANCEL_FAILED"
  ) {
    order.shipmentStatus = row.shipment_status
  }
  if (row.shipment_error) order.shipmentError = row.shipment_error
  if (row.shipment_booked_at) order.shipmentBookedAt = row.shipment_booked_at
  if (row.shipment_booking_started_at) order.shipmentBookingStartedAt = row.shipment_booking_started_at
  if (row.pickup_date) order.pickupDate = row.pickup_date
  if (row.delivered_at) order.deliveredAt = row.delivered_at
  if (row.paid_at) order.paidAt = row.paid_at
  if (row.nomor_invoice_fat) order.nomorInvoiceFat = row.nomor_invoice_fat
  if (row.mengantar_order_object_id) order.mengantarObjectId = row.mengantar_order_object_id
  if (row.mengantar_order_id) order.mengantarOrderId = row.mengantar_order_id
  if (row.mengantar_batch_id) order.mengantarBatchId = row.mengantar_batch_id
  if (row.id_transaksi) order.transactionId = row.id_transaksi
  if (row.ga_client_id) order.gaClientId = row.ga_client_id
  if (row.ga_session_id) order.gaSessionId = row.ga_session_id
  if (row.meta_fbp) order.metaFbp = row.meta_fbp
  if (row.meta_fbc) order.metaFbc = row.meta_fbc
  if (row.estimasi_kirim) order.deliveryEstimate = row.estimasi_kirim
  if (row.invoice_url) order.invoiceUrl = row.invoice_url
  if (row.invoice_expires_at) order.invoiceExpiresAt = row.invoice_expires_at
  if (row.invoice_expired_at) order.invoiceExpiredAt = row.invoice_expired_at
  if (row.invoice_expire_error) order.invoiceExpireError = row.invoice_expire_error
  const stokTertunda = parseStockRestorePending(row.stock_restore_pending)
  if (stokTertunda) order.stockRestorePendingUnits = pendingUnitCount(stokTertunda)
  // Nilai asing (atau kolom yang belum di-migrate) dibiarkan undefined — daftarnya WAJIB sejalan
  // dengan constraint orders_refund_status_check.
  if (
    row.refund_status === 'PERLU_REFUND' ||
    row.refund_status === 'SEDANG_DIPROSES' ||
    row.refund_status === 'SUDAH_REFUND' ||
    row.refund_status === 'TIDAK_PERLU'
  ) {
    order.refundStatus = row.refund_status
  }
  // `typeof number`, bukan truthy: refund Rp0 sah (mis. seluruhnya dipotong biaya) dan harus
  // tetap terbawa, bukan disamakan dengan "tak pernah dicatat".
  if (typeof row.refund_amount === 'number') order.refundAmount = row.refund_amount
  if (row.refund_note) order.refundNote = row.refund_note
  if (row.refund_at) order.refundAt = row.refund_at
  if (row.refund_by) order.refundBy = row.refund_by
  if (row.refund_reference) order.refundReference = row.refund_reference
  if (row.metode_pembayaran) order.paymentMethod = row.metode_pembayaran
  // `typeof number`, bukan truthy: ongkir 0 (promo gratis ongkir) sah dan harus tetap terbawa.
  // `if (row.ongkos_kirim)` akan membuangnya dan menyamakannya dengan "tak pernah dicatat".
  if (typeof row.ongkos_kirim === 'number') order.shippingCost = row.ongkos_kirim
  // Promo yang dipakai — ditampilkan di Detail Pesanan OMS.
  const promos = parseAppliedPromos(row.promo_terpakai)
  if (promos.length > 0) order.appliedPromos = promos
  if (typeof row.diskon === 'number' && row.diskon > 0) order.discount = row.diskon
  if (typeof row.ongkos_kirim_ditanggung === 'number' && row.ongkos_kirim_ditanggung > 0) {
    order.shippingSubsidy = row.ongkos_kirim_ditanggung
  }
  // Gudang pemenuh — dipakai saat pembatalan untuk mengembalikan stok ke gudang yang benar
  if (row.warehouse_id) {
    order.warehouseId = row.warehouse_id
    // Nama hanya terisi bila pemanggil memang menyediakan petanya (OMS). Gudang yang sudah dihapus
    // tak ada di peta → nama dibiarkan kosong, UI menampilkan "Belum ditentukan".
    const name = warehouseNames?.get(row.warehouse_id)
    if (name) order.warehouseName = name
  }
  order.address = {
    shippingAddress: row.shipping_address ?? '',
    provinsi: row.provinsi ?? '',
    kota: row.kota ?? '',
    kecamatan: row.kecamatan ?? '',
    kelurahan: row.kelurahan ?? '',
    kodepos: row.kodepos ?? '',
    destinationId: row.destination_id ?? '',
  }
  return order
}
