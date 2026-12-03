// src/lib/order-arrival.ts
// Label tampilan "Tiba": paket sudah diterima pembeli menurut kurir, tapi pesanan belum ditandai
// Selesai. MURNI (tanpa I/O) — dipakai Pesanan Saya, /track, dan tabel Pesanan OMS.
//
// ── Kenapa BUKAN status baru di database ──
// Sejak PR #149 pesanan yang sudah diterima tetap berstatus Dikirim sampai admin menandainya
// Selesai (AUTO_ADVANCE_MAX_STEP = 2), jadi pembeli melihat "Dikirim" padahal paketnya sudah di
// tangan. Tanda "sudah diterima" sudah ada: `orders.delivered_at`, diisi webhook Mengantar, cron
// sync-delivered, dan halaman /track. Hak ulas juga bersandar pada kolom itu. Status DB baru akan
// menyeret constraint, tab/filter/CSV OMS, revenue, aturan batal/refund, dan sinkron kurir — demi
// informasi yang sudah tersedia. Keputusan pemilik 3 Des 2026.

import type { OrderFulfillmentStatus } from '@/types/order'

export const ARRIVED_LABEL = 'Tiba'

// Status yang masih "di jalan". Menunggu Pembayaran / Selesai / Dibatalkan tak pernah tampil Tiba:
// yang pertama belum dikirim, dua lainnya sudah punya label final sendiri.
const IN_TRANSIT: ReadonlySet<string> = new Set<OrderFulfillmentStatus>(['Diproses', 'Dikirim'])

// Paket sudah diterima (delivered_at terisi) dan pesanan belum final.
export function isArrived(order: { status?: string | null; deliveredAt?: string | null }): boolean {
  return Boolean(order.deliveredAt) && IN_TRANSIT.has(order.status ?? '')
}
