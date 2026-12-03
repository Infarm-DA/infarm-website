// tests/unit/order-create-pricing.test.ts
// Aturan murni POST /api/orders/create: bentuk payload, harga per baris (paket, varian, satuan),
// dan pemilihan hadiah promo. Dulu tertanam di route dan hanya teruji lewat e2e checkout.

import { describe, expect, it } from 'vitest'
import { isValidPayload, logistikDariBody, teksAlamat } from '@/lib/order-create-payload'
import { pickFreeProducts, priceOrderLines, type PriceOrderInput } from '@/lib/order-create-pricing'
import type { OrderItem } from '@/types/order'
import type { StoredProduct } from '@/types/product'
import type { ProductVariant } from '@/types/variant'
import type { ProductCombo } from '@/types/combo'
import type { Promotion } from '@/types/promotion'

// === Data contoh ===

function produk(id: string, extra: Partial<StoredProduct> = {}): StoredProduct {
  return { id, name: `Produk ${id}`, promoPrice: 10_000, stock: 50, ...extra } as StoredProduct
}

const katalog = new Map<string, StoredProduct>([
  ['a', produk('a')],
  ['b', produk('b', { promoPrice: 20_000 })],
  ['min', produk('min', { minOrderQty: 10 })],
  ['arsip', produk('arsip', { archived: true })],
  ['habis', produk('habis', { stock: 0 })],
])

const varian = new Map<string, ProductVariant>([
  ['v1', { id: 'v1', productId: 'b', name: '50 Biji', price: 25_000 } as ProductVariant],
])

const paketAB: ProductCombo = {
  id: 'c1',
  name: 'Paket AB',
  comboPrice: 25_000,
  isActive: true,
  createdAt: '2026-11-01T00:00:00Z',
  startAt: null,
  endAt: null,
  items: [
    { productId: 'a', name: 'A', unitPrice: 10_000, quantity: 1, isPrimary: true, dealPrice: 8_000 },
    { productId: 'b', name: 'B', unitPrice: 20_000, quantity: 1, isPrimary: false, dealPrice: 17_000 },
  ],
}

function baris(productId: string, quantity: number, extra: Partial<OrderItem> & { comboId?: string } = {}) {
  return { productId, name: '', quantity, price: 0, ...extra } as OrderItem
}

function harga(items: OrderItem[], combos: Partial<PriceOrderInput> = {}) {
  return priceOrderLines({
    items,
    products: katalog,
    variants: varian,
    claimedComboIds: [],
    claimedCombos: [],
    ...combos,
  })
}

// === Bentuk payload ===

describe('isValidPayload', () => {
  const sah = {
    customerName: 'Budi',
    customerEmail: 'b@contoh.id',
    customerPhone: '081234567890',
    totalAmount: 10_000,
    items: [{ productId: 'a', quantity: 1, price: 10_000 }],
    address: { shippingAddress: 'Jl. Mawar 1', destinationId: 'x' },
  }

  it('menerima payload lengkap', () => {
    expect(isValidPayload(sah)).toBe(true)
  })

  it('menolak nama kosong, item kosong, jumlah < 1, dan comboId bukan string', () => {
    expect(isValidPayload({ ...sah, customerName: '  ' })).toBe(false)
    expect(isValidPayload({ ...sah, items: [] })).toBe(false)
    expect(isValidPayload({ ...sah, items: [{ productId: 'a', quantity: 0, price: 1 }] })).toBe(false)
    expect(isValidPayload({ ...sah, items: [{ productId: 'a', quantity: 1, price: 1, comboId: 5 }] })).toBe(false)
    expect(isValidPayload({ ...sah, address: { shippingAddress: 'x', destinationId: '' } })).toBe(false)
  })
})

describe('teksAlamat & logistikDariBody', () => {
  it('memangkas teks dan membuang nilai bukan string', () => {
    expect(teksAlamat('  Gresik  ')).toBe('Gresik')
    expect(teksAlamat(5)).toBe('')
    expect(teksAlamat('x'.repeat(300))).toHaveLength(200)
  })

  it('logistik hanya diterima bila kurir & layanan sama-sama terisi', () => {
    expect(logistikDariBody({ courier: ' J&T ', service: 'REG' })).toEqual({ courier: 'J&T', service: 'REG' })
    expect(logistikDariBody({ courier: 'J&T', service: '  ' })).toBeUndefined()
    expect(logistikDariBody('J&T')).toBeUndefined()
  })
})

// === Harga per baris ===

