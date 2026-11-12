// src/app/api/oms/orders/bulk-cancel/route.ts
// Aksi massal "Batalkan terpilih" di halaman Pesanan OMS — HANYA untuk pesanan yang belum dibayar
// (aturan di lib/order-bulk-cancel.ts). Wajib peran 'admin': pembatalan mengembalikan stok gudang,
// wewenang yang sama dengan Kelola Stok.
//
// ── Efek per pesanan = efek pembatalan satu-per-satu di /api/orders/update-status ──
// Status ditulis compare-and-swap dari "Menunggu Pembayaran" (SEC-020), lalu stok kembali lewat
// returnCancelledOrderStock (stok yang gagal ditandai untuk dicoba ulang, audit U4), kuota promo
// dilepas, dan tagihan gateway yang masih hidup ditutup. Dua efek di update-status SENGAJA tak ada
// di sini karena syarat kelayakan menutup keduanya: penghapusan penjemputan Mengantar (pesanan
// berpengiriman ditolak) dan penandaan refund (pesanan Lunas ditolak).
//
// Pesanan diproses BERURUTAN, bukan paralel: tiap penutupan tagihan memanggil API gateway, dan
// menembakkan 50 panggilan serentak ke Midtrans hanya mengundang pembatasan laju dari sana.

import { NextResponse } from 'next/server'
import { getAdminIdentity, requireAdminRole } from '@/lib/oms-guard'
import { logAdminActivity } from '@/lib/admin-activity'
import { maskOrderForRole } from '@/lib/oms-pii'
import { normalizeInvoiceId } from '@/lib/invoice-id'
import { getOrderByOrderId, updateOrderStatus } from '@/lib/mock-db/orders'
import { returnCancelledOrderStock } from '@/lib/order-stock-return'
import { releasePromoQuota } from '@/lib/mock-db/promotions'
import { expireInvoiceForCancelledOrder, type InvoiceExpiryReport } from '@/lib/order-invoice-expiry'
import { revalidateAfterExpiry } from '@/lib/order-expiry'
import {
  BULK_CANCEL_BLOCKER_LABEL,
  MAX_BULK_CANCEL,
  bulkCancelBlocker,
  parseBulkInvoices,
} from '@/lib/order-bulk-cancel'
import type { Order } from '@/types/order'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// 50 pesanan × (beberapa query + satu panggilan gateway) berurutan.
export const maxDuration = 60

export type BulkCancelResult =
  | { invoice: string; ok: true; order: Order; invoiceExpiry: InvoiceExpiryReport }
  | { invoice: string; ok: false; reason: string }

export async function POST(request: Request) {
  const denied = await requireAdminRole('Akun Anda tidak berwenang membatalkan pesanan secara massal.')
  if (denied) return denied

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  const daftar = parseBulkInvoices(body.invoices)
  if (!daftar) {
    return NextResponse.json({ error: 'Daftar pesanan tidak valid.' }, { status: 400 })
  }
  if (daftar.length === 0) {
    return NextResponse.json({ error: 'Tidak ada pesanan yang dipilih.' }, { status: 400 })
  }
  if (daftar.length > MAX_BULK_CANCEL) {
    return NextResponse.json(
      { error: `Maksimal ${MAX_BULK_CANCEL} pesanan sekali proses.` },
      { status: 400 },
    )
  }
  const invoices = daftar.map(normalizeInvoiceId)
  if (invoices.some((i) => i === null)) {
    return NextResponse.json({ error: 'Ada nomor invoice yang tidak valid.' }, { status: 400 })
  }

  const actor = await getAdminIdentity()
  const role = actor?.role ?? 'staff'
  const results: BulkCancelResult[] = []
  const productIds: string[] = []

  for (const invoice of invoices as string[]) {
    // Dibaca ULANG dari database — status di layar admin bisa sudah basi (pembeli baru saja
    // membayar, atau admin lain sudah membatalkannya).
    const order = await getOrderByOrderId(invoice)
    if (!order) {
      results.push({ invoice, ok: false, reason: 'pesanan tidak ditemukan' })
      continue
    }
    const blocker = bulkCancelBlocker(order)
    if (blocker) {
      results.push({ invoice, ok: false, reason: BULK_CANCEL_BLOCKER_LABEL[blocker] })
      continue
    }

    // Syarat status ikut di WHERE: pembayaran yang masuk di antara pembacaan dan penulisan tetap
    // tak bisa ditimpa (webhook mengubah status ke Diproses lebih dulu).
    const updated = await updateOrderStatus(invoice, 'Dibatalkan', undefined, ['Menunggu Pembayaran'])
    if (!updated) {
      results.push({ invoice, ok: false, reason: 'status berubah saat diproses — muat ulang halaman' })
      continue
    }

    await logAdminActivity({
      action: 'order.status_update',
      entityType: 'order',
      entityId: invoice,
      entityLabel: invoice,
      details: {
        status: { before: 'Menunggu Pembayaran', after: 'Dibatalkan' },
        paymentStatus: order.paymentStatus ?? null,
        massal: true,
      },
      actor,
    })

    await returnCancelledOrderStock(order)
    await releasePromoQuota(order.orderId)
    const invoiceExpiry = await expireInvoiceForCancelledOrder(order)
    for (const item of order.items) productIds.push(item.productId)

    results.push({ invoice, ok: true, order: maskOrderForRole(updated, role), invoiceExpiry })
  }

  // Cache storefront disegarkan SEKALI untuk seluruh produk yang stoknya kembali.
  if (productIds.length > 0) revalidateAfterExpiry(productIds)

  const cancelled = results.filter((r) => r.ok).length
  return NextResponse.json({ cancelled, skipped: results.length - cancelled, results })
}
