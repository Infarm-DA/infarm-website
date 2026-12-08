// tests/unit/record-manual-shipment.test.ts
// Tanggal jemput saat resi dicatat: resi manual menghapus tanggal lama, pesanan saldo kurang yang
// dibayar (keepPickup) mempertahankannya supaya tetap terhitung di kartu Penjemputan.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const tulis = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      update: (patch: Record<string, unknown>) => {
        tulis(patch)
        const q = {
          eq: () => q,
          is: () => q,
          or: () => q,
          select: () => q,
          maybeSingle: async () => ({ data: { id: '1' }, error: null }),
        }
        return q
      },
    }),
  }),
}))

const isi = { courier: 'J&T', service: 'REG', trackingNumber: 'JO7361648181' }

describe('recordManualShipment — tanggal jemput', () => {
  beforeEach(() => tulis.mockClear())

  it('resi manual biasa: tanggal & slot lama dihapus', async () => {
    const { recordManualShipment } = await import('@/lib/mock-db/orders')
    expect(await recordManualShipment('INV-1', isi)).toBe('SAVED')
    expect(tulis.mock.calls[0][0]).toMatchObject({ pickup_date: null, pickup_time_id: null })
  })

  it('saldo kurang yang dibayar: tanggal & slot booking awal tak disentuh', async () => {
    const { recordAwb } = await import('@/lib/unpaid-shipment')
    const order = { orderId: 'INV-1', logistics: { courier: 'J&T', service: 'Reguler' } }
    const hasil = await recordAwb(order as Parameters<typeof recordAwb>[0], isi.trackingNumber)
    expect(hasil.status).toBe('RECORDED')
    const patch = tulis.mock.calls[0][0]
    expect(patch.no_tracking).toBe(isi.trackingNumber)
    expect(patch).not.toHaveProperty('pickup_date')
    expect(patch).not.toHaveProperty('pickup_time_id')
  })
})
