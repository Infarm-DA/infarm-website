// tests/unit/promo-performance.test.ts
// Angka "Performa Promo". Yang mahal kalau salah: omzet pesanan berpromo ganda terhitung dua kali di
// ringkasan, pembeli lama terbaca "baru" hanya karena pesanan pertamanya di luar periode, atau promo
// yang belum pernah dipakai hilang dari daftar.

import { describe, expect, it } from 'vitest'
import { aggregatePromoPerformance, type PromoDefinition, type PromoSaleOrder } from '@/lib/promo-performance'

const ONGKIR: PromoDefinition = { id: 'ongkir', name: 'Gratis Ongkir', type: 'free_shipping', isActive: true }
const DISKON: PromoDefinition = { id: 'diskon', name: 'Diskon 10rb', type: 'discount_nominal', isActive: true }
const SEPI: PromoDefinition = { id: 'sepi', name: 'Promo Sepi', type: 'free_product', isActive: false }

const o = (
  orderId: string,
  email: string | null,
  createdAt: string,
  omzet: number,
  promos: PromoSaleOrder['promos'] = [],
): PromoSaleOrder => ({ orderId, email, createdAt, omzet, promos })

const orders: PromoSaleOrder[] = [
  // Pembeli lama: pesanan pertama 1 Sep (di luar periode), lalu pakai promo 10 Okt.
  o('A1', 'lama@x.id', '2026-09-01T03:00:00Z', 50000),
  o('A2', ' LAMA@x.id ', '2026-10-10T03:00:00Z', 200000, [{ id: 'ongkir', name: 'Gratis Ongkir', type: 'free_shipping', value: 18000 }]),
  // Pembeli baru: pesanan pertamanya memakai dua promo sekaligus.
  o('B1', 'baru@x.id', '2026-10-12T03:00:00Z', 160000, [
    { id: 'ongkir', name: 'Gratis Ongkir', type: 'free_shipping', value: 22000 },
    { id: 'diskon', name: 'Diskon 10rb', type: 'discount_nominal', value: 10000 },
  ]),
  // Tanpa promo di periode.
  o('C1', 'c@x.id', '2026-10-13T03:00:00Z', 40000),
  // Promo yang sudah dihapus.
  o('D1', 'd@x.id', '2026-10-14T03:00:00Z', 90000, [{ id: 'hapus', name: 'Promo Lama', type: 'discount_percent', value: 9000 }]),
]

const hasil = aggregatePromoPerformance({
  orders,
  promos: [ONGKIR, DISKON, SEPI],
  range: { dari: '2026-10-01', sampai: '2026-10-31' },
})
const by = (id: string) => hasil.promos.find((p) => p.promoId === id)!

describe('aggregatePromoPerformance', () => {
  it('pesanan, omzet, biaya, rasio, rata-rata per promo', () => {
    expect(by('ongkir')).toMatchObject({
      pesanan: 2,
      omzet: 360000,
      biaya: 40000,
      rasioBiaya: 11.1,
      rataBelanja: 180000,
      terakhirDipakai: '2026-10-12T03:00:00Z',
    })
    expect(by('diskon')).toMatchObject({ pesanan: 1, omzet: 160000, biaya: 10000 })
  })

  it('pembeli baru dihitung dari riwayat sepanjang masa, email tanpa beda huruf/spasi', () => {
    expect(by('ongkir').pembeliBaru).toBe(1) // B1 baru; A2 bukan, walau A1 di luar periode
    expect(by('diskon').pembeliBaru).toBe(1)
  })

  it('ringkasan memakai pesanan unik; biaya dijumlahkan', () => {
    expect(hasil.pesananDenganPromo).toBe(3) // A2, B1, D1 — B1 tidak dihitung dua kali
    expect(hasil.totalBiaya).toBe(18000 + 22000 + 10000 + 9000)
    expect(hasil.pesananTanpaPromo).toBe(1) // C1 saja; A1 di luar periode
    expect(hasil.rataBelanjaTanpaPromo).toBe(40000)
  })

  it('promo tanpa pemakaian tetap tampil; promo terhapus tampil karena dipakai', () => {
    expect(by('sepi')).toMatchObject({ pesanan: 0, rasioBiaya: null, rataBelanja: null, isActive: false })
    expect(by('hapus')).toMatchObject({ name: 'Promo Lama', exists: false, pesanan: 1 })
    expect(hasil.promos.map((p) => p.promoId)).toEqual(['ongkir', 'diskon', 'hapus', 'sepi'])
  })

  it('tanpa periode = semua pesanan', () => {
    const semua = aggregatePromoPerformance({ orders, promos: [ONGKIR] })
    expect(semua.pesananTanpaPromo).toBe(2)
  })
})
