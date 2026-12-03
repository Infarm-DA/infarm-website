// tests/unit/invoice-issue-lock.test.ts
// Audit U11: dua permintaan "Bayar" serentak untuk satu pesanan hanya boleh menerbitkan SATU tagihan.
// Database ditiru dalam memori; klaim dinilai saat menulis seperti WHERE di Postgres, dan gateway
// tiruan butuh beberapa giliran supaya kedua permintaan benar-benar tumpang tindih.

import { beforeEach, describe, expect, it, vi } from 'vitest'

type Baris = { invoiceUrl?: string; invoiceExpiresAt?: string; transactionId?: string; claimedAt: number | null }

const { db, createSnap, claimMode } = vi.hoisted(() => ({
  db: new Map<string, Baris>(),
  createSnap: vi.fn(),
  claimMode: { kolomAda: true },
}))
const giliran = () => new Promise<void>((r) => setTimeout(r, 0))

vi.mock('@/lib/payment-provider', () => ({ activePaymentProvider: () => 'midtrans' }))
vi.mock('@/lib/xendit/session', () => ({ createXenditSession: vi.fn() }))
vi.mock('@/lib/midtrans/snap', () => ({ createSnapTransaction: createSnap }))
vi.mock('@/lib/mock-db/orders', () => ({
  getOrderByOrderId: vi.fn(async (id: string) => {
    await giliran()
    const b = db.get(id)
    if (!b) return null
    return {
      orderId: id,
      status: 'Menunggu Pembayaran',
      paymentStatus: 'Menunggu',
      totalAmount: 10000,
      items: [],
      ...(b.invoiceUrl ? { invoiceUrl: b.invoiceUrl, invoiceExpiresAt: b.invoiceExpiresAt } : {}),
      ...(b.transactionId ? { transactionId: b.transactionId } : {}),
    }
  }),
  claimInvoiceIssue: vi.fn(async (id: string) => {
    await giliran()
    if (!claimMode.kolomAda) return 'UNAVAILABLE'
    const b = db.get(id)!
    if (b.claimedAt !== null && Date.now() - b.claimedAt < 60_000) return 'BUSY'
    b.claimedAt = Date.now()
    return 'CLAIMED'
  }),
  releaseInvoiceIssue: vi.fn(async (id: string) => {
    db.get(id)!.claimedAt = null
  }),
  setOrderTransactionId: vi.fn(async (id: string, tx: string, inv?: { url: string; expiresAt: string }) => {
    const b = db.get(id)!
    b.transactionId = tx
    b.invoiceUrl = inv?.url
    b.invoiceExpiresAt = inv?.expiresAt
    return true
  }),
}))

const INV = 'INV-20261113-LOCK0001'

async function bayar(ip: string) {
  const { POST } = await import('@/app/api/payments/invoice/route')
  return POST(
    new Request('http://localhost/api/payments/invoice', {
      method: 'POST',
      headers: { 'x-real-ip': ip, host: 'localhost:3000' },
      body: JSON.stringify({ invoice: INV }),
    }),
  )
}

describe('POST /api/payments/invoice — kunci penerbitan (U11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.clear()
    db.set(INV, { claimedAt: null })
    claimMode.kolomAda = true
    let n = 0
    createSnap.mockImplementation(async () => {
      for (let i = 0; i < 5; i++) await giliran()
      n++
      return {
        ok: true,
        transaction: {
          token: `tok-${n}`,
          paymentUrl: `https://app.sandbox.midtrans.com/snap/v4/redirection/tok-${n}`,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      }
    })
  })

  it('klik ganda serentak → satu tagihan, keduanya diarahkan ke tautan yang sama', async () => {
    const [a, b] = await Promise.all([bayar('10.0.0.1'), bayar('10.0.0.2')])
    const [ja, jb] = [await a.json(), await b.json()]

    expect(createSnap).toHaveBeenCalledTimes(1)
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(ja.invoiceUrl).toBe(jb.invoiceUrl)
    expect(db.get(INV)!.claimedAt).toBeNull() // klaim dilepas setelah selesai
  })

  it('tagihan sudah tersimpan → dipakai ulang tanpa menerbitkan lagi', async () => {
    await bayar('10.0.0.3')
    const kedua = await bayar('10.0.0.4')
    expect(createSnap).toHaveBeenCalledTimes(1)
    expect((await kedua.json()).reused).toBe(true)
  })

  it('kolom belum di-migrate → tetap menerbitkan (perilaku lama), bukan menolak pembeli', async () => {
    claimMode.kolomAda = false
    const res = await bayar('10.0.0.5')
    expect(res.status).toBe(200)
    expect(createSnap).toHaveBeenCalledTimes(1)
  })

  it('penerbitan gagal → klaim tetap dilepas supaya pembeli bisa mencoba lagi', async () => {
    createSnap.mockResolvedValueOnce({ ok: false, reason: 'network', detail: 'timeout' })
    const res = await bayar('10.0.0.6')
    expect(res.status).toBe(502)
    expect(db.get(INV)!.claimedAt).toBeNull()
  })
})
