// tests/unit/product-thumb.test.ts
// Konvensi URL thumbnail foto produk — src/lib/product-thumb.ts. Salah pola = kartu katalog
// memuat foto 1000 px lagi (LCP buruk) atau memuat path thumbnail yang tak pernah ada.

import { describe, expect, it } from 'vitest'
import { hasThumbPattern, namaFotoDariUrl, thumbPath, thumbUrl } from '@/lib/product-thumb'

const BASE = 'https://abc.supabase.co/storage/v1/object/public/product-images'

describe('thumbUrl', () => {
  it('mengganti folder products → thumbs untuk foto produk WebP', () => {
    expect(thumbUrl(`${BASE}/products/1b2c-uuid.webp`)).toBe(`${BASE}/thumbs/1b2c-uuid.webp`)
  })

  it('mempertahankan query string', () => {
    expect(thumbUrl(`${BASE}/products/a.webp?v=2`)).toBe(`${BASE}/thumbs/a.webp?v=2`)
  })

  it('membiarkan placeholder lokal, SVG, dan URL lain apa adanya', () => {
    expect(thumbUrl('/images/product-placeholder.png')).toBe('/images/product-placeholder.png')
    expect(thumbUrl('/images/produk.svg')).toBe('/images/produk.svg')
    expect(thumbUrl(`${BASE}/products/a.png`)).toBe(`${BASE}/products/a.png`)
    expect(thumbUrl(`${BASE}/products/sub/a.webp`)).toBe(`${BASE}/products/sub/a.webp`)
    expect(thumbUrl(`${BASE}/thumbs/a.webp`)).toBe(`${BASE}/thumbs/a.webp`)
    expect(thumbUrl('https://lain.com/banner/products/a.webp')).toBe('https://lain.com/banner/products/a.webp')
  })

  it('meneruskan nilai kosong', () => {
    expect(thumbUrl('')).toBe('')
    expect(thumbUrl(null)).toBeNull()
    expect(thumbUrl(undefined)).toBeUndefined()
  })
})

describe('thumbPath / hasThumbPattern / namaFotoDariUrl', () => {
  it('memetakan path objek asli ke path thumbnail', () => {
    expect(thumbPath('products/x.webp')).toBe('thumbs/x.webp')
    expect(thumbPath('products/x.png')).toBeNull()
    expect(thumbPath('lain/x.webp')).toBeNull()
  })

  it('mengenali URL foto produk', () => {
    expect(hasThumbPattern(`${BASE}/products/x.webp`)).toBe(true)
    expect(hasThumbPattern('/images/product-placeholder.png')).toBe(false)
    expect(hasThumbPattern(null)).toBe(false)
    expect(namaFotoDariUrl(`${BASE}/products/x.webp?v=1`)).toBe('x.webp')
    expect(namaFotoDariUrl('/images/a.webp')).toBeNull()
  })
})
