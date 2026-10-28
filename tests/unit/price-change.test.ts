// tests/unit/price-change.test.ts
// Deteksi harga berubah sejak halaman dibuka (409 PRICE_CHANGED di /api/orders/create).
// Yang paling penting: checkout NORMAL (harga & total sama) tak boleh pernah tertolak.

import { describe, expect, it } from 'vitest'
import { allocateComboPrices } from '@/lib/promo-cart'
import type { ComboItem } from '@/types/combo'
import {
  detectPriceChange,
  priceChangedMessage,
  priceLineKey,
  repriceLinesFromFreshProducts,
  type FreshProductPrice,
  type PriceCheckLine,
} from '@/lib/price-change'

const line = (over: Partial<PriceCheckLine> & { productId: string }): PriceCheckLine => ({
  name: over.productId,
  clientPrice: 15_000,
  serverPrice: 15_000,
  ...over,
})

describe('detectPriceChange', () => {
  it('harga & total sama → tidak berubah (checkout normal)', () => {
    const r = detectPriceChange([line({ productId: 'a' }), line({ productId: 'b', variantId: 'v1' })], 37_000, 37_000)
    expect(r).toEqual({ changed: false, items: [], totalDiffers: false })
  })

  it('pembulatan rupiah tak dianggap perubahan', () => {
    const r = detectPriceChange([line({ productId: 'a', clientPrice: 15_000.4 })], 37_000.4, 37_000)
    expect(r.changed).toBe(false)
  })

  it('harga TURUN (kasus uji preview: 15.000 → 10.000, total 37.000 → 27.000)', () => {
    const r = detectPriceChange(
      [line({ productId: 'a', name: 'Benih Cabai', serverPrice: 10_000 })],
      37_000,
      27_000,
    )
    expect(r.changed).toBe(true)
    expect(r.totalDiffers).toBe(true)
    expect(r.items).toEqual([{ productId: 'a', name: 'Benih Cabai', oldPrice: 15_000, newPrice: 10_000 }])
  })

  it('harga NAIK → berubah, varian ikut disebut', () => {
    const r = detectPriceChange(
      [line({ productId: 'a', variantId: 'v50', serverPrice: 18_000 }), line({ productId: 'b' })],
      37_000,
      43_000,
    )
    expect(r.changed).toBe(true)
    expect(r.items).toEqual([
      { productId: 'a', variantId: 'v50', name: 'a', oldPrice: 15_000, newPrice: 18_000 },
    ])
  })

  it('hanya total berbeda (promo berubah) → tetap berubah, tanpa daftar item', () => {
    const r = detectPriceChange([line({ productId: 'a' })], 37_000, 32_000)
    expect(r).toEqual({ changed: true, items: [], totalDiffers: true })
  })

  it('baris paket: harga alokasi sama di klien & server → tidak berubah', () => {
    const isi: ComboItem[] = [
      { productId: 'a', name: 'a', quantity: 1, unitPrice: 15_000, isPrimary: true, dealPrice: null },
      { productId: 'b', name: 'b', quantity: 1, unitPrice: 20_000, isPrimary: false, dealPrice: null },
      { productId: 'c', name: 'c', quantity: 1, unitPrice: 5_000, isPrimary: false, dealPrice: null },
    ]
    const alokasi = allocateComboPrices(isi, 34_177)
    const lines = alokasi.map((a) =>
      line({ productId: a.productId, comboId: 'paket-1', clientPrice: a.price, serverPrice: a.price }),
    )
    const total = alokasi.reduce((s, a) => s + a.price, 0)
    expect(detectPriceChange(lines, total, total).changed).toBe(false)
  })

  it('baris paket: harga paket diubah → anggota paket yang bergeser disebut dengan comboId', () => {
    const r = detectPriceChange(
      [
        line({ productId: 'a', comboId: 'p1', clientPrice: 11_392, serverPrice: 12_000 }),
        line({ productId: 'a', clientPrice: 15_000, serverPrice: 15_000 }), // A satuan, tak berubah
      ],
      26_392,
      27_000,
    )
    expect(r.items).toEqual([
      { productId: 'a', comboId: 'p1', name: 'a', oldPrice: 11_392, newPrice: 12_000 },
    ])
  })

  it('baris hadiah promo (harga 0) tak pernah dibandingkan', () => {
    const r = detectPriceChange(
      [line({ productId: 'a' }), line({ productId: 'gift', isGift: true, clientPrice: 9_000, serverPrice: 0 })],
      15_000,
      15_000,
    )
    expect(r.changed).toBe(false)
  })

  it('baris tanpa harga klien dilewati; totalnya tetap dibandingkan', () => {
    expect(detectPriceChange([line({ productId: 'a', clientPrice: undefined, serverPrice: 1 })], 15_000, 15_000).changed).toBe(false)
    expect(detectPriceChange([line({ productId: 'a', clientPrice: null })], 15_000, 16_000).changed).toBe(true)
  })

  it('baris kembar disebut sekali', () => {
    const r = detectPriceChange(
      [line({ productId: 'a', serverPrice: 10_000 }), line({ productId: 'a', serverPrice: 10_000 })],
      30_000,
      20_000,
    )
    expect(r.items).toHaveLength(1)
  })
})

