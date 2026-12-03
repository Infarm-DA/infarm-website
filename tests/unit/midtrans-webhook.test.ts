// tests/unit/midtrans-webhook.test.ts
// Route POST /api/webhooks/midtrans dari ujung ke ujung, dengan jaringan & database dipalsukan.
//
// Yang dijaga:
//   - notifikasi bertanda tangan salah TIDAK PERNAH sampai ke efek apa pun;
//   - keputusan diambil dari status TERKINI Get Status API, bukan dari payload — notifikasi `pending`
//     yang tiba terlambat sesudah lunas tak boleh menarik pesanan mundur, dan payload `settlement`
//     yang API-nya bilang `expire` tak boleh menandai Lunas;
//   - efek lunas/gagal memakai penangan bersama (lib/payment-settlement.ts) yang sama dengan Xendit.

import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'SB-Mid-server-UJICOBA123'
const INVOICE = 'INV-20261021-ABCD1234'

const handlePaid = vi.fn(async () => new Response(JSON.stringify({ handled: true, status: 'PAID' })))
const handleFailed = vi.fn(async () => new Response(JSON.stringify({ handled: true, status: 'FAILED' })))
const getTransactionStatus = vi.fn()
const order = { orderId: INVOICE, totalAmount: 75120, paymentStatus: 'Menunggu', status: 'Menunggu Pembayaran', items: [] }

vi.mock('@/lib/payment-settlement', () => ({ handlePaid, handleFailed }))
vi.mock('@/lib/midtrans/transaction', () => ({
  getTransactionStatus,
  getTransactionStatusByAny: (ids: Array<string | undefined>) => getTransactionStatus(ids.find(Boolean)),
}))
vi.mock('@/lib/ga-refund', () => ({ reportRefundToGa: vi.fn() }))
const setOrderTransactionId = vi.fn(async () => true)
vi.mock('@/lib/mock-db/orders', () => ({
  getOrderByOrderId: async (id: string) => (id === INVOICE ? order : null),
  setOrderTransactionId,
  settleRefundByReference: vi.fn(async () => null),
}))

function notifikasi(fields: Record<string, string>, signatureKey?: string) {
  const sig =
    signatureKey ??
    createHash('sha512').update(`${fields.order_id}${fields.status_code}${fields.gross_amount}${KEY}`).digest('hex')
  return new Request('http://localhost/api/webhooks/midtrans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...fields, signature_key: sig }),
  })
}

const settlement = { order_id: INVOICE, status_code: '200', gross_amount: '75120.00', transaction_status: 'settlement' }
const apiSays = (transaction_status: string, extra: Record<string, unknown> = {}) =>
  getTransactionStatus.mockResolvedValueOnce({
    ok: true,
    transaction: { orderId: INVOICE, transactionStatus: transaction_status, grossAmount: 75120, transactionId: 'tx-1', paymentType: 'gopay', ...extra },
  })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MIDTRANS_SERVER_KEY = KEY
})

