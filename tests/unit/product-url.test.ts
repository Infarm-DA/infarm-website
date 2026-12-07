// tests/unit/product-url.test.ts
// Alamat halaman produk ber-nama (lib/product-url.ts).

import { describe, expect, it } from 'vitest'
import { PRODUCT_SLUG_MAX, productPath, productSlug } from '@/lib/product-url'

const ID = '475abac2-0000-4000-8000-000000000001'

describe('productSlug', () => {
  it('huruf kecil, tanda baca jadi satu tanda hubung', () => {
    expect(productSlug('Benih Seledri Unggul, Daun Hijau (50 Biji)')).toBe('benih-seledri-unggul-daun-hijau-50-biji')
    expect(productSlug('  Café & Kébun!  ')).toBe('cafe-kebun')
  })

  it('nama panjang dipotong di batas kata', () => {
    const slug = productSlug('Bronsong Buah XXL 45 x 50 cm Infarm - Pembungkus Buah Non Woven Pelindung Hama')
    expect(slug).toBe('bronsong-buah-xxl-45-x-50-cm-infarm-pembungkus-buah-non')
    expect(slug.length).toBeLessThanOrEqual(PRODUCT_SLUG_MAX)
    expect(productSlug('a'.repeat(100))).toHaveLength(PRODUCT_SLUG_MAX)
  })
})

describe('productPath', () => {
  it('nama + id', () => {
    expect(productPath(ID, 'Benih Melon')).toBe(`/produk/benih-melon-${ID}`)
  })

  it('nama tanpa huruf/angka atau id bukan UUID → id saja', () => {
    expect(productPath(ID, '***')).toBe(`/produk/${ID}`)
    expect(productPath('abc', 'Benih Melon')).toBe('/produk/abc')
  })
})