describe('priceOrderLines', () => {
  it('memakai harga DB, bukan harga dari klien, dan menjumlahkan subtotal', () => {
    const r = harga([baris('a', 2, { price: 1 }), baris('b', 1, { variantId: 'v1', price: 1 })])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.subtotal).toBe(2 * 10_000 + 25_000)
    expect(r.value.pricedItems.map((i) => i.price)).toEqual([10_000, 25_000])
    expect(r.value.priceCheckLines.map((l) => [l.clientPrice, l.serverPrice])).toEqual([
      [1, 10_000],
      [1, 25_000],
    ])
  })

  it('baris paket dihargai alokasi paket dan membawa comboId', () => {
    const r = harga([baris('a', 2, { comboId: 'c1' }), baris('b', 2, { comboId: 'c1' })], {
      claimedComboIds: ['c1'],
      claimedCombos: [paketAB],
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.subtotal).toBe(2 * 25_000)
    expect(r.value.pricedItems.every((i) => i.comboId === 'c1')).toBe(true)
  })

  it('paket hilang/nonaktif ditolak sebagai "yang dipilih"; isi rusak ditolak dengan nama paket', () => {
    const lines = [baris('a', 1, { comboId: 'c1' }), baris('b', 1, { comboId: 'c1' })]
    expect(harga(lines, { claimedComboIds: ['c1'], claimedCombos: [null] })).toEqual({
      ok: false,
      rejection: { code: 'COMBO_INVALID', comboName: 'yang dipilih' },
    })
    expect(
      harga(lines, { claimedComboIds: ['c1'], claimedCombos: [{ ...paketAB, isActive: false }] }),
    ).toMatchObject({ rejection: { comboName: 'yang dipilih' } })
    expect(
      harga([baris('a', 2, { comboId: 'c1' }), baris('b', 1, { comboId: 'c1' })], {
        claimedComboIds: ['c1'],
        claimedCombos: [paketAB],
      }),
    ).toEqual({ ok: false, rejection: { code: 'COMBO_INVALID', comboName: 'Paket AB' } })
  })

  it('paket di luar periode ditolak COMBO_OUT_OF_PERIOD; di dalam periode lolos', () => {
    const lines = [baris('a', 1, { comboId: 'c1' }), baris('b', 1, { comboId: 'c1' })]
    const sekarang = Date.parse('2026-11-23T05:00:00Z') // 12.00 WIB
    const periode = (startAt: string | null, endAt: string | null) =>
      harga(lines, {
        claimedComboIds: ['c1'],
        claimedCombos: [{ ...paketAB, startAt, endAt }],
        nowMs: sekarang,
      })

    // Belum mulai & sudah berakhir → ditolak dengan nama paket, bukan jatuh ke harga satuan
    expect(periode('2026-11-24T00:00:00+07:00', null)).toEqual({
      ok: false,
      rejection: { code: 'COMBO_OUT_OF_PERIOD', comboName: 'Paket AB' },
    })
    expect(periode(null, '2026-11-22T23:59:59+07:00')).toMatchObject({
      rejection: { code: 'COMBO_OUT_OF_PERIOD' },
    })
    // Hari terakhir periode masih berlaku sampai 23.59.59 WIB
    expect(periode('2026-11-01T00:00:00+07:00', '2026-11-23T23:59:59+07:00').ok).toBe(true)
    expect(periode(null, null).ok).toBe(true)
  })

  it('paket diperiksa lebih dulu daripada produk di baris mana pun', () => {
    const r = harga([baris('arsip', 1), baris('a', 1, { comboId: 'c1' })], {
      claimedComboIds: ['c1'],
      claimedCombos: [null],
    })
    expect(r).toMatchObject({ rejection: { code: 'COMBO_INVALID' } })
  })

  it('produk tak ada / diarsipkan, minimum per produk, dan varian milik produk lain ditolak', () => {
    expect(harga([baris('tidak-ada', 1)])).toEqual({ ok: false, rejection: { code: 'PRODUCT_UNAVAILABLE' } })
    expect(harga([baris('arsip', 1)])).toEqual({ ok: false, rejection: { code: 'PRODUCT_UNAVAILABLE' } })
    expect(harga([baris('min', 9)])).toEqual({
      ok: false,
      rejection: { code: 'MIN_ORDER_QTY', productId: 'min', productName: 'Produk min', minOrderQty: 10 },
    })
    expect(harga([baris('min', 10)]).ok).toBe(true)
    expect(harga([baris('a', 1, { variantId: 'v1' })])).toEqual({
      ok: false,
      rejection: { code: 'VARIANT_INVALID' },
    })
  })
})

// === Hadiah promo ===

describe('pickFreeProducts', () => {
  const now = Date.parse('2026-11-16T05:00:00Z')
  function promo(id: string, extra: Partial<Promotion> = {}): Promotion {
    return {
      id,
      name: `Promo ${id}`,
      type: 'free_product',
      isActive: true,
      freeProductId: 'a',
      minPurchase: 50_000,
      startAt: null,
      endAt: null,
      ...extra,
    } as Promotion
  }

  it('memberi satu hadiah berharga 0 bila subtotal memenuhi syarat', () => {
    const r = pickFreeProducts([promo('p1')], 50_000, katalog, now)
    expect(r.items).toEqual([
      { productId: 'a', name: 'Produk a', quantity: 1, price: 0, isPromoItem: true, promotionId: 'p1' },
    ])
    expect(r.promos).toEqual([{ id: 'p1', name: 'Promo p1', type: 'free_product', value: 10_000 }])
    expect(r.warnings).toEqual([])
  })

  it('melewati promo di bawah syarat, kedaluwarsa, belum mulai, dan hadiah ganda', () => {
    const r = pickFreeProducts(
      [
        promo('kurang', { minPurchase: 60_000 }),
        promo('lewat', { endAt: '2026-11-15T00:00:00Z' }),
        promo('nanti', { startAt: '2026-11-17T00:00:00Z' }),
        promo('p1'),
        promo('ganda'),
      ],
      50_000,
      katalog,
      now,
    )
    expect(r.items.map((i) => i.promotionId)).toEqual(['p1'])
  })

  it('hadiah habis tidak menggagalkan pesanan, tapi dicatat sebagai peringatan', () => {
    const r = pickFreeProducts([promo('p1', { freeProductId: 'habis' })], 50_000, katalog, now)
    expect(r.items).toEqual([])
    expect(r.warnings).toEqual([
      { code: 'FREE_PRODUCT_UNAVAILABLE', promotionId: 'p1', productName: 'Produk habis' },
    ])
  })
})
