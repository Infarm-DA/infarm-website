import { describe, expect, it } from 'vitest'
import { catalogPriorityImages, toCatalogItems } from '@/lib/catalog-items'
import type { StoredProduct } from '@/types/product'

const BASE = 'https://x.supabase.co/storage/v1/object/public/product-images'

function prod(id: string, createdAt: string, extra: Partial<StoredProduct> = {}): StoredProduct {
  return {
    id,
    name: `Produk ${id}`,
    originalPrice: 20000,
    promoPrice: 15000,
    imageUrl: `${BASE}/products/${id}.webp`,
    category: 'fertilizer',
    sku: `SKU-${id}`,
    stock: 5,
    description: 'deskripsi panjang',
    images: [`${BASE}/products/${id}.webp`],
    minOrderQty: 1,
    createdAt,
    ...extra,
  }
}

describe('toCatalogItems', () => {
  it('membuang produk arsip, memangkas field berat, dan mengurutkan terbaru dulu', () => {
    const items = toCatalogItems([
      prod('a', '2026-10-01T00:00:00Z'),
      prod('b', '2026-10-03T00:00:00Z', { badge: 'Gratis Ongkir' }),
      prod('c', '2026-10-02T00:00:00Z', { archived: true }),
    ])
    expect(items.map((p) => p.id)).toEqual(['b', 'a'])
    expect(items[0]).toEqual({
      id: 'b',
      name: 'Produk b',
      originalPrice: 20000,
      promoPrice: 15000,
      imageUrl: `${BASE}/products/b.webp`,
      category: 'fertilizer',
      badge: 'Gratis Ongkir',
      createdAt: '2026-10-03T00:00:00Z',
    })
    expect(items[1]).not.toHaveProperty('description')
    expect(items[1]).not.toHaveProperty('images')
  })

  it('menyertakan jumlah terjual hanya bila ada', () => {
    const items = toCatalogItems(
      [prod('a', '2026-10-02T00:00:00Z'), prod('b', '2026-10-01T00:00:00Z')],
      { a: 150, b: 0 },
    )
    expect(items[0].soldCount).toBe(150)
    expect(items[1]).not.toHaveProperty('soldCount')
  })
})

describe('catalogPriorityImages', () => {
  it('mengembalikan URL thumbnail kartu teratas saja, tanpa gambar lokal', () => {
    const items = toCatalogItems([
      prod('a', '2026-10-05T00:00:00Z'),
      prod('b', '2026-10-04T00:00:00Z', { imageUrl: '/images/logo.png' }),
      prod('c', '2026-10-03T00:00:00Z'),
      prod('d', '2026-10-02T00:00:00Z'),
      prod('e', '2026-10-01T00:00:00Z'),
    ])
    expect(catalogPriorityImages(items)).toEqual([
      `${BASE}/thumbs/a.webp`,
      `${BASE}/thumbs/c.webp`,
      `${BASE}/thumbs/d.webp`,
    ])
  })
})
