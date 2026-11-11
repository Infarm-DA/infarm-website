// src/lib/order-stock-return.ts
// SATU pintu mengembalikan stok pesanan yang dibatalkan/kedaluwarsa — SERVER ONLY.
//
// ── Kenapa ada ──
// Sampai 11 Nov 2026 empat jalur pembatalan (pembeli via tautan, pembeli via telepon, admin di OMS,
// kedaluwarsa) masing-masing memanggil restoreStock lalu recordOrderStockChanges sendiri, dan
// keempatnya MENGABAIKAN kegagalan penulisan stok (audit U4). Status pesanan sudah Dibatalkan saat
// itu, jadi pembatalannya tak bisa diulang: stok yang gagal kembali hilang permanen, hanya
// meninggalkan satu baris log Vercel yang tak dibaca siapa pun.
//
// Kini kegagalan itu (1) tak ikut dicatat sebagai "stok kembali" di Riwayat Mutasi, (2) disimpan
// ke orders.stock_restore_pending sehingga tampil di daftar masalah OMS, dan (3) dicoba ulang oleh
// cron expire-orders setiap pagi serta tombol "Coba kembalikan stok" di OMS Pesanan.

import 'server-only'
import { restoreStock } from '@/lib/mock-db/products'
import { getOrderUuidByInvoice } from '@/lib/mock-db/orders'
import {
  readInvoicesWithPendingStock,
  readStockRestorePending,
  replaceStockRestorePending,
  saveStockRestorePending,
} from '@/lib/mock-db/stock-restore'
import { recordOrderStockChanges } from '@/lib/stock-audit'
import {
  isStockRestoreClaimed,
  pendingUnitCount,
  subtractStockItems,
  type StockRestoreItem,
  type StockRestorePending,
} from '@/lib/stock-restore'
import type { Order } from '@/types/order'

const LOG = '[stock-restore]'

// === Pembatalan ===

// Mengembalikan stok seluruh isi pesanan ke gudang pemenuhnya dan mencatat riwayatnya.
// Dipanggil SETELAH status Dibatalkan berhasil diklaim (CAS) — tepat sekali per pesanan.
// Mengembalikan sel stok yang gagal kembali (kosong = semua beres).
export async function returnCancelledOrderStock(
  order: Pick<Order, 'orderId' | 'items' | 'warehouseId'>,
  nowMs: number = Date.now(),
): Promise<StockRestoreItem[]> {
  const failed = await restoreStock(
    order.items.map((i) => ({
      productId: i.productId,
      quantity: i.quantity,
      variantId: i.variantId ?? undefined,
      komponenPaket: i.komponenPaket,
    })),
    order.warehouseId,
  )

  // Riwayat mutasi: stok kembali karena pembatalan. Pembatalan oleh pembeli/sistem tak punya admin,
  // jadi kolom "diubah oleh" kosong (tampil "Sistem (pembeli)"); dari OMS diisi sesi admin.
  const orderUuid = await getOrderUuidByInvoice(order.orderId)
  await recordOrderStockChanges({
    items: order.items.map((i) => ({
      productId: i.productId,
      ...(i.variantId ? { variantId: i.variantId } : {}),
      quantity: i.quantity,
      ...(i.komponenPaket ? { komponenPaket: i.komponenPaket } : {}),
    })),
    ...(order.warehouseId ? { warehouseId: order.warehouseId } : {}),
    orderInvoice: order.orderId,
    ...(orderUuid ? { orderId: orderUuid } : {}),
    direction: 'in',
    exclude: failed,
  })

  if (failed.length > 0) {
    const pending: StockRestorePending = {
      ...(order.warehouseId ? { warehouseId: order.warehouseId } : {}),
      items: failed,
      attempts: 1,
      at: new Date(nowMs).toISOString(),
    }
    console.error(
      `${LOG} invoice=${order.orderId} ${pendingUnitCount(pending)} unit stok GAGAL kembali ` +
        `(${failed.length} sel) — ditandai untuk dicoba ulang`,
    )
    await saveStockRestorePending(order.orderId, pending)
  }
  return failed
}

// === Percobaan ulang ===

export type StockRestoreRetry =
  | { outcome: 'NONE' } // tak ada yang tertunda
  | { outcome: 'IN_PROGRESS' } // pemicu lain sedang mencobanya
  | { outcome: 'RESTORED'; productIds: string[] }
  | { outcome: 'STILL_FAILING'; remainingUnits: number; productIds: string[] }

