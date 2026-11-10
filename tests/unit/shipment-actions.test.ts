// tests/unit/shipment-actions.test.ts
// Kapan admin boleh membooking ulang kurir. Salah di sisi longgar = resi ganda & saldo Mengantar
// terpotong dua kali; salah di sisi ketat = pesanan lunas tersangkut tanpa jalan keluar di OMS.

import { describe, expect, it } from 'vitest'
import { canRebook, rebookBlockReason, type ShipmentActionInput } from '@/lib/shipment-actions'

// Pesanan lunas yang booking kurirnya gagal. Tiap test mengubah satu hal darinya.
function pesanan(over: Partial<ShipmentActionInput> = {}): ShipmentActionInput {
  return {
    status: 'Diproses',
    paymentStatus: 'Lunas',
    trackingNumber: undefined,
    shipmentStatus: 'FAILED',
    ...over,
  }
}

describe('rebookBlockReason', () => {
  it('booking gagal → boleh dibooking ulang', () => {
    expect(rebookBlockReason(pesanan())).toBeNull()
    expect(canRebook(pesanan())).toBe(true)
  })

  it('lunas tanpa jejak booking sama sekali → boleh (webhook tak sampai)', () => {
    expect(canRebook(pesanan({ shipmentStatus: undefined }))).toBe(true)
  })

  it('belum lunas → ditolak', () => {
    expect(canRebook(pesanan({ paymentStatus: 'Menunggu' }))).toBe(false)
  })

  it('sudah dibatalkan → ditolak', () => {
    expect(canRebook(pesanan({ status: 'Dibatalkan' }))).toBe(false)
  })

  it('Selesai tanpa resi (pesanan lama di luar sistem) → ditolak', () => {
    expect(canRebook(pesanan({ status: 'Selesai', shipmentStatus: undefined }))).toBe(false)
  })

  it('sudah ber-resi → ditolak, walau status masih FAILED', () => {
    expect(canRebook(pesanan({ trackingNumber: 'JX123' }))).toBe(false)
  })

  it('ditunda (DEFERRED) → ditolak, cron yang membooking', () => {
    expect(rebookBlockReason(pesanan({ shipmentStatus: 'DEFERRED' }))).toMatch(/cron/)
  })

  it('kunci BOOKING tertinggal → ditolak, arahkan ke catat manual', () => {
    expect(rebookBlockReason(pesanan({ shipmentStatus: 'BOOKING' }))).toMatch(/catat manual/)
  })

  it('BOOKED / CANCELLED → ditolak', () => {
    expect(canRebook(pesanan({ shipmentStatus: 'BOOKED' }))).toBe(false)
    expect(canRebook(pesanan({ shipmentStatus: 'CANCELLED' }))).toBe(false)
  })
})
