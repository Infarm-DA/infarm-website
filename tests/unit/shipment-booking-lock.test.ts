// tests/unit/shipment-booking-lock.test.ts
// Kunci BOOKING: hanya pemicu yang memegang kunci yang boleh memanggil POST /order Mengantar.
//
// Lapis kedua di belakang claimPaidTransition — melindungi setiap pemicu booking, bukan hanya
// webhook (simulate-payment, dan booking ulang dari OMS kelak).

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '@/types/order'
import type { ShipmentBookingClaim, ShipmentDeferral } from '@/lib/mock-db/orders'

const lock = { result: 'CLAIMED' as ShipmentBookingClaim }
const createShipmentOrder = vi.fn()
const updateShipment = vi.fn(async () => ({}) as Order)
const deferShipment = vi.fn(async () => 'DEFERRED' as ShipmentDeferral)
// Nomor percobaan booking (kunci idempotensi Mengantar).
const percobaan = { nilai: 0 }
const setShipmentAttempt = vi.fn(async () => undefined)
// Libur admin yang dibaca booking; kosong = jadwal normal (tak ada yang ditunda).
const libur = { list: [] as { date: string }[] }

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/mengantar-shipment', () => ({ createShipmentOrder }))
vi.mock('@/lib/mock-db/orders', () => ({
  claimShipmentBooking: async () => lock.result,
  updateShipment,
  deferShipment,
  readShipmentAttempt: async () => percobaan.nilai,
  setShipmentAttempt,
}))
vi.mock('@/lib/mock-db/settings', async () => {
  const { DEFAULT_PICKUP_SCHEDULE } = await import('@/lib/pickup-schedule')
  return { getPickupHolidays: async () => libur.list, getPickupSchedule: async () => DEFAULT_PICKUP_SCHEDULE }
})

const order = {
  orderId: 'INV-20261005-UJIKUNCI',
  items: [],
  logistics: { courier: 'Shopee Express', service: 'Reguler' },
} as unknown as Order

describe('bookShipmentForPaidOrder — kunci BOOKING', () => {
  beforeEach(() => {
    vi.useRealTimers()
    createShipmentOrder.mockReset()
    updateShipment.mockClear()
    deferShipment.mockReset()
    deferShipment.mockResolvedValue('DEFERRED')
    lock.result = 'CLAIMED'
    libur.list = []
    percobaan.nilai = 0
    setShipmentAttempt.mockClear()
  })

  it('mengirim kunci idempotensi dari invoice + nomor percobaan', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    percobaan.nilai = 2
    createShipmentOrder.mockResolvedValue({ ok: true, trackingNumber: 'SPXID9', serviceCode: 'REG' })

    await bookShipmentForPaidOrder(order, '[uji]')

    expect(createShipmentOrder).toHaveBeenCalledWith(order, { idempotencyKey: `${order.orderId}-u2` })
    expect(setShipmentAttempt).not.toHaveBeenCalled()
  })

  it('timeout (hasil tak pasti) → kunci DIPERTAHANKAN untuk booking ulang', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    createShipmentOrder.mockResolvedValue({ ok: false, reason: 'network', detail: 'TimeoutError' })

    await bookShipmentForPaidOrder(order, '[uji]')

    expect(setShipmentAttempt).not.toHaveBeenCalled()
  })

  it('saldo Mengantar kurang → FAILED + ORDER_ID tersimpan, kunci DIPERTAHANKAN (MGT-91)', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    createShipmentOrder.mockResolvedValue({
      ok: false,
      reason: 'unpaid-balance',
      detail: 'pesanan Mengantar 261203ULTHTK1 Belum Dibayar',
      mengantarObjectId: '6af6000000000000000000a1',
      mengantarOrderId: '261203ULTHTK1',
      pickupDate: '2026-12-07',
      pickupTimeId: 'slot-1',
    })

    const hasil = await bookShipmentForPaidOrder(order, '[uji]')

    expect(hasil).toMatchObject({ status: 'FAILED', reason: 'unpaid-balance' })
    expect(updateShipment).toHaveBeenCalledWith(order.orderId, {
      booked: false,
      error: 'unpaid-balance: pesanan Mengantar 261203ULTHTK1 Belum Dibayar',
      mengantarObjectId: '6af6000000000000000000a1',
      mengantarOrderId: '261203ULTHTK1',
      // Slot jemput ikut disimpan: tanpa ini paket hilang dari kartu Penjemputan setelah dibayar
      pickupDate: '2026-12-07',
      pickupTimeId: 'slot-1',
    })
    // Pesanannya PASTI ada di Mengantar — kunci baru justru membuat pesanan kedua
    expect(setShipmentAttempt).not.toHaveBeenCalled()
  })

  it('kurir menolak (penolakan pasti) → percobaan berikutnya memakai kunci baru', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    percobaan.nilai = 1
    createShipmentOrder.mockResolvedValue({ ok: false, reason: 'courier-rejected', detail: 'rute tutup' })

    await bookShipmentForPaidOrder(order, '[uji]')

    expect(setShipmentAttempt).toHaveBeenCalledWith(order.orderId, 2)
  })

  it('TAKEN: tak memanggil Mengantar dan tak menulis apa pun', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    lock.result = 'TAKEN'

    const hasil = await bookShipmentForPaidOrder(order, '[uji]')

    expect(hasil).toEqual({ status: 'IN_PROGRESS' })
    expect(createShipmentOrder).not.toHaveBeenCalled()
    expect(updateShipment).not.toHaveBeenCalled()
  })

  it('CLAIMED: memanggil Mengantar dan menyimpan resinya', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    createShipmentOrder.mockResolvedValue({ ok: true, trackingNumber: 'SPXID1', serviceCode: 'REG' })

    const hasil = await bookShipmentForPaidOrder(order, '[uji]')

    expect(hasil).toMatchObject({ status: 'BOOKED', trackingNumber: 'SPXID1' })
    expect(createShipmentOrder).toHaveBeenCalledTimes(1)
  })

  it('UNAVAILABLE (migration belum jalan): booking tetap dijalankan', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    lock.result = 'UNAVAILABLE'
    createShipmentOrder.mockResolvedValue({ ok: true, trackingNumber: 'SPXID2', serviceCode: 'REG' })

    await bookShipmentForPaidOrder(order, '[uji]')

    expect(createShipmentOrder).toHaveBeenCalledTimes(1)
  })

  it('lemparan tak terduga dicatat FAILED, bukan meninggalkan pesanan terkunci', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    createShipmentOrder.mockRejectedValue(new TypeError('boom'))

    const hasil = await bookShipmentForPaidOrder(order, '[uji]')

    expect(hasil).toMatchObject({ status: 'FAILED' })
    expect(updateShipment).toHaveBeenCalledWith(
      order.orderId,
      expect.objectContaining({ booked: false }),
    )
  })

  it('pesanan yang sudah ber-resi dilewati sebelum menyentuh kunci', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')

    const hasil = await bookShipmentForPaidOrder({ ...order, trackingNumber: 'JO1' } as Order, '[uji]')

    expect(hasil).toMatchObject({ status: 'ALREADY_BOOKED' })
    expect(createShipmentOrder).not.toHaveBeenCalled()
  })
})

