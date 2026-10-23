import { describe, expect, it } from 'vitest'
import { aggregateStockRows, productStockFrom, zeroInactiveWarehouseRows } from '@/lib/warehouse'

const UTAMA = 'gudang-utama'
const JAKARTA = 'gudang-jakarta'

// Kasus nyata 15 Okt 2026: INF-SM-045, 3 varian × 100 di Gudang Utama, products.stock lama = 120.
const polybag = [
  { productId: 'polybag', variantId: 'v-10x15', warehouseId: UTAMA, stok: 100 },
  { productId: 'polybag', variantId: 'v-20x20', warehouseId: UTAMA, stok: 100 },
  { productId: 'polybag', variantId: 'v-15x15', warehouseId: UTAMA, stok: 100 },
  { productId: 'polybag', variantId: 'v-15x15', warehouseId: JAKARTA, stok: 0 },
]
const benih = [
  { productId: 'benih', variantId: null, warehouseId: UTAMA, stok: 7 },
  { productId: 'benih', variantId: null, warehouseId: JAKARTA, stok: 3 },
]

describe('aggregateStockRows + productStockFrom', () => {
  it('produk bervarian → total stok semua varian di semua gudang', () => {
    const maps = aggregateStockRows(polybag)
    expect(productStockFrom(maps, 'polybag')).toBe(300)
    expect(maps.byVariant.get('v-15x15')).toBe(100)
  })

  it('produk tanpa varian → jumlah baris tanpa varian, seperti sebelumnya', () => {
    expect(productStockFrom(aggregateStockRows(benih), 'benih')).toBe(10)
  })

  it('produk tanpa baris gudang → undefined (pemanggil jatuh ke products.stock)', () => {
    expect(productStockFrom(aggregateStockRows(benih), 'tidak-ada')).toBeUndefined()
  })

  it('baris tanpa varian sisa masa lalu tidak menimpa total varian', () => {
    const rows = [...polybag, { productId: 'polybag', variantId: null, warehouseId: UTAMA, stok: 120 }]
    expect(productStockFrom(aggregateStockRows(rows), 'polybag')).toBe(300)
  })

  it('gudang spesifik → hanya baris gudang itu', () => {
    const maps = aggregateStockRows([...polybag, ...benih], JAKARTA)
    expect(productStockFrom(maps, 'polybag')).toBe(0)
    expect(productStockFrom(maps, 'benih')).toBe(3)
  })
})

describe('zeroInactiveWarehouseRows (gudang nonaktif tak dihitung)', () => {
  // Kasus nyata 20 Okt 2026: Gudang Jakarta dinonaktifkan tapi masih menyimpan 780 Paket Cabe.
  const cabe = [
    { productId: 'cabe', variantId: null, warehouseId: UTAMA, stok: 69 },
    { productId: 'cabe', variantId: null, warehouseId: JAKARTA, stok: 780 },
  ]

  it('stok gudang nonaktif tidak ikut dijumlahkan', () => {
    const maps = aggregateStockRows(zeroInactiveWarehouseRows(cabe, new Set([JAKARTA])))
    expect(productStockFrom(maps, 'cabe')).toBe(69)
  })

  it('produk yang stoknya hanya di gudang nonaktif terbaca 0, bukan "tanpa baris"', () => {
    const onlyJakarta = [{ productId: 'x', variantId: null, warehouseId: JAKARTA, stok: 9 }]
    expect(productStockFrom(aggregateStockRows(zeroInactiveWarehouseRows(onlyJakarta, new Set([JAKARTA]))), 'x')).toBe(0)
  })

  it('varian di gudang nonaktif ikut dinolkan', () => {
    const maps = aggregateStockRows(zeroInactiveWarehouseRows(polybag, new Set([UTAMA])))
    expect(productStockFrom(maps, 'polybag')).toBe(0)
  })

  it('tanpa gudang nonaktif → tak ada yang berubah, input tidak dimutasi', () => {
    const out = zeroInactiveWarehouseRows(cabe, new Set())
    expect(out).toEqual(cabe)
    zeroInactiveWarehouseRows(cabe, new Set([JAKARTA]))
    expect(cabe[1].stok).toBe(780)
  })
})
