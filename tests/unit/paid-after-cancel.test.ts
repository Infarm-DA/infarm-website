// tests/unit/paid-after-cancel.test.ts
// Pembayaran yang masuk SETELAH pesanan dibatalkan harus masuk daftar Pengembalian Dana, bukan hanya
// dicatat log. Kasus nyata (preview) 2026-11-05: INV-20261105-5TTTC6D8 dibatalkan dari OMS, lalu
// tagihan DANA-nya (yang tak bisa ditutup lewat API) tetap dibayar — Settlement di Midtrans, tapi
// pesanan tetap Dibatalkan/Menunggu tanpa refund_status.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '@/types/order'

const { recordPaymentAfterCancel, claimPaidTransition, bookShipmentForPaidOrder, sendPurchaseEvent } = vi.hoisted(() => ({
  recordPaymentAfterCancel: vi.fn(async (): Promise<'written' | 'no-row' | 'error'> => 'written'),
  claimPaidTransition: vi.fn(),
  bookShipmentForPaidOrder: vi.fn(),
  sendPurchaseEvent: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('@/lib/mock-db/orders', () => ({
  claimPaidTransition,
  getOrderByOrderId: vi.fn(),
  fillPaymentMethodIfEmpty: vi.fn(),
  recordPaymentAfterCancel,
}))
vi.mock('@/lib/order-expiry', () => ({ expireOrder: vi.fn(), revalidateAfterExpiry: vi.fn() }))
vi.mock('@/lib/mock-db/cached-reads', () => ({ getCachedProducts: vi.fn(async () => []) }))
vi.mock('@/lib/mock-db/combos', () => ({ getComboById: vi.fn() }))
vi.mock('@/lib/analytics-server', () => ({ sendPurchaseEvent }))
vi.mock('@/lib/meta-capi', () => ({ sendMetaPurchase: vi.fn() }))
vi.mock('@/lib/shipment-booking', () => ({ bookShipmentForPaidOrder }))

const INVOICE = 'INV-20261105-5TTTC6D8'
const cancelled = {
  orderId: INVOICE,
  status: 'Dibatalkan',
  paymentStatus: 'Menunggu',
  totalAmount: 91950,
  items: [],
} as unknown as Order

beforeEach(() => {
  vi.clearAllMocks()
})

describe('handlePaid — pesanan sudah Dibatalkan', () => {
  it('pembayarannya dicatat (id transaksi & metode) dan masuk daftar refund; tak dihidupkan kembali', async () => {
    const { handlePaid } = await import('@/lib/payment-settlement')

    const res = await handlePaid(cancelled, INVOICE, '[test]', 'A120261105043324mbN8EPbNRfID', 'DANA')

    expect(recordPaymentAfterCancel).toHaveBeenCalledWith(INVOICE, {
      transactionId: 'A120261105043324mbN8EPbNRfID',
      paymentMethod: 'DANA',
    })
    expect(claimPaidTransition).not.toHaveBeenCalled()
    expect(bookShipmentForPaidOrder).not.toHaveBeenCalled()
    expect(sendPurchaseEvent).not.toHaveBeenCalled()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ handled: true, reason: 'ORDER_CANCELLED' })
  })

  it('waktu settlement gateway diteruskan sebagai paidAt (tanggal uang masuk untuk laporan refund)', async () => {
    const { handlePaid } = await import('@/lib/payment-settlement')

    await handlePaid(cancelled, INVOICE, '[test]', 'tx-1', 'DANA', '2026-11-05T11:33:24+07:00')

    expect(recordPaymentAfterCancel).toHaveBeenCalledWith(INVOICE, {
      transactionId: 'tx-1',
      paymentMethod: 'DANA',
      paidAt: '2026-11-05T11:33:24+07:00',
    })
  })

  it('notifikasi kembar (sudah tercatat) → 200 tanpa efek ulang', async () => {
    recordPaymentAfterCancel.mockResolvedValueOnce('no-row')
    const { handlePaid } = await import('@/lib/payment-settlement')

    const res = await handlePaid(cancelled, INVOICE, '[test]', 'tx-1', 'DANA')

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ handled: false, reason: 'ORDER_CANCELLED' })
  })

  it('gagal tulis database → 500 supaya gateway mengirim ulang (uangnya tak boleh hilang dari catatan)', async () => {
    recordPaymentAfterCancel.mockResolvedValueOnce('error')
    const { handlePaid } = await import('@/lib/payment-settlement')

    const res = await handlePaid(cancelled, INVOICE, '[test]', 'tx-1', 'DANA')

    expect(res.status).toBe(500)
  })
})
