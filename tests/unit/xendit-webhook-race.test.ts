// tests/unit/xendit-webhook-race.test.ts
// Dua notifikasi pembayaran untuk SATU pesanan yang tiba serentak hanya boleh membooking kurir sekali,
// dan notifikasi ulangan untuk pesanan Lunas yang booking-nya terputus harus melanjutkannya (U5).
//
// Asal kasusnya: 2026-10-05 (INV-20261005-YV2GX0NS) dua callback Xendit tiba 0,17 detik berselisih,
// keduanya membaca "belum Lunas", dan keduanya memanggil POST /order. Webhook Xendit sudah
// dipensiunkan (SEC-057), tapi penjaganya ada di lib/payment-settlement.ts (handlePaid) yang dipakai
// webhook Midtrans — Midtrans pun menyatakan notifikasi bisa terkirim ganda. Jadi yang diuji di sini
// langsung handlePaid, persis seperti yang dipanggil webhook.
//
// Database diganti tiruan dalam memori. Kontrak yang diuji: claimPaidTransition menilai syaratnya saat
// menulis (atomik — di tiruan ini, bagian sinkron setelah `await`), sedangkan getOrderByOrderId bisa
// mengembalikan baris yang sudah basi.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '@/types/order'
import { getOrderByOrderId } from '@/lib/mock-db/orders'
import { handlePaid } from '@/lib/payment-settlement'
import { POST as xenditWebhook } from '@/app/api/webhooks/xendit/route'

const INVOICE = 'INV-20261005-YV2GX0NS'
const TOTAL = 75120
const LOG = '[uji-webhook]'

// vi.hoisted: modul yang diuji diimpor statis di atas, jadi tiruan & keadaan DB harus sudah ada
// SEBELUM pabrik vi.mock dijalankan (vi.mock diangkat ke puncak berkas).
const { db, booking, purchase, nomorFat } = vi.hoisted(() => {
  const db = {
    paymentStatus: 'Menunggu' as 'Lunas' | 'Menunggu' | 'Gagal',
    status: 'Menunggu Pembayaran' as string,
    paymentMethod: undefined as string | undefined,
    shipmentStatus: undefined as string | undefined,
  }
  // Seperti aslinya, booking yang gagal menulis shipment_status FAILED ke pesanan.
  const booking = vi.fn(async () => {
    db.shipmentStatus = 'FAILED'
    return { status: 'FAILED', reason: 'courier-rejected', detail: '-' }
  })
  const purchase = vi.fn(async () => undefined)
  // Nomor invoice FAT (SI.WEB.…) — satu pesanan satu nomor, walau notifikasinya kembar.
  const nomorFat = vi.fn(async () => 'SI.WEB.2026.10.00001')
  return { db, booking, purchase, nomorFat }
})

// Satu putaran event loop: memberi notifikasi kembar kesempatan menyela di antara baca dan tulis.
const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const snapshot = (): Order =>
  ({
    orderId: INVOICE,
    totalAmount: TOTAL,
    paymentStatus: db.paymentStatus,
    status: db.status,
    paymentMethod: db.paymentMethod,
    shipmentStatus: db.shipmentStatus,
    items: [],
  }) as unknown as Order

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('@/lib/shipment-booking', () => ({ bookShipmentForPaidOrder: booking }))
vi.mock('@/lib/analytics-server', () => ({ sendPurchaseEvent: purchase }))
vi.mock('@/lib/mock-db/cached-reads', () => ({ getCachedProducts: async () => [] }))
vi.mock('@/lib/order-expiry', () => ({ expireOrder: vi.fn(), revalidateAfterExpiry: vi.fn() }))
vi.mock('@/lib/mock-db/orders', () => ({
  getOrderByOrderId: async () => {
    const baris = snapshot()
    await yieldTurn()
    return baris
  },
  claimPaidTransition: async (_invoice: string, opts?: { paymentMethod?: string }) => {
    await yieldTurn()
    if (db.paymentStatus === 'Lunas' || db.status === 'Dibatalkan') return { status: 'NOT_CLAIMED' }
    db.paymentStatus = 'Lunas'
    db.status = 'Diproses'
    if (opts?.paymentMethod) db.paymentMethod = opts.paymentMethod
    return { status: 'CLAIMED', order: snapshot() }
  },
  fillPaymentMethodIfEmpty: async (_invoice: string, method: string) => {
    if (db.paymentMethod) return false
    db.paymentMethod = method
    return true
  },
  recordPaymentAfterCancel: vi.fn(),
  assignFatInvoiceNumber: nomorFat,
}))

