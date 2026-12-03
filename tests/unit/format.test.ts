// tests/unit/format.test.ts
// Format uang & tanggal satu sumber (lib/format.ts). Keputusan pemilik 16 Nov 2026: "Rp12.000"
// tanpa spasi di toko dan OMS; tanggal selalu WIB.

import { describe, expect, it } from 'vitest'
import { formatDate, formatDateTime, formatRupiah } from '@/lib/format'

describe('formatRupiah', () => {
  it('tanpa spasi, titik ribuan', () => {
    expect(formatRupiah(12000)).toBe('Rp12.000')
    expect(formatRupiah(1250000)).toBe('Rp1.250.000')
    expect(formatRupiah(0)).toBe('Rp0')
  })

  it('negatif: tanda di depan Rp', () => {
    expect(formatRupiah(-5000)).toBe('-Rp5.000')
  })
})

describe('formatDate / formatDateTime (WIB)', () => {
  // 07.16 UTC = 14.16 WIB; 17.30 UTC tanggal 13 = 00.30 WIB tanggal 14.
  it('jam dikonversi ke WIB', () => {
    expect(formatDateTime('2026-11-13T07:16:52Z')).toBe('13 Nov 2026, 14.16')
  })

  it('pergantian hari mengikuti WIB, bukan UTC', () => {
    expect(formatDate('2026-11-13T17:30:00Z')).toBe('14 Nov 2026')
  })

  it('nilai kosong atau tak terbaca → fallback', () => {
    expect(formatDate(null)).toBe('-')
    expect(formatDateTime('bukan tanggal', '—')).toBe('—')
    expect(formatDateTime(undefined, '')).toBe('')
  })
})
