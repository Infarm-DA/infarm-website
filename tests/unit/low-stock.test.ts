// tests/unit/low-stock.test.ts
// Ambang "stok menipis" berbasis PERSEN dari stok terakhir diisi, per gudang (src/lib/low-stock.ts).
//
// Yang MAHAL kalau salah: patokan 100% salah dipilih (pengembalian stok karena pembatalan atau
// koreksi turun dianggap "diisi"), atau batas persennya meleset satu sehingga gudang terlambat
// diberi tahu.

import { describe, expect, it } from 'vitest'
import {
  baselinesFromMutations,
  isLowStock,
  parseLowStockPercent,
  sortLowStockCells,
  stockCellKey,
  stockPercentOf,
  type LowStockCell,
  type RestockMutation,
} from '@/lib/low-stock'

describe('isLowStock', () => {
  it('menipis bila stok di bawah persen patokan, tepat di batas belum', () => {
    expect(isLowStock(19, 100, 20)).toBe(true)
    expect(isLowStock(20, 100, 20)).toBe(false)
  })

  it('patokan tak habis dibagi tetap dibandingkan tanpa pembulatan', () => {
    // 20% dari 7 = 1,4 → stok 1 menipis, stok 2 belum
    expect(isLowStock(1, 7, 20)).toBe(true)
    expect(isLowStock(2, 7, 20)).toBe(false)
  })

  it('stok 0 ikut menipis (habis di gudang itu)', () => {
    expect(isLowStock(0, 50, 20)).toBe(true)
  })

  it('tanpa patokan tak pernah menipis', () => {
    expect(isLowStock(0, null, 20)).toBe(false)
    expect(isLowStock(3, 0, 20)).toBe(false)
  })
})

describe('parseLowStockPercent', () => {
  it('menerima 1–99, membulatkan ke bawah, menolak sisanya', () => {
    expect(parseLowStockPercent('20')).toBe(20)
    expect(parseLowStockPercent(35.9)).toBe(35)
    expect(parseLowStockPercent(0)).toBeNull()
    expect(parseLowStockPercent(100)).toBeNull()
    expect(parseLowStockPercent(null)).toBeNull()
    expect(parseLowStockPercent('abc')).toBeNull()
  })
})

describe('stockPercentOf', () => {
  it('persen sisa dibulatkan ke bawah; null tanpa patokan', () => {
    expect(stockPercentOf(8, 50)).toBe(16)
    expect(stockPercentOf(1, 3)).toBe(33)
    expect(stockPercentOf(5, null)).toBeNull()
  })
})

describe('baselinesFromMutations', () => {
  const base = { productId: 'p1', variantId: null, warehouseId: 'w1' }
  const m = (over: Partial<RestockMutation>): RestockMutation => ({
    ...base,
    stokBefore: 0,
    stokAfter: 0,
    reason: 'manual_update',
    createdAt: '2026-10-01T00:00:00Z',
    ...over,
  })

  it('pengisian TERBARU per sel menang', () => {
    const map = baselinesFromMutations([
      m({ stokBefore: 5, stokAfter: 100, createdAt: '2026-10-01T00:00:00Z' }),
      m({ stokBefore: 10, stokAfter: 60, createdAt: '2026-10-10T00:00:00Z' }),
    ])
    expect(map.get(stockCellKey('p1', null, 'w1'))?.baseline).toBe(60)
  })

  it('pembatalan, penurunan manual, dan pesanan tak dihitung pengisian', () => {
    const map = baselinesFromMutations([
      m({ stokBefore: 5, stokAfter: 80, createdAt: '2026-10-01T00:00:00Z' }),
      m({ reason: 'order_cancelled', stokBefore: 3, stokAfter: 5, createdAt: '2026-10-05T00:00:00Z' }),
      m({ stokBefore: 40, stokAfter: 30, createdAt: '2026-10-06T00:00:00Z' }),
      m({ reason: 'order', stokBefore: 30, stokAfter: 29, createdAt: '2026-10-07T00:00:00Z' }),
    ])
    expect(map.get(stockCellKey('p1', null, 'w1'))?.baseline).toBe(80)
  })

  it('stok awal dari form produk dihitung pengisian; gudang & varian dipisah', () => {
    const map = baselinesFromMutations([
      m({ reason: 'product_form', stokAfter: 40 }),
      m({ warehouseId: 'w2', stokAfter: 15 }),
      m({ variantId: 'v1', stokAfter: 9 }),
    ])
    expect(map.get(stockCellKey('p1', null, 'w1'))?.baseline).toBe(40)
    expect(map.get(stockCellKey('p1', null, 'w2'))?.baseline).toBe(15)
    expect(map.get(stockCellKey('p1', 'v1', 'w1'))?.baseline).toBe(9)
  })
})

describe('sortLowStockCells', () => {
  it('persen sisa terkecil dulu, lalu stok terkecil', () => {
    const cell = (productName: string, stok: number, percentLeft: number): LowStockCell => ({
      productId: productName,
      variantId: null,
      warehouseId: 'w1',
      productName,
      variantName: null,
      sku: 'SKU',
      warehouseName: 'Gudang',
      stok,
      baseline: 100,
      percentLeft,
    })
    const sorted = sortLowStockCells([cell('B', 10, 10), cell('A', 0, 0), cell('C', 5, 10)])
    expect(sorted.map((c) => c.productName)).toEqual(['A', 'C', 'B'])
  })
})
