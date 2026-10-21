// tests/unit/combo-performance.test.ts
// Angka "Performa Paket" untuk tim sales. Yang mahal kalau salah: paket terjual dihitung per
// pesanan (3 paket dalam satu pesanan terbaca 1 — bug lama yang diperbaiki di sini), paket yang tak
// laku hilang dari daftar, atau paket yang sudah diedit/dihapus membuat hitungannya kacau.

import { describe, expect, it } from 'vitest'
import {
  aggregateComboPerformance,
  countPaket,
  type ComboDefinition,
  type ComboSaleRow,
} from '@/lib/combo-performance'

const PAKET_A: ComboDefinition = {
  id: 'A',
  name: 'Paket Cabe',
  isActive: true,
  items: [
    { productId: 'pupuk', name: 'Pupuk Cabe', quantity: 1 },
    { productId: 'benih', name: 'Benih Cabe', quantity: 2 },
  ],
}
const PAKET_B: ComboDefinition = {
  id: 'B',
  name: 'Paket Tomat',
  isActive: false,
  items: [{ productId: 'pupuk', name: 'Pupuk Cabe', quantity: 1 }, { productId: 'pot', name: 'Pot', quantity: 1 }],
}

const row = (comboId: string, orderId: string, productId: string, quantity: number, price: number, orderDate = '2026-10-10T03:00:00Z'): ComboSaleRow => ({
  comboId,
  orderId,
  productId,
  quantity,
  price,
  orderDate,
})

describe('countPaket', () => {
  it('menghitung jumlah paket dari isi paket, bukan jumlah pesanan', () => {
    expect(countPaket([{ productId: 'pupuk', quantity: 3 }, { productId: 'benih', quantity: 6 }], PAKET_A)).toBe(3)
    expect(countPaket([{ productId: 'pupuk', quantity: 1 }, { productId: 'benih', quantity: 2 }], PAKET_A)).toBe(1)
  })

  it('isi paket sudah berubah / paket terhapus: jatuh ke FPB kuantitas', () => {
    expect(countPaket([{ productId: 'pupuk', quantity: 2 }, { productId: 'x', quantity: 2 }], PAKET_A)).toBe(2)
    expect(countPaket([{ productId: 'pupuk', quantity: 4 }, { productId: 'benih', quantity: 6 }])).toBe(2)
    expect(countPaket([{ productId: 'pupuk', quantity: 1 }, { productId: 'benih', quantity: 3 }])).toBe(1)
  })
})

describe('aggregateComboPerformance', () => {
  const rows = [
    // Pesanan 1: 3 paket A sekaligus
    row('A', 'o1', 'pupuk', 3, 30000),
    row('A', 'o1', 'benih', 6, 5000),
    // Pesanan 2: 1 paket A
    row('A', 'o2', 'pupuk', 1, 30000, '2026-10-15T03:00:00Z'),
    row('A', 'o2', 'benih', 2, 5000, '2026-10-15T03:00:00Z'),
    // Paket terhapus Z, 1 paket
    row('Z', 'o3', 'pupuk', 1, 28000),
    row('Z', 'o3', 'lama', 1, 10000),
  ]
  const hasil = aggregateComboPerformance({
    rows,
    combos: [PAKET_A, PAKET_B],
    satuanUnits: new Map([['pupuk', 12]]),
    productNames: new Map([['lama', 'Produk Lama']]),
  })
  const a = hasil.find((p) => p.comboId === 'A')!

  it('paket terjual per jumlah paket; pesanan dihitung terpisah', () => {
    expect(a.paketTerjual).toBe(4)
    expect(a.pesanan).toBe(2)
    expect(a.omzet).toBe(4 * 30000 + 8 * 5000)
    expect(a.terakhirTerjual).toBe('2026-10-15T03:00:00Z')
  })

  it('porsi produk lewat paket vs satuan', () => {
    expect(a.produk).toEqual([
      { productId: 'pupuk', name: 'Pupuk Cabe', viaCombo: 4, satuan: 12, porsiCombo: 25 },
      { productId: 'benih', name: 'Benih Cabe', viaCombo: 8, satuan: 0, porsiCombo: 100 },
    ])
  })

  it('paket tanpa penjualan tetap muncul; paket terhapus muncul karena punya penjualan', () => {
    expect(hasil.map((p) => p.comboId)).toEqual(['A', 'Z', 'B'])
    const b = hasil.find((p) => p.comboId === 'B')!
    expect(b).toMatchObject({ paketTerjual: 0, pesanan: 0, omzet: 0, terakhirTerjual: null, isActive: false })
    const z = hasil.find((p) => p.comboId === 'Z')!
    expect(z).toMatchObject({ name: 'Paket terhapus', exists: false, paketTerjual: 1 })
    expect(z.produk.find((p) => p.productId === 'lama')?.name).toBe('Produk Lama')
  })
})
