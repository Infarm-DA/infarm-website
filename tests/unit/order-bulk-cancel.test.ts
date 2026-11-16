// tests/unit/order-bulk-cancel.test.ts
// "Batalkan terpilih" di OMS Pesanan: aturan kelayakan murni + endpoint dengan database tiruan.
// Yang dijaga: pesanan Lunas / berpengiriman / sudah lewat status tak pernah tersentuh, pembayaran
// yang masuk di tengah proses menang (compare-and-swap), dan stok hanya kembali untuk yang batal.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bulkCancelBlocker, parseBulkInvoices } from '@/lib/order-bulk-cancel'

describe('bulkCancelBlocker', () => {
  const belumBayar = { status: 'Menunggu Pembayaran' as const, paymentStatus: 'Menunggu' as const }

  it('belum dibayar tanpa pengiriman → boleh', () => {
    expect(bulkCancelBlocker(belumBayar)).toBeNull()
  })

  it('Lunas → ditolak walau status masih Menunggu Pembayaran', () => {
    expect(bulkCancelBlocker({ ...belumBayar, paymentStatus: 'Lunas' })).toBe('SUDAH_LUNAS')
  })

  it('status lain → ditolak', () => {
    expect(bulkCancelBlocker({ ...belumBayar, status: 'Diproses' })).toBe('BUKAN_MENUNGGU_PEMBAYARAN')
    expect(bulkCancelBlocker({ ...belumBayar, status: 'Dibatalkan' })).toBe('BUKAN_MENUNGGU_PEMBAYARAN')
  })

  it('punya resi atau booking kurir → ditolak', () => {
    expect(bulkCancelBlocker({ ...belumBayar, trackingNumber: 'J0001' })).toBe('ADA_PENGIRIMAN')
    expect(bulkCancelBlocker({ ...belumBayar, shipmentStatus: 'BOOKED' })).toBe('ADA_PENGIRIMAN')
    expect(bulkCancelBlocker({ ...belumBayar, shipmentStatus: 'DEFERRED' })).toBeNull()
  })
})

describe('parseBulkInvoices', () => {
  it('membersihkan & membuang duplikat; bentuk salah → null', () => {
    expect(parseBulkInvoices([' INV-1 ', 'INV-1', '', 'INV-2'])).toEqual(['INV-1', 'INV-2'])
    expect(parseBulkInvoices('INV-1')).toBeNull()
    expect(parseBulkInvoices([1, 2])).toBeNull()
  })
})

// === Endpoint dengan database tiruan ===

type Baris = { status: string; paymentStatus: string; trackingNumber?: string }

const { db, returnCancelledOrderStock, releasePromoQuota, expireInvoice, requireAdminRole } = vi.hoisted(() => ({
  db: new Map<string, Baris>(),
  returnCancelledOrderStock: vi.fn(async () => undefined),
  releasePromoQuota: vi.fn(async () => undefined),
  expireInvoice: vi.fn(async () => ({ attempted: true, ok: true })),
  requireAdminRole: vi.fn(async (): Promise<Response | null> => null),
}))

vi.mock('@/lib/oms-guard', () => ({
  requireAdminRole,
  getAdminIdentity: vi.fn(async () => ({ id: 'a1', name: 'Admin', role: 'admin' })),
}))
vi.mock('@/lib/oms-pii', () => ({ maskOrderForRole: (o: unknown) => o }))
vi.mock('@/lib/admin-activity', () => ({ logAdminActivity: vi.fn(async () => undefined) }))
vi.mock('@/lib/order-stock-return', () => ({ returnCancelledOrderStock }))
vi.mock('@/lib/mock-db/promotions', () => ({ releasePromoQuota }))
vi.mock('@/lib/order-invoice-expiry', () => ({ expireInvoiceForCancelledOrder: expireInvoice }))
vi.mock('@/lib/order-expiry', () => ({ revalidateAfterExpiry: vi.fn() }))
vi.mock('@/lib/mock-db/orders', () => ({
  getOrderByOrderId: vi.fn(async (id: string) => {
    const b = db.get(id)
    return b ? { orderId: id, ...b, items: [{ productId: 'p1', quantity: 1 }] } : null
  }),
  // Menilai syarat status SAAT menulis, seperti WHERE di Postgres.
  updateOrderStatus: vi.fn(async (id: string, status: string, _l: unknown, expectedFrom?: string[]) => {
    const b = db.get(id)
    if (!b || (expectedFrom && !expectedFrom.includes(b.status))) return null
    b.status = status
    return { orderId: id, ...b, items: [] }
  }),
}))

async function panggil(invoices: unknown) {
  const { POST } = await import('@/app/api/oms/orders/bulk-cancel/route')
  return POST(
    new Request('http://localhost/api/oms/orders/bulk-cancel', {
      method: 'POST',
      body: JSON.stringify({ invoices }),
    }),
  )
}

describe('POST /api/oms/orders/bulk-cancel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.clear()
    db.set('INV-20261112-AAAA1111', { status: 'Menunggu Pembayaran', paymentStatus: 'Menunggu' })
    db.set('INV-20261112-BBBB2222', { status: 'Menunggu Pembayaran', paymentStatus: 'Menunggu' })
    db.set('INV-20261112-CCCC3333', { status: 'Diproses', paymentStatus: 'Lunas' })
  })

  it('membatalkan yang belum bayar, melewati yang Lunas dengan alasannya', async () => {
    const res = await panggil(['INV-20261112-AAAA1111', 'INV-20261112-BBBB2222', 'INV-20261112-CCCC3333'])
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.cancelled).toBe(2)
    expect(json.skipped).toBe(1)
    expect(json.results[2]).toMatchObject({ invoice: 'INV-20261112-CCCC3333', ok: false })
    expect(db.get('INV-20261112-CCCC3333')!.status).toBe('Diproses')
    expect(returnCancelledOrderStock).toHaveBeenCalledTimes(2)
    expect(releasePromoQuota).toHaveBeenCalledTimes(2)
    expect(expireInvoice).toHaveBeenCalledTimes(2)
  })

  it('dikirim dua kali (klik ganda) → stok hanya kembali sekali per pesanan', async () => {
    await panggil(['INV-20261112-AAAA1111'])
    const kedua = await (await panggil(['INV-20261112-AAAA1111'])).json()

    expect(kedua.cancelled).toBe(0)
    expect(returnCancelledOrderStock).toHaveBeenCalledTimes(1)
  })

  it('peran bukan admin → ditolak sebelum menyentuh pesanan apa pun', async () => {
    requireAdminRole.mockResolvedValueOnce(new Response(null, { status: 403 }))
    const res = await panggil(['INV-20261112-AAAA1111'])

    expect(res.status).toBe(403)
    expect(db.get('INV-20261112-AAAA1111')!.status).toBe('Menunggu Pembayaran')
  })

  it('invoice rusak atau terlalu banyak → 400', async () => {
    expect((await panggil(['bukan invoice'])).status).toBe(400)
    expect((await panggil([])).status).toBe(400)
    const banyak = Array.from({ length: 51 }, (_, i) => `INV-20261112-X${String(i).padStart(7, '0')}`)
    expect((await panggil(banyak)).status).toBe(400)
  })
})
