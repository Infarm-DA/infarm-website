// tests/unit/invoice-expiry-dana.test.ts
// Tagihan DANA yang tak bisa ditutup lewat API Midtrans (404 untuk expire & cancel) dilaporkan
// sebagai catatan "kedaluwarsa sendiri", bukan pekerjaan manual. Metode lain tetap needsManual.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '@/types/order'

const expireTransaction = vi.fn()
const setInvoiceExpiry = vi.fn()

vi.mock('@/lib/midtrans/transaction', () => ({ expireTransaction: (...a: unknown[]) => expireTransaction(...a) }))
vi.mock('@/lib/mock-db/orders', () => ({ setInvoiceExpiry: (...a: unknown[]) => setInvoiceExpiry(...a) }))
vi.mock('@/lib/xendit/session', () => ({ cancelXenditSession: vi.fn() }))
vi.mock('@/lib/payment-provider', () => ({ providerOfOrder: () => 'midtrans' }))

const order = {
  orderId: 'INV-20261103-DFPTT370',
  transactionId: 'A120261103085125W4IiWFsBOCID',
  paymentStatus: 'Menunggu Pembayaran',
} as unknown as Order

beforeEach(() => {
  expireTransaction.mockReset()
  setInvoiceExpiry.mockReset()
})

describe('expireInvoiceForCancelledOrder — DANA', () => {
  it('DANA 404 → catatan kedaluwarsa sendiri, bukan needsManual', async () => {
    expireTransaction.mockResolvedValue({ ok: false, reason: 'http-error', detail: "404 Transaction doesn't exist.", paymentType: 'dana' })
    const { expireInvoiceForCancelledOrder } = await import('@/lib/order-invoice-expiry')

    const hasil = await expireInvoiceForCancelledOrder(order)

    expect(hasil).toMatchObject({ attempted: true, ok: false, needsManual: false, selfExpiring: true, provider: 'midtrans' })
    expect(setInvoiceExpiry).toHaveBeenCalledWith(order.orderId, { expired: false, error: expect.stringContaining('DANA') })
  })

  it('metode lain yang gagal ditutup tetap needsManual', async () => {
    expireTransaction.mockResolvedValue({ ok: false, reason: 'http-error', detail: '500 server error', paymentType: 'bank_transfer' })
    const { expireInvoiceForCancelledOrder } = await import('@/lib/order-invoice-expiry')

    const hasil = await expireInvoiceForCancelledOrder(order)

    expect(hasil).toMatchObject({ attempted: true, ok: false, needsManual: true, provider: 'midtrans' })
  })
})
