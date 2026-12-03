// tests/unit/cron-expire-midtrans.test.ts
// Penyapu (cron expire-orders) tak boleh membatalkan pesanan Midtrans yang SUDAH DIBAYAR.
//
// Kasus nyata 2026-10-21: INV-20261021-S6W6VGX9 Settlement Rp79.080 di Midtrans, PENDING di database —
// notifikasinya tak pernah terkirim (Notification URL masih kosong). Penyapu yang menutup berdasarkan
// umur akan membatalkannya dan melepas stoknya padahal uangnya sudah masuk.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decideBeforeExpire } from '@/lib/midtrans/reconcile'
import type { StatusResult } from '@/lib/midtrans/transaction'

const tx = (transactionStatus: string, extra: Record<string, unknown> = {}): StatusResult => ({
  ok: true,
  transaction: { orderId: 'INV-1', transactionStatus, grossAmount: 79080, ...extra },
})

describe('decideBeforeExpire', () => {
  it('settlement → paid (jangan dibatalkan)', () => {
    expect(decideBeforeExpire(tx('settlement'), 79080).action).toBe('paid')
  })
  it('belum pernah ada transaksi (404) → expire', () => {
    expect(decideBeforeExpire({ ok: false, reason: 'not-found', detail: '' }, 79080)).toEqual({ action: 'expire' })
  })
  it('expire / cancel / deny → expire', () => {
    for (const s of ['expire', 'cancel', 'deny', 'failure']) expect(decideBeforeExpire(tx(s), 79080).action).toBe('expire')
  })
  it('pending (mis. VA belum dibayar) → tutup dulu di Midtrans, baru batalkan', () => {
    expect(decideBeforeExpire(tx('pending'), 79080)).toEqual({ action: 'close-then-expire' })
  })
  it('status tak terbaca (jaringan/env) → skip, JANGAN batalkan', () => {
    expect(decideBeforeExpire({ ok: false, reason: 'network', detail: '' }, 79080).action).toBe('skip')
    expect(decideBeforeExpire({ ok: false, reason: 'not-configured', detail: '' }, 79080).action).toBe('skip')
  })
  it('kurang bayar / refund / tak dikenal → skip', () => {
    expect(decideBeforeExpire(tx('settlement', { grossAmount: 1000 }), 79080)).toEqual({ action: 'skip', reason: 'AMOUNT_MISMATCH' })
    expect(decideBeforeExpire(tx('refund'), 79080).action).toBe('skip')
    expect(decideBeforeExpire(tx('aneh'), 79080).action).toBe('skip')
  })
})

// === Cron dari ujung ke ujung ===

const MIDTRANS = 'INV-MIDTRANS-LUNAS'
const XENDIT = 'INV-XENDIT-LAMA'
const orders: Record<string, Record<string, unknown>> = {
  [MIDTRANS]: { orderId: MIDTRANS, totalAmount: 79080, paymentStatus: 'Menunggu', status: 'Menunggu Pembayaran', items: [], invoiceUrl: 'https://app.sandbox.midtrans.com/snap/v4/redirection/x' },
  [XENDIT]: { orderId: XENDIT, totalAmount: 50000, paymentStatus: 'Menunggu', status: 'Menunggu Pembayaran', items: [], transactionId: 'ps-1' },
}
// vi.mock dinaikkan Vitest ke atas berkas, jadi tiruan yang dipakai di dalamnya harus ikut dinaikkan.
const { expireOrder, handlePaid, markCancelledPaymentFailed, recordPaymentAfterCancel, getTransactionStatus, lists } = vi.hoisted(() => ({
  expireOrder: vi.fn(async () => ({ ok: true, released: true })),
  handlePaid: vi.fn(async () => new Response('{}', { status: 200 })),
  markCancelledPaymentFailed: vi.fn(async (): Promise<'written' | 'no-row' | 'error'> => 'written'),
  recordPaymentAfterCancel: vi.fn(async (): Promise<'written' | 'no-row' | 'error'> => 'written'),
  getTransactionStatus: vi.fn(),
  lists: { pending: [] as string[], cancelled: [] as string[] },
}))

vi.mock('@/lib/mock-db/orders', () => ({
  getOrderByOrderId: async (id: string) => orders[id] ?? null,
  readExpiredPendingInvoices: async () => lists.pending,
  readCancelledWithPendingPayment: async () => lists.cancelled,
  markCancelledPaymentFailed,
  recordPaymentAfterCancel,
  // Fase 4 (nomor invoice FAT) di luar cakupan berkas ini.
  fillPendingFatInvoiceNumbers: async () => [],
}))
vi.mock('@/lib/order-expiry', () => ({ expireOrder, revalidateAfterExpiry: vi.fn() }))
vi.mock('@/lib/payment-settlement', () => ({ handlePaid }))
// Fase 3 (stok tertunda, audit U4) di luar cakupan berkas ini — diuji di stock-restore-retry.test.ts.
vi.mock('@/lib/order-stock-return', () => ({
  retryPendingStockRestores: async () => ({ restored: [], stillFailing: [], productIds: [] }),
}))
vi.mock('@/lib/mock-db/stock-restore', () => ({ readInvoicesWithPendingStock: async () => [] }))
vi.mock('@/lib/midtrans/transaction', () => ({
  getTransactionStatus,
  getTransactionStatusByAny: (ids: Array<string | undefined>) => getTransactionStatus(ids.find(Boolean)),
  expireTransaction: vi.fn(async () => ({ ok: true, status: 'EXPIRED' })),
}))

