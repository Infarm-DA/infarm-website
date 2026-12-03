// tests/unit/mask.test.ts
// Penyamaran data pembeli di halaman publik /track (dan OMS peran staff).
// maskStreet WAJIB mempertahankan spasi: alamat yang menjadi satu deretan bintang tanpa spasi tak
// bisa dibungkus dan melebarkan /track melewati layar ponsel (bug 3 Des 2026).

import { describe, expect, it } from 'vitest'
import { maskPhone, maskStreet } from '@/lib/mask'

describe('maskStreet', () => {
  const ALAMAT = 'Jl Raya Sambikerep Gang Lontar Satoman No 47 RT 02 RW 05 dekat masjid putih'

  it('tengah tersamar, awal 5 & akhir 2 karakter tetap', () => {
    const m = maskStreet(ALAMAT)
    expect(m.startsWith('Jl Ra')).toBe(true)
    expect(m.endsWith('ih')).toBe(true)
    expect(m).not.toMatch(/Sambikerep|Lontar|47|masjid/)
    expect(m).toHaveLength(ALAMAT.length)
  })

  it('spasi dipertahankan — tak ada deretan bintang sepanjang alamat', () => {
    const m = maskStreet(ALAMAT)
    const terpanjang = Math.max(...m.split(' ').map((w) => w.length))
    expect(terpanjang).toBeLessThanOrEqual(12)
  })

  it('alamat pendek & kosong', () => {
    expect(maskStreet('')).toBe('')
    expect(maskStreet('Jl A')).toMatch(/^\*+$/)
  })
})

describe('maskPhone', () => {
  it('0812****7890', () => {
    expect(maskPhone('081234567890')).toBe('0812****7890')
  })
})
