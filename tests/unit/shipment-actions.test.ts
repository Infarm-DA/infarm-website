// tests/unit/shipment-actions.test.ts
// Kapan admin boleh membooking ulang kurir atau mencatat resi manual, dan validasi isiannya.
// Salah di sisi longgar = resi ganda & saldo Mengantar terpotong dua kali, atau resi lama tertimpa;
// salah di sisi ketat = pesanan lunas tersangkut tanpa jalan keluar di OMS.

import { describe, expect, it } from 'vitest'
import {
  canCheckMengantarAwb,
  canPayUnpaid,
  payUnpaidBlockReason,
  canRebook,
  checkMengantarAwbBlockReason,
  canRecordManualShipment,
  isBookingLockStale,
  manualShipmentBlockReason,
  needsBookingResume,
  SHIPMENT_BOOKING_STALE_MS,
  rebookBlockReason,
  validateManualShipment,
  type ShipmentActionInput,
} from '@/lib/shipment-actions'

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

  it('kunci BOOKING tanpa cap waktu (sebelum migration) → ditolak, arahkan ke catat manual', () => {
    expect(rebookBlockReason(pesanan({ shipmentStatus: 'BOOKING' }))).toMatch(/catat manual/)
  })

  it('kunci BOOKING masih baru → ditolak; sudah basi (> 10 menit) → boleh dibooking ulang', () => {
    const mulai = '2026-11-19T03:00:00.000Z'
    const t = Date.parse(mulai)
    const kunci = pesanan({ shipmentStatus: 'BOOKING', shipmentBookingStartedAt: mulai })
    expect(rebookBlockReason(kunci, t + 9 * 60_000)).toMatch(/Tunggu 10 menit/)
    expect(rebookBlockReason(kunci, t + SHIPMENT_BOOKING_STALE_MS + 1)).toBeNull()
    expect(isBookingLockStale(kunci, t + SHIPMENT_BOOKING_STALE_MS)).toBe(false)
  })

  it('BOOKED / CANCELLED → ditolak', () => {
    expect(canRebook(pesanan({ shipmentStatus: 'BOOKED' }))).toBe(false)
    expect(canRebook(pesanan({ shipmentStatus: 'CANCELLED' }))).toBe(false)
  })
})

describe('needsBookingResume (callback ulangan setelah fungsi mati, audit U5)', () => {
  it('Lunas tanpa resi, booking belum pernah dimulai atau masih BOOKING → lanjutkan', () => {
    expect(needsBookingResume(pesanan({ shipmentStatus: undefined }))).toBe(true)
    expect(needsBookingResume(pesanan({ shipmentStatus: 'BOOKING' }))).toBe(true)
  })

  it('FAILED / DEFERRED / sudah ber-resi / bukan Diproses / belum lunas → tidak', () => {
    expect(needsBookingResume(pesanan({ shipmentStatus: 'FAILED' }))).toBe(false)
    expect(needsBookingResume(pesanan({ shipmentStatus: 'DEFERRED' }))).toBe(false)
    expect(needsBookingResume(pesanan({ shipmentStatus: undefined, trackingNumber: 'JX1' }))).toBe(false)
    expect(needsBookingResume(pesanan({ shipmentStatus: undefined, status: 'Dikirim' }))).toBe(false)
    expect(needsBookingResume(pesanan({ shipmentStatus: undefined, paymentStatus: 'Menunggu' }))).toBe(false)
  })
})

describe('manualShipmentBlockReason', () => {
  it('booking gagal / kosong / ditunda / kunci tertinggal → boleh dicatat manual', () => {
    for (const s of [undefined, 'FAILED', 'DEFERRED', 'BOOKING'] as const) {
      expect(canRecordManualShipment(pesanan({ shipmentStatus: s }))).toBe(true)
    }
  })

  it('belum lunas / dibatalkan / sudah Dikirim → ditolak', () => {
    expect(canRecordManualShipment(pesanan({ paymentStatus: 'Menunggu' }))).toBe(false)
    expect(canRecordManualShipment(pesanan({ status: 'Dibatalkan' }))).toBe(false)
    expect(canRecordManualShipment(pesanan({ status: 'Dikirim' }))).toBe(false)
  })

  it('sudah ber-resi atau BOOKED → ditolak, resi lama tak boleh ditimpa', () => {
    expect(manualShipmentBlockReason(pesanan({ trackingNumber: 'JX1' }))).toMatch(/sudah punya resi/)
    expect(canRecordManualShipment(pesanan({ shipmentStatus: 'BOOKED' }))).toBe(false)
  })
})