describe('priceLineKey & pesan', () => {
  it('membedakan satuan, varian, dan anggota paket', () => {
    expect(priceLineKey({ productId: 'a' })).not.toBe(priceLineKey({ productId: 'a', comboId: 'p1' }))
    expect(priceLineKey({ productId: 'a', variantId: undefined })).toBe(priceLineKey({ productId: 'a', variantId: null }))
  })

  it('pesan menyebut harga produk bila ada item berubah', () => {
    expect(priceChangedMessage(true)).toBe(
      'Harga produk berubah sejak halaman dibuka. Periksa total baru lalu bayar lagi.',
    )
    expect(priceChangedMessage(false)).toContain('Total pembayaran berubah')
  })
})

describe('repriceLinesFromFreshProducts (harga terbaru saat checkout dibuka)', () => {
  const fresh = new Map<string, FreshProductPrice>([
    ['a', { name: 'Pupuk A', promoPrice: 14_000 }],
    ['b', { name: 'Benih B', promoPrice: 20_000 }],
  ])

  it('harga sama → tak berubah, referensi array sama (idempoten)', () => {
    const lines = [{ productId: 'a', price: 14_000 }, { productId: 'b', price: 20_000 }]
    const r = repriceLinesFromFreshProducts(lines, fresh)
    expect(r.items).toEqual([])
    expect(r.lines).toBe(lines)
  })

  it('baris satuan berubah → harga baru + daftar lama → baru', () => {
    const lines = [
      { productId: 'a', price: 13_000, quantity: 2 },
      { productId: 'b', price: 20_000, quantity: 1 },
    ]
    const r = repriceLinesFromFreshProducts(lines, fresh)
    expect(r.items).toEqual([{ productId: 'a', name: 'Pupuk A', oldPrice: 13_000, newPrice: 14_000 }])
    expect(r.lines).toEqual([
      { productId: 'a', price: 14_000, quantity: 2 },
      { productId: 'b', price: 20_000, quantity: 1 },
    ])
    // Dijalankan lagi atas hasilnya → tak ada perubahan lagi.
    const again = repriceLinesFromFreshProducts(r.lines, fresh)
    expect(again.items).toEqual([])
    expect(again.lines).toBe(r.lines)
  })

  it('baris varian & anggota paket dilewati (diurus 409 server)', () => {
    const lines = [
      { productId: 'a', variantId: 'v1', price: 13_000 },
      { productId: 'a', comboId: 'c1', price: 9_000 },
    ]
    const r = repriceLinesFromFreshProducts(lines, fresh)
    expect(r.items).toEqual([])
    expect(r.lines).toBe(lines)
  })

  it('produk tak ada di data segar / harga tak masuk akal → tak disentuh', () => {
    const bad = new Map<string, FreshProductPrice>([['a', { name: 'A', promoPrice: 0 }]])
    const lines = [{ productId: 'a', price: 13_000 }, { productId: 'z', price: 5_000 }]
    const r = repriceLinesFromFreshProducts(lines, bad)
    expect(r.items).toEqual([])
    expect(r.lines).toBe(lines)
  })

  it('pembulatan rupiah tak dianggap perubahan', () => {
    const r = repriceLinesFromFreshProducts([{ productId: 'a', price: 14_000.4 }], fresh)
    expect(r.items).toEqual([])
  })

  it('baris kembar dengan perubahan sama cukup disebut sekali', () => {
    const r = repriceLinesFromFreshProducts(
      [{ productId: 'a', price: 13_000 }, { productId: 'a', price: 13_000 }],
      fresh,
    )
    expect(r.items).toHaveLength(1)
    expect(r.lines.every((l) => l.price === 14_000)).toBe(true)
  })
})
