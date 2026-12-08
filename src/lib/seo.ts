// src/lib/seo.ts
// Aturan SEO murni (tanpa database): asal URL situs, meta description, dan data terstruktur
// schema.org Product untuk halaman detail produk. Dipisah supaya bisa diuji unit.
//
// Latar (29 Okt 2026): `site:shop.infarm.co.id` = 0 halaman terindeks. Penyebab utamanya tak ada
// jalan bagi Google menemukan halaman produk (tanpa sitemap, tanpa link dari situs lain), jadi
// berkas ini dipakai bersama src/app/sitemap.ts & src/app/robots.ts.

import { productPath } from '@/lib/product-url'

// Kode verifikasi Google Search Console (properti Awalan URL https://shop.infarm.co.id, metode
// Tag HTML). Bukan rahasia — memang tampil di <head> setiap halaman. Kosong = tag tak dipasang.
export const GOOGLE_SITE_VERIFICATION = 'Bg3ALpK3iVganrfTTPdCrY-mykRJdM04b1Kr9y9fOWw'

// Asal URL situs untuk URL absolut di sitemap, canonical, Open Graph, dan JSON-LD.
// NEXT_PUBLIC_SITE_URL menang bila diisi (dipakai juga oleh redirect pembayaran); cadangannya
// domain toko. Sengaja BUKAN *.vercel.app: URL di sitemap/canonical harus domain yang ingin diindeks.
export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  const configured = env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '')
  return configured || 'https://shop.infarm.co.id'
}

// Panjang meta description yang umumnya ditampilkan utuh di hasil pencarian Google.
export const META_DESCRIPTION_MAX = 155

// Meta description dari deskripsi produk: satu baris, tanpa spasi ganda, dipotong di batas kata.
// Deskripsi kosong → kalimat cadangan memakai nama produk.
export function metaDescription(name: string, description?: string): string {
  const text = (description ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return `Beli ${name} original di infarm. Benih, pupuk, dan perlengkapan berkebun.`
  if (text.length <= META_DESCRIPTION_MAX) return text
  const cut = text.slice(0, META_DESCRIPTION_MAX - 1)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–-]+$/, '')}…`
}

// URL absolut dari path relatif (mis. foto cadangan /images/product-placeholder.png).
export function absoluteUrl(pathOrUrl: string, base: string = siteUrl()): string {
  return /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : `${base}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`
}

// Data yang dibutuhkan JSON-LD Product.
export type ProductSeoInput = {
  id: string
  name: string
  description?: string
  sku?: string
  images: string[]
  price: number // harga jual (promoPrice)
  inStock: boolean
  rating: number
  reviewCount: number
}

// schema.org Product + Offer (+ AggregateRating bila sudah ada ulasan). Ini yang membuat Google
// bisa menampilkan harga, ketersediaan, dan bintang di hasil pencarian, serta syarat dasar
// free listings Google Merchant Center. Rating hanya dikirim bila ada ulasan — Google menolak
// AggregateRating dengan reviewCount 0.
export function productJsonLd(p: ProductSeoInput, base: string = siteUrl()): Record<string, unknown> {
  const url = `${base}${productPath(p.id, p.name)}`
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    url,
    image: p.images.map((src) => absoluteUrl(src, base)),
    description: metaDescription(p.name, p.description),
    offers: {
      '@type': 'Offer',
      url,
      price: p.price,
      priceCurrency: 'IDR',
      availability: p.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
    },
  }
  if (p.sku) data.sku = p.sku
  if (p.reviewCount > 0 && p.rating > 0) {
    data.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(p.rating.toFixed(1)),
      reviewCount: p.reviewCount,
    }
  }
  return data
}

// JSON-LD aman disisipkan di <script>: `<` di-escape supaya teks deskripsi berisi "</script>"
// tak bisa menutup tag lebih awal (deskripsi diisi admin, tapi tetap teks bebas).
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

// schema.org WebSite untuk beranda: memberi tahu Google nama situs yang ditampilkan di atas URL
// hasil pencarian ("infarm", bukan "infarm.co.id" yang diambil dari domain). Ikon di samping nama
// itu = src/app/icon.png — Google mensyaratkan persegi kelipatan 48 px (sekarang 96×96).
export function websiteJsonLd(base: string = siteUrl()): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'infarm',
    alternateName: ['Infarm', 'infarm.id'],
    url: `${base}/`,
  }
}