describe('POST /api/webhooks/midtrans', () => {
  it('tanda tangan salah → 401, tak membaca status, tak menyentuh pesanan', async () => {
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const res = await POST(notifikasi(settlement, 'deadbeef'))
    expect(res.status).toBe(401)
    expect(getTransactionStatus).not.toHaveBeenCalled()
    expect(handlePaid).not.toHaveBeenCalled()
  })

  it('server key belum di-set → 500 (Midtrans mengulang setelah diperbaiki)', async () => {
    delete process.env.MIDTRANS_SERVER_KEY
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    expect((await POST(notifikasi(settlement))).status).toBe(500)
  })

  it('settlement terverifikasi → handlePaid dengan metode bayar, id transaksi & waktu settlement Midtrans', async () => {
    apiSays('settlement', { settlementTime: '2026-11-01T00:10:00+07:00' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    await POST(notifikasi(settlement))
    expect(handlePaid).toHaveBeenCalledWith(
      order,
      INVOICE,
      '[midtrans-webhook]',
      'tx-1',
      'GOPAY',
      '2026-11-01T00:10:00+07:00',
    )
  })

  it('payload bilang settlement tapi Get Status bilang expire → pesanan ditutup, BUKAN Lunas', async () => {
    apiSays('expire')
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    await POST(notifikasi(settlement))
    expect(handlePaid).not.toHaveBeenCalled()
    expect(handleFailed).toHaveBeenCalledWith(order, INVOICE, 'tx-1')
  })

  it('notifikasi pending yang terlambat, padahal sudah settlement → tetap jalur lunas (idempoten di settlement)', async () => {
    apiSays('settlement')
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    await POST(notifikasi({ ...settlement, status_code: '201', transaction_status: 'pending' }))
    expect(handlePaid).toHaveBeenCalledTimes(1)
  })

  // INV-20261021-BHQEA8GD (DANA): Settlement di Midtrans, PENDING di database. Balasan 200 membuat
  // Midtrans berhenti mengulang; 503 memintanya mengirim lagi saat Get Status sudah ikut berubah.
  it('notifikasi settlement tapi Get Status masih pending → 503 (minta diulang), belum Lunas', async () => {
    apiSays('pending', { paymentType: 'dana' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const res = await POST(notifikasi(settlement))
    expect(res.status).toBe(503)
    expect(handlePaid).not.toHaveBeenCalled()
  })

  it('notifikasi pending & Get Status pending → 200 STILL_PENDING (tak perlu diulang)', async () => {
    apiSays('pending')
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const res = await POST(notifikasi({ ...settlement, status_code: '201', transaction_status: 'pending' }))
    expect(res.status).toBe(200)
    expect((await res.json()).reason).toBe('STILL_PENDING')
  })

  it('notifikasi pending menyimpan transaction_id → cron bisa membaca status DANA lewat id ini', async () => {
    apiSays('pending', { transactionId: 'dana-tx-9', paymentType: 'dana' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    await POST(notifikasi({ ...settlement, status_code: '201', transaction_status: 'pending' }))
    expect(setOrderTransactionId).toHaveBeenCalledWith(INVOICE, 'dana-tx-9')
    expect(handlePaid).not.toHaveBeenCalled()
  })

  it('transaction_id yang sama tidak ditulis ulang', async () => {
    apiSays('pending', { transactionId: 'dana-tx-9' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const sebelumnya = { ...order }
    Object.assign(order, { transactionId: 'dana-tx-9' })
    await POST(notifikasi({ ...settlement, status_code: '201', transaction_status: 'pending' }))
    Object.assign(order, sebelumnya, { transactionId: undefined })
    expect(setOrderTransactionId).not.toHaveBeenCalled()
  })

  it('pengulangan berikutnya saat Get Status sudah settlement → Lunas dengan metode DANA', async () => {
    apiSays('settlement', { paymentType: 'dana' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    await POST(notifikasi(settlement))
    expect(handlePaid).toHaveBeenCalledWith(order, INVOICE, '[midtrans-webhook]', 'tx-1', 'DANA', undefined)
  })

  // INV-20261021-YCZAJXW3 (DANA): Get Status lewat order_id → 404, padahal Settlement. DANA hanya
  // bisa dicari lewat transaction_id, yang dibawa notifikasi.
  it('DANA: Get Status memakai transaction_id dari notifikasi → Lunas dengan metode DANA', async () => {
    apiSays('settlement', { paymentType: 'dana', transactionId: 'dana-tx-9' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    await POST(notifikasi({ ...settlement, transaction_id: 'dana-tx-9' }))
    expect(getTransactionStatus).toHaveBeenCalledWith('dana-tx-9')
    expect(handlePaid).toHaveBeenCalledWith(order, INVOICE, '[midtrans-webhook]', 'dana-tx-9', 'DANA', undefined)
  })

  // INV-20261022-QN6H3A2P (DANA): Get Status lewat transaction_id mengembalikan order_id internal DANA.
  it('DANA: order_id gateway berbeda tapi transaction_id, nominal & status sama → Lunas atas invoice KITA', async () => {
    apiSays('settlement', { orderId: 'A1202610220237543eCI0ou25vID', transactionId: 'dana-tx-1', paymentType: 'dana' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    await POST(notifikasi({ ...settlement, transaction_id: 'dana-tx-1' }))
    expect(handlePaid).toHaveBeenCalledWith(order, INVOICE, '[midtrans-webhook]', 'dana-tx-1', 'DANA', undefined)
  })

  it('order lain DAN transaction_id berbeda → dilewati, tidak Lunas', async () => {
    apiSays('settlement', { orderId: 'INV-LAIN', transactionId: 'tx-lain' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const body = await (await POST(notifikasi({ ...settlement, transaction_id: 'tx-payload' }))).json()
    expect(body.reason).toBe('ORDER_MISMATCH')
    expect(handlePaid).not.toHaveBeenCalled()
  })

  it('order lain, transaction_id sama, nominal berbeda → dilewati', async () => {
    apiSays('settlement', { orderId: 'A-DANA', transactionId: 'dana-tx-1', grossAmount: 1000 })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const body = await (await POST(notifikasi({ ...settlement, transaction_id: 'dana-tx-1' }))).json()
    expect(body.reason).toBe('ORDER_MISMATCH')
    expect(handlePaid).not.toHaveBeenCalled()
  })

  it('order lain, transaction_id sama, tapi notifikasi expire sedang Get Status settlement → 503, tidak Lunas', async () => {
    apiSays('settlement', { orderId: 'A-DANA', transactionId: 'dana-tx-1' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const res = await POST(notifikasi({ ...settlement, status_code: '407', transaction_status: 'expire', transaction_id: 'dana-tx-1' }))
    expect(res.status).toBe(503)
    expect(handlePaid).not.toHaveBeenCalled()
  })

  it('deny → pesanan dibiarkan (pembeli masih bisa mencoba metode lain)', async () => {
    apiSays('deny')
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const body = await (await POST(notifikasi({ ...settlement, status_code: '202', transaction_status: 'deny' }))).json()
    expect(body.reason).toBe('ATTEMPT_FAILED')
    expect(handleFailed).not.toHaveBeenCalled()
  })

  it('Get Status gagal (jaringan) → 500 supaya Midtrans mengulang', async () => {
    getTransactionStatus.mockResolvedValueOnce({ ok: false, reason: 'network', detail: 'TimeoutError' })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    expect((await POST(notifikasi(settlement))).status).toBe(500)
    expect(handlePaid).not.toHaveBeenCalled()
  })

  it('nominal lunas kurang dari tagihan DB → tidak Lunas', async () => {
    apiSays('settlement', { grossAmount: 1000 })
    const { POST } = await import('@/app/api/webhooks/midtrans/route')
    const body = await (await POST(notifikasi(settlement))).json()
    expect(body.reason).toBe('AMOUNT_MISMATCH')
    expect(handlePaid).not.toHaveBeenCalled()
  })
})