// Mencoba lagi mengembalikan stok yang tertunda untuk SATU pesanan.
//
// Diklaim lebih dulu dengan menulis `claimedAt` secara bersyarat pada `at` yang terbaca. Tanpa
// klaim, cron pagi dan admin yang menekan tombol pada saat bersamaan sama-sama mengembalikan stok
// — kelebihan stok yang berujung oversell. `productIds` = produk yang stoknya berubah, untuk
// menyegarkan cache toko.
export async function retryStockRestore(
  invoice: string,
  nowMs: number = Date.now(),
): Promise<StockRestoreRetry> {
  const pending = await readStockRestorePending(invoice)
  if (!pending) return { outcome: 'NONE' }
  if (isStockRestoreClaimed(pending, nowMs)) return { outcome: 'IN_PROGRESS' }

  const claimAt = new Date(nowMs).toISOString()
  const claimed: StockRestorePending = { ...pending, at: claimAt, claimedAt: claimAt }
  if (!(await replaceStockRestorePending(invoice, pending.at, claimed))) {
    return { outcome: 'IN_PROGRESS' }
  }

  let failed: StockRestoreItem[]
  try {
    failed = await restoreStock(pending.items, pending.warehouseId)
  } catch (err) {
    console.error(`${LOG} invoice=${invoice} percobaan ulang melempar:`, err)
    failed = pending.items
  }

  const restored = subtractStockItems(pending.items, failed)
  if (restored.length > 0) {
    const orderUuid = await getOrderUuidByInvoice(invoice)
    await recordOrderStockChanges({
      items: restored,
      ...(pending.warehouseId ? { warehouseId: pending.warehouseId } : {}),
      orderInvoice: invoice,
      ...(orderUuid ? { orderId: orderUuid } : {}),
      direction: 'in',
    })
  }

  const next: StockRestorePending | null =
    failed.length > 0
      ? {
          ...(pending.warehouseId ? { warehouseId: pending.warehouseId } : {}),
          items: failed,
          attempts: pending.attempts + 1,
          at: new Date().toISOString(),
        }
      : null

  // Penulisan hasil WAJIB berhasil: bila klaim tertinggal padahal stok sudah kembali, pemicu
  // berikutnya (setelah klaim kedaluwarsa) akan mengembalikannya LAGI. Dicoba dua kali.
  const saved =
    (await replaceStockRestorePending(invoice, claimAt, next)) ||
    (await replaceStockRestorePending(invoice, claimAt, next))
  if (!saved) {
    console.error(
      `${LOG} invoice=${invoice} HASIL PERCOBAAN ULANG TAK TERSIMPAN — ${restored.length} sel sudah ` +
        'kembali tapi tandanya masih ada. Periksa stok sebelum menekan "Coba kembalikan stok" lagi.',
    )
  }

  const productIds = [...new Set(restored.map((i) => i.productId))]
  if (next) {
    console.warn(`${LOG} invoice=${invoice} masih gagal (percobaan ke-${next.attempts})`)
    return { outcome: 'STILL_FAILING', remainingUnits: pendingUnitCount(next), productIds }
  }
  console.log(`${LOG} invoice=${invoice} stok tertunda berhasil dikembalikan`)
  return { outcome: 'RESTORED', productIds }
}

// Mencoba ulang semua pesanan yang punya stok tertunda — dipanggil cron expire-orders.
export async function retryPendingStockRestores(limit: number): Promise<{
  restored: string[]
  stillFailing: string[]
  productIds: string[]
}> {
  const invoices = await readInvoicesWithPendingStock(limit)
  const restored: string[] = []
  const stillFailing: string[] = []
  const productIds = new Set<string>()
  for (const invoice of invoices) {
    const hasil = await retryStockRestore(invoice)
    if (hasil.outcome === 'RESTORED' || hasil.outcome === 'STILL_FAILING') {
      for (const id of hasil.productIds) productIds.add(id)
    }
    if (hasil.outcome === 'RESTORED') restored.push(invoice)
    if (hasil.outcome === 'STILL_FAILING') stillFailing.push(invoice)
  }
  return { restored, stillFailing, productIds: [...productIds] }
}
