// tests/unit/order-status-refresh.test.ts
// Penyegaran status tabel Pesanan OMS dari DB (webhook Mengantar menulis status tanpa halaman
// tahu): baris berubah hanya bila datanya berubah, dan kembali ke tab tak memicu permintaan beruntun.

import { describe, expect, it, vi } from 'vitest'
import {
  FOCUS_REFRESH_MIN_GAP_MS,
  applyStatusSnapshots,
  shouldRefreshOnFocus,
} from '@/lib/order-status-refresh'

vi.mock('@/lib/oms-guard', () => ({ requireAdmin: vi.fn(async () => null) }))
const readOrderStatusSnapshots = vi.fn(async (invoices: string[]) =>
  invoices.map((orderId) => ({ orderId, status: 'Dikirim', paymentStatus: 'Lunas' })),
)
vi.mock('@/lib/mock-db/orders', () => ({ readOrderStatusSnapshots }))

const row = (orderId: string, extra: Record<string, unknown> = {}) => ({
  orderId,
  status: 'Diproses' as const,
  paymentStatus: 'Lunas' as const,
  trackingNumber: undefined as string | undefined,
  customerName: 'tetap',
  ...extra,
})

describe('applyStatusSnapshots', () => {
  it('menempelkan status baru tanpa menyentuh kolom lain', () => {
    const rows = [row('A'), row('B')]
    const next = applyStatusSnapshots(rows, [{ orderId: 'A', status: 'Dikirim', paymentStatus: 'Lunas' }])
    expect(next[0]).toMatchObject({ orderId: 'A', status: 'Dikirim', customerName: 'tetap' })
    expect(next[1]).toBe(rows[1])
  })

  it('mengembalikan array yang SAMA bila tak ada perubahan (tanpa render ulang)', () => {
    const rows = [row('A')]
    expect(applyStatusSnapshots(rows, [{ orderId: 'A', status: 'Diproses', paymentStatus: 'Lunas' }])).toBe(rows)
    expect(applyStatusSnapshots(rows, [])).toBe(rows)
    expect(applyStatusSnapshots(rows, [{ orderId: 'Z', status: 'Dikirim', paymentStatus: 'Lunas' }])).toBe(rows)
  })

  it('mengisi resi yang baru terbit, tapi tak pernah mengosongkan resi yang sudah ada', () => {
    const tanpaResi = [row('A')]
    expect(
      applyStatusSnapshots(tanpaResi, [{ orderId: 'A', status: 'Diproses', paymentStatus: 'Lunas', trackingNumber: 'JO1' }])[0]
        .trackingNumber,
    ).toBe('JO1')
    const berResi = [row('A', { trackingNumber: 'JO1' })]
    expect(applyStatusSnapshots(berResi, [{ orderId: 'A', status: 'Diproses', paymentStatus: 'Lunas' }])).toBe(berResi)
  })

  it('ikut memperbarui status pembayaran (mis. Menunggu → Lunas dari webhook bayar)', () => {
    const rows = [row('A', { paymentStatus: 'Menunggu', status: 'Menunggu Pembayaran' })]
    expect(applyStatusSnapshots(rows, [{ orderId: 'A', status: 'Diproses', paymentStatus: 'Lunas' }])[0]).toMatchObject({
      status: 'Diproses',
      paymentStatus: 'Lunas',
    })
  })
})

describe('shouldRefreshOnFocus', () => {
  it('segarkan bila belum pernah, atau sudah lewat jeda minimal', () => {
    expect(shouldRefreshOnFocus(null, 1_000)).toBe(true)
    expect(shouldRefreshOnFocus(0, FOCUS_REFRESH_MIN_GAP_MS)).toBe(true)
  })

  it('lewati bila baru saja disegarkan', () => {
    expect(shouldRefreshOnFocus(0, FOCUS_REFRESH_MIN_GAP_MS - 1)).toBe(false)
  })
})

describe('POST /api/oms/orders/statuses', () => {
  const req = (body: unknown) =>
    new Request('http://localhost/api/oms/orders/statuses', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })

  it('membaca status invoice yang diminta (dirapikan, tanpa duplikat, maks. 40)', async () => {
    const { POST } = await import('@/app/api/oms/orders/statuses/route')
    const many = Array.from({ length: 50 }, (_, i) => `INV-${i}`)
    const res = await POST(req({ invoices: [' #INV-A ', 'INV-A', 7, ...many] }))
    expect(res.status).toBe(200)
    const sent = readOrderStatusSnapshots.mock.calls.at(-1)![0]
    expect(sent[0]).toBe('INV-A')
    expect(sent).toHaveLength(40)
    expect(new Set(sent).size).toBe(sent.length)
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('body bukan JSON → 400', async () => {
    const { POST } = await import('@/app/api/oms/orders/statuses/route')
    expect((await POST(req('bukan json'))).status).toBe(400)
  })
})
