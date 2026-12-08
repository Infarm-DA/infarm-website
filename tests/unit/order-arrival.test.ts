// tests/unit/order-arrival.test.ts
// Label tampilan "Tiba" (lib/order-arrival.ts): paket diterima, pesanan belum final.

import { describe, expect, it } from 'vitest'
import { isArrived } from '@/lib/order-arrival'

const AT = '2026-12-02T05:15:30.000Z'

describe('isArrived', () => {
  it('Dikirim + delivered_at → Tiba', () => {
    expect(isArrived({ status: 'Dikirim', deliveredAt: AT })).toBe(true)
  })

  it('Diproses + delivered_at (admin belum memajukan status) → Tiba', () => {
    expect(isArrived({ status: 'Diproses', deliveredAt: AT })).toBe(true)
  })

  it('tanpa delivered_at → bukan Tiba', () => {
    expect(isArrived({ status: 'Dikirim' })).toBe(false)
    expect(isArrived({ status: 'Dikirim', deliveredAt: null })).toBe(false)
  })

  it('status final tetap memakai labelnya sendiri', () => {
    expect(isArrived({ status: 'Selesai', deliveredAt: AT })).toBe(false)
    expect(isArrived({ status: 'Dibatalkan', deliveredAt: AT })).toBe(false)
    expect(isArrived({ status: 'Menunggu Pembayaran', deliveredAt: AT })).toBe(false)
  })
})
