// tests/unit/order-item-name-snapshot.test.ts
// Fase 2 audit DB: riwayat pesanan memakai POTRET nama produk/varian saat beli
// (order_items.product_name/variant_name), bukan nama produk yang berlaku sekarang. Database yang
// belum menjalankan migration-nya (kolom tak ada → 42703) tetap terbaca dengan nama terkini.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const ORDER_UUID = '11111111-1111-4111-8111-111111111111'
const PRODUCT_UUID = '22222222-2222-4222-8222-222222222222'
const VARIANT_UUID = '33333333-3333-4333-8333-333333333333'

const state = { snapshotColumnsExist: true, itemSelects: [] as string[] }

vi.mock('@/lib/mock-db/warehouses', () => ({ readWarehouses: async () => [] }))
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let columns = ''
      const builder = {
        select: (c: string) => {
          columns = c
          if (table === 'order_items') state.itemSelects.push(c)
          return builder
        },
        eq: () => builder,
        in: () => builder,
        maybeSingle: async () => ({
          data: { id: ORDER_UUID, nomor_invoice: 'INV-1', order_status: 'PENDING', status_pembayaran: 'PENDING', jumlah_total: 1000 },
          error: null,
        }),
        then: (resolve: (v: unknown) => void) => {
          if (table === 'order_items') {
            if (columns.includes('product_name') && !state.snapshotColumnsExist) {
              return resolve({ data: null, error: { code: '42703', message: 'column does not exist' } })
            }
            const row: Record<string, unknown> = {
              order_id: ORDER_UUID,
              product_id: PRODUCT_UUID,
              variant_id: VARIANT_UUID,
              quantity: 1,
              price_at_purchase: 1000,
            }
            if (columns.includes('product_name')) {
              row.product_name = 'Pupuk Lama'
              row.variant_name = '1 Liter'
            }
            return resolve({ data: [row], error: null })
          }
          if (table === 'products') {
            return resolve({ data: [{ id: PRODUCT_UUID, name: 'Pupuk Baru', image_url: null, sku: 'PPK' }], error: null })
          }
          if (table === 'product_variants') {
            return resolve({ data: [{ id: VARIANT_UUID, nama_varian: '1 L (baru)', sku: 'PPK-1' }], error: null })
          }
          return resolve({ data: [], error: null })
        },
      }
      return builder
    },
  }),
}))

describe('nama item pesanan', () => {
  beforeEach(() => {
    state.itemSelects = []
  })

  it('memakai potret nama saat beli, bukan nama produk terkini', async () => {
    state.snapshotColumnsExist = true
    const { getOrderByOrderId } = await import('@/lib/mock-db/orders')
    const order = await getOrderByOrderId('INV-1')
    expect(order?.items[0].name).toBe('Pupuk Lama')
    expect(order?.items[0].variantName).toBe('1 Liter')
  })

  it('kolom potret belum di-migrate → jatuh ke nama terkini, item tetap terbaca', async () => {
    state.snapshotColumnsExist = false
    const { getOrderByOrderId } = await import('@/lib/mock-db/orders')
    const order = await getOrderByOrderId('INV-1')
    expect(order?.items).toHaveLength(1)
    expect(order?.items[0].name).toBe('Pupuk Baru')
    expect(order?.items[0].variantName).toBe('1 L (baru)')
    expect(state.itemSelects.length).toBeGreaterThan(1)
  })
})
