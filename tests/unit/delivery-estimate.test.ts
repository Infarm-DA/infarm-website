// tests/unit/delivery-estimate.test.ts
// Estimasi tiba adalah JANJI ke pembeli. Salah urai → pembeli di Aceh dijanjikan besok, atau
// pembeli di Jakarta dijanjikan bulan depan.

import { describe, expect, it } from 'vitest'
import {
  estimateArrivalForOrder,
  FALLBACK_ESTIMATE_DAYS,
  formatArrivalRange,
  isArrivalOverdue,
  parseEstimateDays,
} from '@/lib/delivery-estimate'

describe('parseEstimateDays', () => {
  it('mengurai bentuk yang dikirim Mengantar', () => {
    expect(parseEstimateDays('2-4 hari')).toEqual({ min: 2, max: 4 })
    expect(parseEstimateDays('2 - 4 Hari')).toEqual({ min: 2, max: 4 })
    expect(parseEstimateDays('3 hari')).toEqual({ min: 3, max: 3 })
  })

  it('menolak yang tak masuk akal alih-alih menjanjikannya', () => {
    expect(parseEstimateDays(null)).toBeNull()
    expect(parseEstimateDays('')).toBeNull()
    expect(parseEstimateDays('segera')).toBeNull()
    expect(parseEstimateDays('4-2 hari')).toBeNull() // terbalik
    expect(parseEstimateDays('2026-09-24')).toBeNull() // tanggal, bukan lama hari
    expect(parseEstimateDays('45 hari')).toBeNull() // di luar batas wajar
  })
})

describe('formatArrivalRange', () => {
  // 24 Sep 2026 10.00 WIB
  const START = '2026-09-24T03:00:00.000Z'

  it('menghitung dari waktu mulai, di zona WIB', () => {
    expect(formatArrivalRange(START, { min: 2, max: 4 })).toBe('26 Sep – 28 Sep')
  })

  it('satu tanggal saja bila min = max', () => {
    expect(formatArrivalRange(START, { min: 1, max: 1 })).toBe('25 Sep')
  })

  it('jatuh ke perkiraan lama bila estimasi tak ada', () => {
    expect(formatArrivalRange(START, null)).toBe(
      formatArrivalRange(START, FALLBACK_ESTIMATE_DAYS),
    )
  })

  it('tetap menampilkan sesuatu yang jujur bila tanggal mulainya rusak', () => {
    expect(formatArrivalRange('bukan-tanggal', { min: 2, max: 4 })).toBe('2–4 hari')
  })
})

// Dipakai halaman sukses DAN halaman lacak — keduanya harus menjanjikan tanggal yang sama.
describe('estimateArrivalForOrder', () => {
  // Pesanan Sabtu 7 Nov 2026 sore, resi terbit saat itu juga, kurir dijadwalkan Senin 9 Nov.
  const SABTU_SORE = '2026-11-07T09:00:00.000Z'

  it('dihitung dari tanggal jemput, bukan dari waktu pesan/resi', () => {
    expect(
      estimateArrivalForOrder({
        date: SABTU_SORE,
        shipmentBookedAt: SABTU_SORE,
        pickupDate: '2026-11-09',
        deliveryEstimate: '2-3 hari',
      }),
    ).toBe('11 Nov – 12 Nov')
  })

  it('tanpa tanggal jemput → dari waktu resi terbit', () => {
    expect(
      estimateArrivalForOrder({ date: '2026-11-01T03:00:00.000Z', shipmentBookedAt: SABTU_SORE, deliveryEstimate: '1 hari' }),
    ).toBe('8 Nov')
  })

  it('pesanan lama tanpa resi & estimasi → tanggal pesanan + 2–4 hari', () => {
    expect(estimateArrivalForOrder({ date: SABTU_SORE })).toBe('9 Nov – 11 Nov')
  })
})

describe('isArrivalOverdue', () => {
  // Dijemput 9 Nov, estimasi 2-3 hari → hari terakhir 12 Nov (WIB)
  const order = { date: '2026-11-07T09:00:00.000Z', pickupDate: '2026-11-09', deliveryEstimate: '2-3 hari' }

  it('hari terakhir estimasi belum dihitung lewat (23.59 WIB)', () => {
    expect(isArrivalOverdue(order, new Date('2026-11-12T16:59:00.000Z'))).toBe(false)
  })

  it('lewat begitu masuk hari berikutnya (00.00 WIB)', () => {
    expect(isArrivalOverdue(order, new Date('2026-11-12T17:00:00.000Z'))).toBe(true)
  })

  it('tanggal tak terbaca → tidak dianggap lewat', () => {
    expect(isArrivalOverdue({ date: 'bukan-tanggal' }, new Date('2026-12-08T00:00:00.000Z'))).toBe(false)
  })
})