describe('validateManualShipment', () => {
  const isian = { courier: 'J&T', service: 'EZ', trackingNumber: 'JX 1234 5678' }

  it('isian lengkap → spasi di resi dibuang, opsional tak ikut', () => {
    expect(validateManualShipment(isian)).toEqual({
      ok: true,
      value: { courier: 'J&T', service: 'EZ', trackingNumber: 'JX12345678' },
    })
  })

  it('tanggal jemput & _id Mengantar ikut bila valid', () => {
    const r = validateManualShipment({
      ...isian,
      pickupDate: '2026-11-11',
      mengantarObjectId: '6AC344E96E4ADE8C8BC457E5',
    })
    expect(r).toEqual({
      ok: true,
      value: {
        courier: 'J&T',
        service: 'EZ',
        trackingNumber: 'JX12345678',
        pickupDate: '2026-11-11',
        mengantarObjectId: '6ac344e96e4ade8c8bc457e5',
      },
    })
  })

  it('kurir, layanan, atau resi kosong/aneh → ditolak', () => {
    expect(validateManualShipment({ ...isian, courier: ' ' }).ok).toBe(false)
    expect(validateManualShipment({ ...isian, service: '' }).ok).toBe(false)
    expect(validateManualShipment({ ...isian, trackingNumber: 'JX1' }).ok).toBe(false)
    expect(validateManualShipment({ ...isian, trackingNumber: 'JX12345<b>' }).ok).toBe(false)
  })

  it('tanggal atau _id salah bentuk → ditolak', () => {
    expect(validateManualShipment({ ...isian, pickupDate: '11/11/2026' }).ok).toBe(false)
    expect(validateManualShipment({ ...isian, mengantarObjectId: 'abc' }).ok).toBe(false)
  })
})

// === Saldo Mengantar kurang (MGT-91) ===

describe('saldo Mengantar kurang', () => {
  const saldoKurang = (over: Partial<ShipmentActionInput> = {}) =>
    pesanan({
      shipmentError: 'unpaid-balance: pesanan Mengantar 261203ULTHTK1 Belum Dibayar',
      mengantarOrderId: '261203ULTHTK1',
      ...over,
    })

  it('Booking ulang DIBLOKIR — pesanannya sudah ada di Mengantar (Belum Dibayar)', () => {
    expect(canRebook(saldoKurang())).toBe(false)
    expect(rebookBlockReason(saldoKurang())).toMatch(/Bayar & terbitkan resi/)
    // CS tak boleh diarahkan membuat pesanan baru di dashboard (sumber kirim ganda)
    expect(rebookBlockReason(saldoKurang())).toMatch(/JANGAN buat pesanan baru/)
  })

  it('booking gagal karena hal lain tetap boleh Booking ulang', () => {
    expect(canRebook(pesanan({ shipmentError: 'http-error: 400' }))).toBe(true)
  })

  it('"Cek resi di Mengantar" hanya untuk kasus saldo kurang yang ORDER_ID-nya tersimpan', () => {
    expect(canCheckMengantarAwb(saldoKurang())).toBe(true)
    expect(canCheckMengantarAwb(pesanan({ shipmentError: 'no-awb: tanpa cnote_no' }))).toBe(false)
    expect(checkMengantarAwbBlockReason(saldoKurang({ mengantarOrderId: undefined }))).toMatch(/Catat resi manual/)
  })

  it('"Cek resi" ditolak untuk pesanan belum lunas, batal, atau sudah ber-resi', () => {
    expect(canCheckMengantarAwb(saldoKurang({ paymentStatus: 'Menunggu' }))).toBe(false)
    expect(canCheckMengantarAwb(saldoKurang({ status: 'Dibatalkan' }))).toBe(false)
    expect(canCheckMengantarAwb(saldoKurang({ trackingNumber: 'JO8611932987' }))).toBe(false)
  })

  it('"Catat resi manual" tetap tersedia sebagai jalan keluar terakhir', () => {
    expect(canRecordManualShipment(saldoKurang())).toBe(true)
  })
})

describe('Bayar & terbitkan resi (saldo kurang, lapis 1)', () => {
  const siapBayar = (over: Partial<ShipmentActionInput> = {}) =>
    pesanan({
      shipmentError: 'unpaid-balance: pesanan Mengantar 261203ULTHTK1 Belum Dibayar',
      mengantarOrderId: '261203ULTHTK1',
      mengantarBatchId: '6af6000000000000000000b1',
      ...over,
    })

  it('boleh untuk pesanan saldo kurang yang batch-nya tersimpan', () => {
    expect(canPayUnpaid(siapBayar())).toBe(true)
  })

  it('tanpa batch_id → ditolak dengan arahan bayar di dashboard lalu Cek resi', () => {
    expect(payUnpaidBlockReason(siapBayar({ mengantarBatchId: undefined }))).toMatch(/Cek resi/)
  })

  it('tetap boleh walau ORDER_ID tak tersimpan (batch cukup untuk membayar)', () => {
    expect(canPayUnpaid(siapBayar({ mengantarOrderId: undefined }))).toBe(true)
  })

  it('ditolak untuk booking gagal biasa, belum lunas, batal, atau sudah ber-resi', () => {
    expect(canPayUnpaid(siapBayar({ shipmentError: 'http-error: 400' }))).toBe(false)
    expect(canPayUnpaid(siapBayar({ paymentStatus: 'Menunggu' }))).toBe(false)
    expect(canPayUnpaid(siapBayar({ status: 'Dibatalkan' }))).toBe(false)
    expect(canPayUnpaid(siapBayar({ trackingNumber: 'JO8611932987' }))).toBe(false)
  })
})