// Satu notifikasi "pembayaran berhasil" — persis urutan yang dilakukan webhook: baca pesanan, lalu
// serahkan ke handlePaid. `metode` hanya dibawa sebagian notifikasi (mis. capture, bukan sesi).
async function notifikasiLunas(transactionId: string, metode?: string) {
  const order = (await getOrderByOrderId(INVOICE))!
  return handlePaid(order, INVOICE, LOG, transactionId, metode)
}

describe('handlePaid — notifikasi pembayaran kembar & ulangan', () => {
  beforeEach(() => {
    db.paymentStatus = 'Menunggu'
    db.status = 'Menunggu Pembayaran'
    db.paymentMethod = undefined
    db.shipmentStatus = undefined
    booking.mockClear()
    purchase.mockClear()
    nomorFat.mockClear()
  })

  it('dua notifikasi serentak: hanya satu yang membooking kurir dan mengirim purchase GA4', async () => {
    const [a, b] = await Promise.all([notifikasiLunas('ps-1'), notifikasiLunas('py-1', 'MANDIRI_DIRECT_DEBIT')])

    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(booking).toHaveBeenCalledTimes(1)
    expect(purchase).toHaveBeenCalledTimes(1)
    expect(nomorFat).toHaveBeenCalledTimes(1)
    expect(db.paymentStatus).toBe('Lunas')
  })

  it('notifikasi yang kalah tetap melengkapi metode bayar yang hanya dibawanya', async () => {
    await Promise.all([notifikasiLunas('ps-1'), notifikasiLunas('py-1', 'MANDIRI_DIRECT_DEBIT')])
    expect(db.paymentMethod).toBe('MANDIRI_DIRECT_DEBIT')
  })

  it('notifikasi ulangan yang tiba belakangan tak membooking lagi', async () => {
    await notifikasiLunas('ps-1')
    await notifikasiLunas('py-1', 'MANDIRI_DIRECT_DEBIT')
    await notifikasiLunas('ps-1')
    expect(booking).toHaveBeenCalledTimes(1)
    expect(nomorFat).toHaveBeenCalledTimes(1)
  })

  it('notifikasi ulangan untuk pesanan Lunas yang booking-nya tak pernah dimulai → booking dilanjutkan (audit U5)', async () => {
    // Fungsi pertama mati setelah menandai Lunas, sebelum memasang kunci booking.
    db.paymentStatus = 'Lunas'
    db.status = 'Diproses'

    const res = await notifikasiLunas('ps-1')

    expect(res.status).toBe(200)
    expect(booking).toHaveBeenCalledTimes(1)
    expect(purchase).not.toHaveBeenCalled()
  })
})

describe('webhook Xendit dipensiunkan (SEC-057)', () => {
  it('selalu 410, tanpa membaca body atau menyentuh pesanan — walau token terpasang', async () => {
    process.env.XENDIT_CALLBACK_TOKEN = 'token-uji'
    db.paymentStatus = 'Menunggu'
    booking.mockClear()
    const res = await xenditWebhook()
    expect(res.status).toBe(410)
    expect(await res.json()).toMatchObject({ code: 'XENDIT_RETIRED' })
    expect(booking).not.toHaveBeenCalled()
    expect(db.paymentStatus).toBe('Menunggu')
  })
})
