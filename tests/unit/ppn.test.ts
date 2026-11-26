// tests/unit/ppn.test.ts
// Hitungan PPN ekspor tim FAT: harga di toko SUDAH termasuk PPN 11%, jadi PPN = harga × 11/111.
// Yang MAHAL kalau salah: laporan pajak — DPP + PPN harus selalu persis sama dengan harga, dan
// diskon pesanan yang dibagi ke baris harus berjumlah persis sama dengan diskonnya.

import { describe, expect, it } from 'vitest'
import { alokasikanDiskon, pecahPpn } from '@/lib/ppn'

describe('pecahPpn', () => {
  it('contoh catatan FAT dan contoh pemilik', () => {
    expect(pecahPpn(7000)).toEqual({ dpp: 6306, ppn: 694 })
    expect(pecahPpn(11000)).toEqual({ dpp: 9910, ppn: 1090 })
    expect(pecahPpn(12000)).toEqual({ dpp: 10811, ppn: 1189 })
    expect(pecahPpn(11100)).toEqual({ dpp: 10000, ppn: 1100 })
  })

  it('DPP + PPN selalu = harga', () => {
    for (const h of [1, 99, 1234, 45678, 999999]) {
      const { dpp, ppn } = pecahPpn(h)
      expect(dpp + ppn).toBe(h)
    }
  })

  it('0, negatif, atau bukan angka → nol', () => {
    expect(pecahPpn(0)).toEqual({ dpp: 0, ppn: 0 })
    expect(pecahPpn(-5)).toEqual({ dpp: 0, ppn: 0 })
    expect(pecahPpn(Number.NaN)).toEqual({ dpp: 0, ppn: 0 })
  })
})

describe('alokasikanDiskon', () => {
  it('proporsional, jumlah persis sama dengan diskon', () => {
    expect(alokasikanDiskon([11000, 11000], 5000)).toEqual([2500, 2500])
    const bagian = alokasikanDiskon([10000, 10000, 10000], 1000)
    expect(bagian.reduce((a, b) => a + b, 0)).toBe(1000)
    expect(bagian).toEqual([334, 333, 333])
  })

  it('baris bernilai 0 (hadiah promo) tak menerima diskon', () => {
    expect(alokasikanDiskon([20000, 0], 5000)).toEqual([5000, 0])
  })

  it('diskon tak pernah melebihi total nilai baris; tanpa diskon → nol semua', () => {
    expect(alokasikanDiskon([1000], 5000)).toEqual([1000])
    expect(alokasikanDiskon([1000, 2000], 0)).toEqual([0, 0])
  })
})
