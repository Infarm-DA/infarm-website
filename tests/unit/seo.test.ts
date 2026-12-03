// tests/unit/seo.test.ts
// Aturan SEO murni: asal URL situs, meta description, dan JSON-LD Product.

import { describe, expect, it } from 'vitest'
import {
  absoluteUrl,
  META_DESCRIPTION_MAX,
  metaDescription,
  productJsonLd,
  serializeJsonLd,
  siteUrl,
  websiteJsonLd,
} from '@/lib/seo'

describe('siteUrl', () => {
  it('memakai NEXT_PUBLIC_SITE_URL tanpa garis miring di akhir', () => {
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: 'https://contoh.id/' })).toBe('https://contoh.id')
  })
  it('kosong → domain toko, bukan vercel.app', () => {
    expect(siteUrl({})).toBe('https://shop.infarm.co.id')
  })
})

describe('metaDescription', () => {
  it('deskripsi kosong → kalimat cadangan dengan nama produk', () => {
    expect(metaDescription('Benih Bayam', '  ')).toContain('Benih Bayam')
  })
  it('meratakan baris baru & spasi ganda', () => {
    expect(metaDescription('X', 'Baris satu.\n\nBaris   dua.')).toBe('Baris satu. Baris dua.')
  })
  it('deskripsi panjang dipotong di batas kata dengan elipsis', () => {
    const out = metaDescription('X', 'kata '.repeat(100))
    expect(out.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX)
    expect(out.endsWith('kata…')).toBe(true)
  })
})

describe('absoluteUrl', () => {
  it('path relatif diberi asal situs; URL absolut dibiarkan', () => {
    expect(absoluteUrl('/images/a.png', 'https://s.id')).toBe('https://s.id/images/a.png')
    expect(absoluteUrl('https://cdn.id/a.png', 'https://s.id')).toBe('https://cdn.id/a.png')
  })
})

describe('productJsonLd', () => {
  const base = {
    id: 'abc',
    name: 'Benih Tomat',
    description: 'Benih tomat unggul.',
    sku: 'BT-1',
    images: ['/images/product-placeholder.png'],
    price: 15000,
    inStock: true,
    rating: 0,
    reviewCount: 0,
  }

  it('Product + Offer IDR dengan URL & foto absolut', () => {
    const ld = productJsonLd(base, 'https://s.id')
    expect(ld).toMatchObject({
      '@type': 'Product',
      url: 'https://s.id/produk/abc',
      sku: 'BT-1',
      image: ['https://s.id/images/product-placeholder.png'],
      offers: { price: 15000, priceCurrency: 'IDR', availability: 'https://schema.org/InStock' },
    })
    expect(ld.aggregateRating).toBeUndefined()
  })

  it('stok habis → OutOfStock; rating hanya bila ada ulasan', () => {
    const ld = productJsonLd({ ...base, inStock: false, rating: 4.666, reviewCount: 3 }, 'https://s.id')
    expect((ld.offers as Record<string, unknown>).availability).toBe('https://schema.org/OutOfStock')
    expect(ld.aggregateRating).toEqual({ '@type': 'AggregateRating', ratingValue: 4.7, reviewCount: 3 })
  })
})

describe('serializeJsonLd', () => {
  it('tidak bisa menutup tag <script> lebih awal', () => {
    expect(serializeJsonLd({ d: '</script><x>' })).not.toContain('</script>')
  })
})

describe('websiteJsonLd', () => {
  it('memberi nama situs dan URL beranda', () => {
    expect(websiteJsonLd('https://s.id')).toMatchObject({ '@type': 'WebSite', name: 'infarm', url: 'https://s.id/' })
  })
})
