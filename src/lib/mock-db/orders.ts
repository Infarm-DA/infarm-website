// src/lib/mock-db/orders.ts
// Akses data pesanan (ditulis oleh checkout ecommerce, dibaca oleh OMS).
//
// ISOLASI: seluruh akses data pesanan HANYA lewat fungsi di file ini. Pemanggil
// (API Route & Server Component) tidak perlu tahu skema DB.
//
// SKEMA DB (Supabase): tabel `orders` (kolom Bahasa Indonesia + enum English) &
// `order_items` (satu baris per produk). Pemetaan DB<->app dilakukan di sini:
//   status_pembayaran: PENDING|PAID|FAILED   <-> Menunggu|Lunas|Gagal
//   order_status:      PENDING|PROCESSING|SHIPPED|COMPLETED|CANCELLED
//                      <-> Menunggu Pembayaran|Diproses|Dikirim|Selesai|Dibatalkan
//
// SERVER-ONLY: memakai createAdminClient() (service_role) yang menembus RLS. Tabel
// orders berisi data pribadi → semua baca/tulis WAJIB lewat server. Jangan diimpor
// dari komponen 'use client'.

// SUSUNAN (16 Nov 2026): isinya dipecah per bidang ke orders-shared / -read / -write / -shipment /
// -refund / -sales. Berkas ini satu-satunya pintu — pemanggil SELALU mengimpor dari
// @/lib/mock-db/orders, jangan langsung dari modul pecahannya. Fungsi pembantu internal
// sengaja tidak diteruskan dari sini.

import 'server-only'

export {
  OrderStockError,
  PromoQuotaError,
} from '@/lib/mock-db/orders-shared'
export {
  OMS_SEARCH_RESULT_LIMIT,
  WAREHOUSE_FILTER_NONE,
  getOrderByOrderId,
  getOrderUuidByInvoice,
  getOrdersByEmail,
  getOrdersByPhone,
  getRecentOrders,
  markOrderDelivered,
  markPickupFailed,
  readCancelledWithPendingPayment,
  readDeliveredCheckCandidates,
  readExpiredPendingInvoices,
  readOrders,
  readOrdersFiltered,
  readOrdersForRevenue,
  readOrderStatusSnapshots,
  readTrackingSyncCandidateByTracking,
  readTrackingSyncCandidates,
  searchOrdersByCustomerName,
  searchOrdersByInvoiceOrTracking,
  searchOrdersByInvoiceOrTrackingFragment,
  searchOrdersByPhone,
} from '@/lib/mock-db/orders-read'
export type {
  OmsSearchRowResult,
  OrderFilterOptions,
  OrderStatusSnapshot,
  TrackingSyncCandidate,
} from '@/lib/mock-db/orders-read'
export {
  INVOICE_CLAIM_STALE_MS,
  NOMOR_FAT_SEJAK,
  assignFatInvoiceNumber,
  attachAnalyticsIdentifiers,
  attachDeliveryEstimate,
  claimExpiredTransition,
  claimInvoiceIssue,
  claimPaidTransition,
  fillPaymentMethodIfEmpty,
  fillPendingFatInvoiceNumbers,
  markCancelledPaymentFailed,
  recordPaymentAfterCancel,
  releaseInvoiceIssue,
  saveOrder,
  setOrderTransactionId,
  updateOrderStatus,
  updatePaymentStatus,
} from '@/lib/mock-db/orders-write'
export type {
  ExpiredTransition,
  InvoiceIssueClaim,
  OrderLogisticsPatch,
  PaidTransition,
} from '@/lib/mock-db/orders-write'
export {
  claimShipmentBooking,
  deferShipment,
  readDeferredShipments,
  readOrdersMissingMengantarIds,
  readShipmentAttempt,
  recordManualShipment,
  setMengantarIds,
  setShipmentAttempt,
  setShipmentCancellation,
  updateShipment,
} from '@/lib/mock-db/orders-shipment'
export type {
  ManualShipmentSave,
  MengantarIds,
  OrderMissingMengantarIds,
  ShipmentBookingClaim,
  ShipmentCancellationUpdate,
  ShipmentDeferral,
  ShipmentUpdate,
} from '@/lib/mock-db/orders-shipment'
export {
  claimGaRefundSend,
  claimRefundForProcessing,
  finalizeClaimedRefund,
  markRefundNeeded,
  readOrdersNeedingRefund,
  releaseGaRefundClaim,
  releaseRefundClaim,
  resolveRefund,
  setInvoiceExpiry,
  settleRefundByReference,
} from '@/lib/mock-db/orders-refund'
export type {
  GaRefundClaim,
  InvoiceExpiryUpdate,
  RefundResolution,
} from '@/lib/mock-db/orders-refund'
export {
  getBestSellingProducts,
  getSalesCountByProduct,
} from '@/lib/mock-db/orders-sales'
export type {
  SalesRangeOptions,
} from '@/lib/mock-db/orders-sales'
