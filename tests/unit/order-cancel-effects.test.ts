// tests/unit/order-cancel-effects.test.ts
// Satu pintu efek pembatalan (audit PR 2): urutan efek tetap (stok & kuota dulu, lalu tagihan,
// lalu refund) dan refund hanya ditandai untuk pesanan LUNAS.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '@/types/order'

const calls: string[] = []
vi.mock('next/cache', () => ({
  revalidatePath: (p: string) => calls.push(`path:${p}`),
  revalidateTag: (t: string) => calls.push(`tag:${t}`),
}))
vi.mock('@/lib/order-stock-return', () => ({
  returnCancelledOrderStock: async () => {
    calls.push('stok')
    return []
  },
}))
vi.mock('@/lib/mock-db/promotions', () => ({ releasePromoQuota: async () => void calls.push('kuota') }))
vi.mock('@/lib/order-invoice-expiry', () => ({
  expireInvoiceForCancelledOrder: async () => {
    calls.push('tagihan')
    return { attempted: true, ok: true }
  },
}))
vi.mock('@/lib/mock-db/orders', () => ({ markRefundNeeded: async () => void calls.push('refund') }))

const pesanan = (paymentStatus: Order['paymentStatus']) =>
  ({ orderId: 'INV-1', items: [{ productId: 'p1' }, { productId: 'p1' }], paymentStatus }) as unknown as Order

describe('applyCancellationEffects', () => {
  beforeEach(() => {
    calls.length = 0
  })

  it('belum dibayar: stok → kuota → tagihan, tanpa refund', async () => {
    const { applyCancellationEffects } = await import('@/lib/order-cancel-effects')
    const hasil = await applyCancellationEffects(pesanan('Menunggu'))
    expect(calls).toEqual(['stok', 'kuota', 'tagihan'])
    expect(hasil.perluRefund).toBe(false)
  })

  it('sudah lunas: ditandai perlu refund setelah tagihan', async () => {
    const { applyCancellationEffects } = await import('@/lib/order-cancel-effects')
    const hasil = await applyCancellationEffects(pesanan('Lunas'))
    expect(calls).toEqual(['stok', 'kuota', 'tagihan', 'refund'])
    expect(hasil.perluRefund).toBe(true)
  })

  it('penyapu kedaluwarsa hanya melepas stok & kuota', async () => {
    const { releaseCancelledOrderHolds } = await import('@/lib/order-cancel-effects')
    await releaseCancelledOrderHolds(pesanan('Menunggu'))
    expect(calls).toEqual(['stok', 'kuota'])
  })

  it('revalidate: produk ganda cukup sekali per halaman', async () => {
    const { revalidateAfterCancellation } = await import('@/lib/order-cancel-effects')
    revalidateAfterCancellation(['p1', 'p1', 'p2'])
    expect(calls.filter((c) => c.startsWith('path:/produk/'))).toEqual(['path:/produk/p1', 'path:/produk/p2'])
    expect(calls).toContain('tag:products')
  })
})