const call = async () => {
  const { GET } = await import('@/app/api/cron/expire-orders/route')
  return (await GET(new Request('http://localhost/api/cron/expire-orders', { headers: { authorization: 'Bearer rahasia' } }))).json()
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 'rahasia'
  lists.pending = []
  lists.cancelled = []
})

describe('GET /api/cron/expire-orders', () => {
  it('pesanan Midtrans yang sudah Settlement → ditandai Lunas, TIDAK dibatalkan', async () => {
    lists.pending = [MIDTRANS]
    getTransactionStatus.mockResolvedValue(
      tx('settlement', { transactionId: 'mt-1', paymentType: 'qris', settlementTime: '2026-11-23T09:00:00+07:00' }),
    )
    const body = await call()
    // Waktu settlement Midtrans yang diteruskan, BUKAN jam cron berjalan — cron bisa menemukan
    // pembayaran ini berjam-jam kemudian, dan tanggal lunasnya harus tetap tanggal uang masuk.
    expect(handlePaid).toHaveBeenCalledWith(
      orders[MIDTRANS],
      MIDTRANS,
      '[cron:expire-orders]',
      'mt-1',
      'QRIS',
      '2026-11-23T09:00:00+07:00',
    )
    expect(expireOrder).not.toHaveBeenCalled()
    expect(body.paidLate).toEqual([MIDTRANS])
  })

  it('pesanan Midtrans tanpa transaksi (pembeli tak pernah memilih metode) → dibatalkan seperti biasa', async () => {
    lists.pending = [MIDTRANS]
    getTransactionStatus.mockResolvedValue({ ok: false, reason: 'not-found', detail: '' })
    await call()
    expect(expireOrder).toHaveBeenCalledTimes(1)
    expect(handlePaid).not.toHaveBeenCalled()
  })

  it('status Midtrans tak terbaca → dilewati, bukan dibatalkan', async () => {
    lists.pending = [MIDTRANS]
    getTransactionStatus.mockResolvedValue({ ok: false, reason: 'network', detail: 'TimeoutError' })
    const body = await call()
    expect(expireOrder).not.toHaveBeenCalled()
    expect(body.skipped[0].reason).toContain('MIDTRANS_STATUS_UNAVAILABLE')
  })

  it('pesanan Xendit tak bertanya ke Midtrans — perilaku lama', async () => {
    lists.pending = [XENDIT]
    await call()
    expect(getTransactionStatus).not.toHaveBeenCalled()
    expect(expireOrder).toHaveBeenCalledTimes(1)
  })

  it('fase 2: pesanan Midtrans dibatalkan tapi SUDAH dibayar → dicatat & masuk daftar refund, TIDAK ditandai Gagal', async () => {
    lists.cancelled = [MIDTRANS]
    getTransactionStatus.mockResolvedValue(
      tx('settlement', { transactionId: 'mt-dana', paymentType: 'dana', settlementTime: '2026-11-22T23:30:00+07:00' }),
    )
    const body = await call()
    expect(markCancelledPaymentFailed).not.toHaveBeenCalled()
    expect(recordPaymentAfterCancel).toHaveBeenCalledWith(MIDTRANS, {
      transactionId: 'mt-dana',
      paymentMethod: 'DANA',
      paidAt: '2026-11-22T23:30:00+07:00',
    })
    expect(body.skipped).toEqual([{ invoice: MIDTRANS, reason: 'PAID_BUT_CANCELLED' }])
  })

  it('fase 2: pencatatan gagal → dihitung gagal (dicoba lagi besok), tetap tidak ditandai Gagal', async () => {
    lists.cancelled = [MIDTRANS]
    getTransactionStatus.mockResolvedValue(tx('settlement', { transactionId: 'mt-dana', paymentType: 'dana' }))
    recordPaymentAfterCancel.mockResolvedValueOnce('error')
    const body = await call()
    expect(markCancelledPaymentFailed).not.toHaveBeenCalled()
    expect(body.skipped).toEqual([])
    expect(body.failed).toBe(1)
  })

  it('fase 2: pesanan batal yang memang belum dibayar → status bayar dirapikan jadi Gagal', async () => {
    lists.cancelled = [XENDIT]
    const body = await call()
    expect(markCancelledPaymentFailed).toHaveBeenCalledWith(XENDIT)
    expect(body.markedFailed).toEqual([XENDIT])
  })

  it('fase 2: pembayaran tercatat di sela pemeriksaan → TIDAK ditimpa Gagal, dilewati', async () => {
    lists.cancelled = [XENDIT]
    markCancelledPaymentFailed.mockResolvedValueOnce('no-row')
    const body = await call()
    expect(body.markedFailed).toEqual([])
    expect(body.skipped).toEqual([{ invoice: XENDIT, reason: 'STATUS_CHANGED' }])
    expect(body.failed).toBe(0)
  })
})
