// tests/unit/stock-restore-retry.test.ts
// lib/order-stock-return.ts ASLI: pembatalan yang sebagian stoknya gagal kembali harus ditandai,
// tak tercatat sebagai "stok kembali" di riwayat, dan percobaan ulangnya hanya boleh mengembalikan
// stok SEKALI walau cron dan admin menekan tombol bersamaan (audit U4).
//
// Kolom orders.stock_restore_pending ditiru dalam memori, dengan penulisan bersyarat pada `at`
// seperti filter `stock_restore_pending->>at = …` di Postgres.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '@/types/order'
import type { StockRestorePending } from '@/lib/stock-restore'

const { kolom, restoreStock, recordOrderStockChanges } = vi.hoisted(() => ({
  kolom: { nilai: null as StockRestorePending | null },
  restoreStock: vi.fn(),
  recordOrderStockChanges: vi.fn(async () => undefined),
}))

const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

vi.mock('@/lib/mock-db/products', () => ({ restoreStock }))
vi.mock('@/lib/stock-audit', () => ({ recordOrderStockChanges }))
vi.mock('@/lib/mock-db/orders', () => ({ getOrderUuidByInvoice: async () => 'uuid-1' }))
vi.mock('@/lib/mock-db/stock-restore', () => ({
  saveStockRestorePending: async (_invoice: string, p: StockRestorePending) => {
    kolom.nilai = p
    return true
  },
  readStockRestorePending: async () => {
    await yieldTurn()
    return kolom.nilai ? { ...kolom.nilai } : null
  },
  readInvoicesWithPendingStock: async () => (kolom.nilai ? ['INV-UJI'] : []),
  replaceStockRestorePending: async (_invoice: string, expectedAt: string, next: StockRestorePending | null) => {
    await yieldTurn()
    if (kolom.nilai?.at !== expectedAt) return false
    kolom.nilai = next
    return true
  },
}))

const order = {
  orderId: 'INV-UJI',
  warehouseId: 'wh-1',
  items: [
    { productId: 'P1', quantity: 2 },
    { productId: 'P2', quantity: 1 },
  ],
} as unknown as Order

beforeEach(() => {
  kolom.nilai = null
  restoreStock.mockReset()
  recordOrderStockChanges.mockClear()
})

describe('returnCancelledOrderStock', () => {
  it('semua stok kembali → tak ada tanda, riwayat tanpa pengecualian', async () => {
    const { returnCancelledOrderStock } = await import('@/lib/order-stock-return')
    restoreStock.mockResolvedValue([])

    const gagal = await returnCancelledOrderStock(order)

    expect(gagal).toEqual([])
    expect(kolom.nilai).toBeNull()
    expect(recordOrderStockChanges).toHaveBeenCalledWith(expect.objectContaining({ exclude: [], direction: 'in' }))
  })

  it('sebagian gagal → ditandai, dan yang gagal TIDAK dicatat sebagai stok kembali', async () => {
    const { returnCancelledOrderStock } = await import('@/lib/order-stock-return')
    restoreStock.mockResolvedValue([{ productId: 'P1', quantity: 2 }])

    await returnCancelledOrderStock(order, new Date('2026-11-11T03:00:00Z').getTime())

    expect(kolom.nilai).toEqual({
      warehouseId: 'wh-1',
      items: [{ productId: 'P1', quantity: 2 }],
      attempts: 1,
      at: '2026-11-11T03:00:00.000Z',
    })
    expect(recordOrderStockChanges).toHaveBeenCalledWith(
      expect.objectContaining({ exclude: [{ productId: 'P1', quantity: 2 }] }),
    )
  })
})

describe('retryStockRestore', () => {
  const tertunda: StockRestorePending = {
    warehouseId: 'wh-1',
    items: [{ productId: 'P1', quantity: 2 }],
    attempts: 1,
    at: '2026-11-11T03:00:00.000Z',
  }

  it('tak ada yang tertunda → NONE, stok tak disentuh', async () => {
    const { retryStockRestore } = await import('@/lib/order-stock-return')
    expect(await retryStockRestore('INV-UJI')).toEqual({ outcome: 'NONE' })
    expect(restoreStock).not.toHaveBeenCalled()
  })

  it('berhasil → tanda dikosongkan dan stok kembali dicatat', async () => {
    const { retryStockRestore } = await import('@/lib/order-stock-return')
    kolom.nilai = { ...tertunda }
    restoreStock.mockResolvedValue([])

    const hasil = await retryStockRestore('INV-UJI')

    expect(hasil).toEqual({ outcome: 'RESTORED', productIds: ['P1'] })
    expect(kolom.nilai).toBeNull()
    expect(restoreStock).toHaveBeenCalledWith(tertunda.items, 'wh-1')
    expect(recordOrderStockChanges).toHaveBeenCalledWith(
      expect.objectContaining({ items: [{ productId: 'P1', quantity: 2 }], direction: 'in' }),
    )
  })

  it('masih gagal → tanda tetap ada, percobaan bertambah, klaim dilepas', async () => {
    const { retryStockRestore } = await import('@/lib/order-stock-return')
    kolom.nilai = { ...tertunda }
    restoreStock.mockResolvedValue([{ productId: 'P1', quantity: 2 }])

    const hasil = await retryStockRestore('INV-UJI')

    expect(hasil).toMatchObject({ outcome: 'STILL_FAILING', remainingUnits: 2 })
    expect(kolom.nilai?.attempts).toBe(2)
    expect(kolom.nilai?.claimedAt).toBeUndefined()
    expect(recordOrderStockChanges).not.toHaveBeenCalled()
  })

  it('cron & tombol admin serentak → stok dikembalikan SEKALI', async () => {
    const { retryStockRestore } = await import('@/lib/order-stock-return')
    kolom.nilai = { ...tertunda }
    restoreStock.mockResolvedValue([])

    const hasil = await Promise.all([retryStockRestore('INV-UJI'), retryStockRestore('INV-UJI')])

    expect(restoreStock).toHaveBeenCalledTimes(1)
    expect(hasil.map((h) => h.outcome).sort()).toEqual(['IN_PROGRESS', 'RESTORED'])
    expect(kolom.nilai).toBeNull()
  })

  it('klaim pemicu lain yang masih baru dihormati', async () => {
    const { retryStockRestore } = await import('@/lib/order-stock-return')
    const now = new Date('2026-11-11T03:05:00Z').getTime()
    kolom.nilai = { ...tertunda, claimedAt: '2026-11-11T03:04:00.000Z' }

    expect(await retryStockRestore('INV-UJI', now)).toEqual({ outcome: 'IN_PROGRESS' })
    expect(restoreStock).not.toHaveBeenCalled()
  })
})
