// tests/unit/order-paid-at.test.ts
// orders.paid_at (tanggal lunas, migration 20261123130000) — dibutuhkan laporan bulanan tim FAT.
// Yang dijaga:
//   1. Setiap penulisan Lunas membawa paid_at — waktu settlement gateway bila diberikan, selain itu
//      waktu server. Penulisan yang lupa = pesanan lunas tanpa tanggal, laporan bolong diam-diam.
//   2. Database yang BELUM menjalankan migration-nya tak boleh membuat status Lunas gagal tersimpan
//      (pembeli sudah bayar). paid_at dilepas, statusnya tetap tertulis.

import { beforeEach, describe, expect, it, vi } from 'vitest'

// Pemalsu supabase-js minimal: mencatat badan update() dan menjawab sesuai antrean `replies`.
const { updates, replies } = vi.hoisted(() => ({
  updates: [] as Record<string, unknown>[],
  replies: [] as { data: unknown; error: unknown }[],
}))

function chain() {
  const q: Record<string, unknown> = {}
  for (const m of ['eq', 'neq', 'is', 'in', 'select']) q[m] = () => q
  q.maybeSingle = async () => replies.shift() ?? { data: { id: 'row-1' }, error: null }
  return q
}

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      update: (body: Record<string, unknown>) => {
        updates.push({ ...body })
        return chain()
      },
    }),
  }),
}))
vi.mock('@/lib/stock-audit', () => ({ recordOrderStockChanges: vi.fn() }))
vi.mock('@/lib/mock-db/orders-read', () => ({
  getOrderByOrderId: vi.fn(async (id: string) => ({ orderId: id })),
  getOrderUuidByInvoice: vi.fn(),
}))
vi.mock('@/lib/mock-db/orders-refund', () => ({ markRefundNeeded: vi.fn(async () => undefined) }))

const KOLOM_BELUM_ADA = { data: null, error: { code: 'PGRST204', message: "Could not find the 'paid_at' column" } }

beforeEach(() => {
  updates.length = 0
  replies.length = 0
})

describe('claimPaidTransition — paid_at', () => {
  it('memakai waktu settlement dari gateway bila diberikan', async () => {
    const { claimPaidTransition } = await import('@/lib/mock-db/orders-write')
    const res = await claimPaidTransition('INV-1', { paidAt: '2026-11-01T00:10:00+07:00' })
    expect(res.status).toBe('CLAIMED')
    expect(updates[0]).toMatchObject({ status_pembayaran: 'PAID', paid_at: '2026-11-01T00:10:00+07:00' })
  })

  it('tanpa waktu dari gateway → waktu server, tetap terisi', async () => {
    const { claimPaidTransition } = await import('@/lib/mock-db/orders-write')
    const before = Date.now()
    await claimPaidTransition('INV-1')
    const paidAt = Date.parse(String(updates[0].paid_at))
    expect(paidAt).toBeGreaterThanOrEqual(before - 1000)
    expect(paidAt).toBeLessThanOrEqual(Date.now() + 1000)
  })

  it('kolom paid_at belum di-migrate → diulang tanpa paid_at, status Lunas TETAP tersimpan', async () => {
    replies.push(KOLOM_BELUM_ADA)
    const { claimPaidTransition } = await import('@/lib/mock-db/orders-write')
    const res = await claimPaidTransition('INV-1', { paymentMethod: 'QRIS', paidAt: '2026-11-01T00:10:00+07:00' })
    expect(res.status).toBe('CLAIMED')
    expect(updates).toHaveLength(2)
    expect(updates[1]).toMatchObject({ status_pembayaran: 'PAID', order_status: 'PROCESSING' })
    expect(updates[1]).not.toHaveProperty('paid_at')
  })
})

describe('recordPaymentAfterCancel — paid_at', () => {
  it('pembayaran setelah batal juga mencatat tanggal uang masuk (untuk laporan refund)', async () => {
    const { recordPaymentAfterCancel } = await import('@/lib/mock-db/orders-write')
    const res = await recordPaymentAfterCancel('INV-1', { paidAt: '2026-11-22T23:30:00+07:00' })
    expect(res).toBe('written')
    expect(updates[0]).toMatchObject({ status_pembayaran: 'PAID', paid_at: '2026-11-22T23:30:00+07:00' })
  })

  it('kolom belum ada → tetap tercatat Lunas tanpa paid_at', async () => {
    replies.push(KOLOM_BELUM_ADA)
    const { recordPaymentAfterCancel } = await import('@/lib/mock-db/orders-write')
    expect(await recordPaymentAfterCancel('INV-1', { paidAt: '2026-11-22T23:30:00+07:00' })).toBe('written')
    expect(updates[1]).toMatchObject({ status_pembayaran: 'PAID' })
    expect(updates[1]).not.toHaveProperty('paid_at')
  })
})

describe('claimExpiredTransition — tak pernah menulis paid_at', () => {
  it('pesanan kedaluwarsa tak mendapat tanggal lunas', async () => {
    const { claimExpiredTransition } = await import('@/lib/mock-db/orders-write')
    await claimExpiredTransition('INV-1')
    expect(updates[0]).not.toHaveProperty('paid_at')
  })
})
