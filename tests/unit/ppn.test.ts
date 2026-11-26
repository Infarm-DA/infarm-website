// tests/unit/ppn.test.ts
// Hitungan PPN ekspor tim FAT: harga di toko SUDAH termasuk PPN, rumus FAT = (harga ÷ 1,11) × 11%.
// Yang MAHAL kalau salah: laporan pajak — dan diskon pesanan yang dibagi ke baris harus berjumlah
// persis sama dengan diskonnya.

import { describe, expect, it } from 'vitest'
import { alokasikanDiskon, hitungPpn } from '@/lib/ppn'

describe('hitungPpn', () => {
  it('contoh catatan FAT dan contoh pemilik', () => {
    expect(hitungPpn(7000)).toBe(694) // (7.000 ÷ 1,11) × 11% = 693,69
    expect(hitungPpn(11000)).toBe(1090)
    expect(hitungPpn(12000)).toBe(1189)
    expect(hitungPpn(11100)).toBe(1100)
  })

  it('sama dengan rumus FAT (harga ÷ 1,11) × 11%, dibulatkan', () => {
    for (const h of [1, 99, 1234, 7000, 45678, 999999]) {
      expect(hitungPpn(h)).toBe(Math.round((h / 1.11) * 0.11))
    }
  })

  it('0, negatif, atau bukan angka → 0', () => {
    expect(hitungPpn(0)).toBe(0)
    expect(hitungPpn(-5)).toBe(0)
    expect(hitungPpn(Number.NaN)).toBe(0)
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
