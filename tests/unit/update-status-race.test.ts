// tests/unit/update-status-race.test.ts
// PATCH /api/orders/update-status: klik ganda atau dua admin serentak hanya boleh menghasilkan SATU
// pembatalan. Sebelum perbaikan keduanya lolos canTransition dari data yang sama, lalu stok dan kuota
// promo dikembalikan dua kali (aturan SEC-020).
//
// `updateOrderStatus` diganti tiruan yang menilai `expectedFrom` SAAT menulis, seperti WHERE di
// Postgres. `getOrderByOrderId` mengembalikan salinan, jadi bacaan pertama bisa basi.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order, OrderFulfillmentStatus } from '@/types/order'

const { db, restoreStock, releasePromoQuota, markRefundNeeded, updateOrderStatus, getOrderByOrderId } =
  vi.hoisted(() => {
    const db: { status: string; writeFails: boolean } = { status: 'Diproses', writeFails: false }
    const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
    return {
      db,
      restoreStock: vi.fn(async () => [] as { productId: string; quantity: number }[]),
      releasePromoQuota: vi.fn(async () => undefined),
      markRefundNeeded: vi.fn(async () => undefined),
      getOrderByOrderId: vi.fn(async () => {
        const salinan = {
          orderId: 'INV-UJI',
          status: db.status,
          paymentStatus: 'Lunas',
          items: [{ productId: 'p1', quantity: 3 }],
        }
        await yieldTurn()
        return salinan
      }),
      updateOrderStatus: vi.fn(
        async (_id: string, status: string, _logistics?: unknown, expectedFrom?: string[]) => {
          await yieldTurn()
          if (db.writeFails) return null
          if (expectedFrom && !expectedFrom.includes(db.status)) return null
          db.status = status
          return { orderId: 'INV-UJI', status, paymentStatus: 'Lunas', items: [] }
        },
      ),
    }
  })

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('@/lib/oms-guard', () => ({
  requireAdmin: vi.fn(async () => null),
  getAdminIdentity: vi.fn(async () => ({ id: 'a1', name: 'Admin', role: 'admin' })),
}))
vi.mock('@/lib/oms-pii', () => ({ maskOrderForRole: (o: Order) => o }))
vi.mock('@/lib/admin-activity', () => ({ logAdminActivity: vi.fn(async () => undefined) }))
vi.mock('@/lib/mock-db/orders', () => ({
  getOrderByOrderId,
  updateOrderStatus,
  markRefundNeeded,
  getOrderUuidByInvoice: vi.fn(async () => 'uuid'),
  setShipmentCancellation: vi.fn(async () => undefined),
}))
vi.mock('@/lib/mock-db/products', () => ({ restoreStock }))
vi.mock('@/lib/mock-db/promotions', () => ({ releasePromoQuota }))
vi.mock('@/lib/stock-audit', () => ({ recordOrderStockChanges: vi.fn(async () => undefined) }))
vi.mock('@/lib/order-invoice-expiry', () => ({
  expireInvoiceForCancelledOrder: vi.fn(async () => ({ status: 'skipped' })),
}))
// Pesanan uji tak punya resi, tapi tiruan ini memastikan tak ada panggilan DELETE ke Mengantar.
vi.mock('@/lib/mengantar-cancel', () => ({
  cancelShipmentOrder: vi.fn(async () => ({ ok: true })),
}))

function panggil(status: OrderFulfillmentStatus): Promise<Response> {
  return import('@/app/api/orders/update-status/route').then(({ PATCH }) =>
    PATCH(
      new Request('http://localhost/api/orders/update-status', {
        method: 'PATCH',
        body: JSON.stringify({ orderId: 'INV-UJI', status }),
      }),
    ),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  db.status = 'Diproses'
  db.writeFails = false
})

describe('PATCH /api/orders/update-status — compare-and-swap', () => {
  it('dua pembatalan serentak: satu berhasil, satu 409, stok & kuota kembali sekali', async () => {
    const hasil = await Promise.all([panggil('Dibatalkan'), panggil('Dibatalkan')])

    expect(hasil.map((r) => r.status).sort()).toEqual([200, 409])
    expect(restoreStock).toHaveBeenCalledTimes(1)
    expect(releasePromoQuota).toHaveBeenCalledTimes(1)
    expect(markRefundNeeded).toHaveBeenCalledTimes(1)
  })

  it('status lama dikirim sebagai syarat penulisan', async () => {
    await panggil('Dibatalkan')

    expect(updateOrderStatus).toHaveBeenCalledWith('INV-UJI', 'Dibatalkan', undefined, ['Diproses'])
  })

  it('galat database (status tak berubah) tetap 500, bukan 409', async () => {
    db.writeFails = true

    const res = await panggil('Dibatalkan')

    expect(res.status).toBe(500)
    expect(restoreStock).not.toHaveBeenCalled()
  })
})
