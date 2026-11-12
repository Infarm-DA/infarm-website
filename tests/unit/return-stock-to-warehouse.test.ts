// tests/unit/return-stock-to-warehouse.test.ts
// returnStockToWarehouse ASLI: sel yang GAGAL ditulis dilaporkan ke pemanggil (audit U4), sedangkan
// sel yang memang tak ada (produk tak pernah disimpan di gudang itu) bukan kegagalan.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { hasilPerProduk } = vi.hoisted(() => ({
  hasilPerProduk: new Map<string, 'ADJUSTED' | 'NO_ROW' | 'ERROR'>(),
}))

vi.mock('@/lib/mock-db/warehouses', () => ({
  adjustWarehouseStockResult: async (input: { productId: string }) =>
    hasilPerProduk.get(input.productId) ?? 'ADJUSTED',
  getDefaultWarehouseRow: async () => ({ id: 'wh-default', nama: 'Default', isDefault: true, isActive: true }),
  getWarehouseById: vi.fn(),
  readStockRows: vi.fn(),
  readWarehouses: vi.fn(),
  setWarehouseStock: vi.fn(),
}))
vi.mock('@/lib/mock-db/settings', () => ({ getSetting: vi.fn(), setSetting: vi.fn(), WAREHOUSE_MODE_KEY: 'k' }))
vi.mock('@/lib/mock-db/paket', () => ({ expandRequirementsWithPaket: vi.fn() }))

beforeEach(() => hasilPerProduk.clear())

describe('returnStockToWarehouse', () => {
  it('hanya sel ERROR yang dilaporkan gagal; NO_ROW bukan kegagalan', async () => {
    const { returnStockToWarehouse } = await import('@/lib/warehouse')
    hasilPerProduk.set('GAGAL', 'ERROR')
    hasilPerProduk.set('TAK-ADA', 'NO_ROW')

    const gagal = await returnStockToWarehouse(
      [
        { productId: 'OK', quantity: 1 },
        { productId: 'GAGAL', quantity: 2 },
        { productId: 'TAK-ADA', quantity: 3 },
      ],
      'wh-1',
    )

    expect(gagal).toEqual([{ productId: 'GAGAL', quantity: 2 }])
  })

  it('baris kembar dijumlahkan sebelum ditulis, jadi kegagalannya juga utuh', async () => {
    const { returnStockToWarehouse } = await import('@/lib/warehouse')
    hasilPerProduk.set('GAGAL', 'ERROR')

    const gagal = await returnStockToWarehouse(
      [
        { productId: 'GAGAL', quantity: 1 },
        { productId: 'GAGAL', quantity: 1 },
      ],
      'wh-1',
    )

    expect(gagal).toEqual([{ productId: 'GAGAL', quantity: 2 }])
  })
})