// Jendela H+0..H+2 Mengantar (MGT-85). Senin 12 Okt 2026 16.00 WIB = lewat cutoff 15.00.
describe('bookShipmentForPaidOrder — booking ditunda di luar jendela H+2', () => {
  const SENIN_SORE = Date.UTC(2026, 9, 12, 16 - 7)
  const LIBUR_SELASA_SABTU = ['13', '14', '15', '16', '17'].map((d) => ({ date: `2026-10-${d}` }))

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(SENIN_SORE)
    createShipmentOrder.mockReset()
    createShipmentOrder.mockResolvedValue({ ok: true, trackingNumber: 'JO2', serviceCode: 'EZ' })
    deferShipment.mockReset()
    deferShipment.mockResolvedValue('DEFERRED')
    lock.result = 'CLAIMED'
  })

  it('jemput Senin depan (H+7) → DITUNDA, Mengantar tak dipanggil', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    libur.list = LIBUR_SELASA_SABTU

    const hasil = await bookShipmentForPaidOrder(order, '[uji]')

    expect(hasil).toEqual({ status: 'DEFERRED', pickupDate: '2026-10-19' })
    expect(deferShipment).toHaveBeenCalledWith(order.orderId, '2026-10-19')
    expect(createShipmentOrder).not.toHaveBeenCalled()
  })

  it('jadwal normal (jemput Selasa, H+1) → langsung dibooking, tidak ditunda', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    libur.list = []

    const hasil = await bookShipmentForPaidOrder(order, '[uji]')

    expect(hasil).toMatchObject({ status: 'BOOKED' })
    expect(deferShipment).not.toHaveBeenCalled()
  })

  it('migration DEFERRED belum jalan (UNAVAILABLE) → booking dilanjutkan seperti dulu', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    libur.list = LIBUR_SELASA_SABTU
    deferShipment.mockResolvedValue('UNAVAILABLE')

    await bookShipmentForPaidOrder(order, '[uji]')

    expect(createShipmentOrder).toHaveBeenCalledTimes(1)
  })

  it('pesanan sedang dibooking pemicu lain (TAKEN) → tak ditimpa, tak dibooking', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    libur.list = LIBUR_SELASA_SABTU
    deferShipment.mockResolvedValue('TAKEN')

    const hasil = await bookShipmentForPaidOrder(order, '[uji]')

    expect(hasil).toEqual({ status: 'IN_PROGRESS' })
    expect(createShipmentOrder).not.toHaveBeenCalled()
  })

  it('Sabtu pagi untuk jemput Senin 19 (H+2) → masuk jendela, dibooking cron', async () => {
    const { bookShipmentForPaidOrder } = await import('@/lib/shipment-booking')
    // Sabtu 17 masih libur; cron 06.00 WIB berjalan, tanggal jemput Senin 19 = lusa.
    vi.setSystemTime(Date.UTC(2026, 9, 17, 6 - 7))
    libur.list = LIBUR_SELASA_SABTU

    const hasil = await bookShipmentForPaidOrder({ ...order, shipmentStatus: 'DEFERRED' } as Order, '[cron]')

    expect(hasil).toMatchObject({ status: 'BOOKED' })
    expect(deferShipment).not.toHaveBeenCalled()
  })
})
