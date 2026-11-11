// tests/unit/stock-audit-produk-dobel.test.ts
// Riwayat mutasi stok untuk produk yang muncul di DUA baris pesanan (paket + satuan, atau dua
// paket yang berbagi isi).
//
// Kasus nyata 24 Sep 2026 (INV-20260924-7Z7GZ5VQ): stok 100, produk dipesan 2 baris (1 + 1).
// Dulu tercatat dua baris riwayat 99→97 dan 98→97 — keduanya dihitung mundur dari stok AKHIR yang
// sama, jadi angka "sebelum" bohong. Yang benar: satu sel stok = satu baris riwayat, 100→98.
// Perbaikannya ikut PR #117 (mergeRequirements di recordOrderStockChanges); test ini menjaganya.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StockMutationInput } from '@/lib/mock-db/stock-mutations'

// Stok di gudang SETELAH pesanan memotongnya (yang dibaca recordOrderStockChanges).
const stokGudang = { rows: [] as { productId: string; variantId: string | null; stok: number }[] }
const tercatat: StockMutationInput[][] = []

vi.mock('@/lib/mock-db/products', () => ({
  getProductById: async (id: string) => ({ id, name: `Produk ${id}` }),
}))
vi.mock('@/lib/mock-db/variants', () => ({ getVariantsByIds: async () => new Map() }))
vi.mock('@/lib/mock-db/warehouses', () => ({
  getWarehouseById: async (id: string) => ({ id, nama: 'WH Surabaya' }),
  getDefaultWarehouseRow: async () => ({ id: 'wh-1', nama: 'WH Surabaya' }),
  readStockRows: async () => stokGudang.rows,
}))
vi.mock('@/lib/mock-db/stock-mutations', () => ({
  logStockMutations: async (inputs: StockMutationInput[]) => {
    tercatat.push(inputs)
  },
}))
vi.mock('@/lib/oms-guard', () => ({ getAdminIdentity: async () => null }))
vi.mock('@/lib/mock-db/settings', () => ({
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  WAREHOUSE_MODE_KEY: 'warehouse_mode',
}))
vi.mock('@/lib/mock-db/paket', () => ({ expandRequirementsWithPaket: vi.fn() }))

describe('recordOrderStockChanges — produk dobel dalam satu pesanan', () => {
  beforeEach(() => {
    tercatat.length = 0
  })

  it('pesanan masuk: dua baris produk yang sama dicatat SATU baris 100→98', async () => {
    const { recordOrderStockChanges } = await import('@/lib/stock-audit')
    stokGudang.rows = [{ productId: 'P1', variantId: null, stok: 98 }]

    await recordOrderStockChanges({
      items: [
        { productId: 'P1', quantity: 1 },
        { productId: 'P1', quantity: 1 },
      ],
      warehouseId: 'wh-1',
      orderInvoice: 'INV-UJI',
      direction: 'out',
    })

    expect(tercatat).toHaveLength(1)
    expect(tercatat[0]).toHaveLength(1)
    expect(tercatat[0][0]).toMatchObject({ productId: 'P1', stokBefore: 100, stokAfter: 98, reason: 'order' })
  })

  it('paket + satuan berbagi isi: isi paket dijumlahkan dengan baris satuannya', async () => {
    const { recordOrderStockChanges } = await import('@/lib/stock-audit')
    // Paket berisi 2× P1, ditambah 1× P1 satuan → stok P1 turun 3.
    stokGudang.rows = [{ productId: 'P1', variantId: null, stok: 97 }]

    await recordOrderStockChanges({
      items: [
        { productId: 'PKT-1', quantity: 1, komponenPaket: [{ productId: 'P1', quantity: 2 }] },
        { productId: 'P1', quantity: 1 },
      ],
      warehouseId: 'wh-1',
      direction: 'out',
    })

    expect(tercatat[0]).toHaveLength(1)
    expect(tercatat[0][0]).toMatchObject({ productId: 'P1', stokBefore: 100, stokAfter: 97 })
  })

  it('pembatalan: stok kembali dicatat satu baris 98→100', async () => {
    const { recordOrderStockChanges } = await import('@/lib/stock-audit')
    stokGudang.rows = [{ productId: 'P1', variantId: null, stok: 100 }]

    await recordOrderStockChanges({
      items: [
        { productId: 'P1', quantity: 1 },
        { productId: 'P1', quantity: 1 },
      ],
      warehouseId: 'wh-1',
      direction: 'in',
    })

    expect(tercatat[0]).toHaveLength(1)
    expect(tercatat[0][0]).toMatchObject({ stokBefore: 98, stokAfter: 100, reason: 'order_cancelled' })
  })
})
