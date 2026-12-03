// src/lib/mock-db/orders-sales.ts
// Agregasi penjualan: produk terlaris dan jumlah terjual per produk.
// Dipecah dari orders.ts (audit kerapian 16 Nov 2026) — isi fungsi tidak berubah.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import type { BestSellingProduct } from '@/types/order'
import {
  OrderItemRow,
  resolveProductInfo,
} from '@/lib/mock-db/orders-shared'

// === Agregasi produk terlaris ===

// Opsi filter agregasi penjualan. from/to = ISO date string (inklusif) atas created_at.
export type SalesRangeOptions = {
  from?: string
  to?: string
}

// Mengagregasi unit terjual & pendapatan per productId dari order_items.
// Hanya menghitung penjualan riil: status_pembayaran PAID dan order_status BUKAN CANCELLED.
export async function aggregateSales(
  opts: SalesRangeOptions = {},
): Promise<Map<string, BestSellingProduct>> {
  const supabase = createAdminClient()

  // 1. Ambil id order yang dihitung sebagai penjualan dalam rentang waktu.
  // Selama Xendit belum ada, checkout langsung memotong stok (order PENDING = sudah commit),
  // jadi hitung semua order yang BUKAN Dibatalkan (abaikan status bayar).
  // TODO: setelah Xendit terpasang, ganti jadi .eq('status_pembayaran','PAID').
  let query = supabase
    .from('orders')
    .select('id')
    .neq('order_status', 'CANCELLED')
  if (opts.from) query = query.gte('created_at', opts.from)
  if (opts.to) query = query.lte('created_at', opts.to)

  const { data: orderData, error: orderErr } = await query
  if (orderErr) {
    console.error('Gagal menghitung penjualan (orders) dari Supabase:', orderErr.message)
    return new Map()
  }
  const orderIds = ((orderData as { id: string }[]) ?? []).map((o) => o.id)
  if (orderIds.length === 0) return new Map()

  // 2. Ambil item dari order-order tersebut
  const { data: itemData, error: itemErr } = await supabase
    .from('order_items')
    .select('product_id, quantity, price_at_purchase')
    .in('order_id', orderIds)
  if (itemErr) {
    console.error('Gagal menghitung penjualan (items) dari Supabase:', itemErr.message)
    return new Map()
  }
  const itemRows = (itemData as Pick<OrderItemRow, 'product_id' | 'quantity' | 'price_at_purchase'>[]) ?? []

  // 3. Resolve nama produk lalu akumulasi per productId
  const info = await resolveProductInfo(supabase, itemRows.map((r) => r.product_id))
  const totals = new Map<string, BestSellingProduct>()
  for (const it of itemRows) {
    const prev = totals.get(it.product_id)
    if (prev) {
      prev.totalSold += it.quantity
      prev.totalRevenue += it.quantity * it.price_at_purchase
    } else {
      totals.set(it.product_id, {
        productId: it.product_id,
        name: info.get(it.product_id)?.name ?? 'Produk',
        totalSold: it.quantity,
        totalRevenue: it.quantity * it.price_at_purchase,
      })
    }
  }
  return totals
}

// Produk terlaris (paling banyak terjual), diurut terbanyak dulu.
// opts.limit membatasi jumlah (default 5); opts.from/to memfilter rentang tanggal.
export async function getBestSellingProducts(
  opts: SalesRangeOptions & { limit?: number } = {},
): Promise<BestSellingProduct[]> {
  const totals = await aggregateSales(opts)
  return Array.from(totals.values())
    .sort((a, b) => b.totalSold - a.totalSold)
    .slice(0, opts.limit ?? 5)
}

// Peta productId → total unit terjual dalam rentang waktu (kolom "Terjual" OMS & sort storefront).
export async function getSalesCountByProduct(
  opts: SalesRangeOptions = {},
): Promise<Record<string, number>> {
  const totals = await aggregateSales(opts)
  const counts: Record<string, number> = {}
  for (const [productId, agg] of totals) counts[productId] = agg.totalSold
  return counts
}
