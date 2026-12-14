// src/app/sitemap.ts
// /sitemap.xml — daftar halaman publik untuk mesin pencari: beranda, katalog, dan setiap produk
// yang tidak diarsipkan. Dibuat otomatis dari data produk, jadi produk baru dari OMS/impor massal
// ikut masuk tanpa diubah manual, dan produk yang diarsipkan otomatis keluar.
//
// Kenapa perlu: katalog dirender di klien (useSearchParams dalam Suspense), sehingga HTML awal tak
// memuat link produk — tanpa sitemap Google hanya menemukan produk yang ditautkan dari beranda.

import type { MetadataRoute } from 'next'
import { getCachedProducts } from '@/lib/mock-db/cached-reads'
import { siteUrl } from '@/lib/seo'
import { productPath } from '@/lib/product-url'
import { tampilDiToko } from '@/lib/khusus-paket'

// Dibangun ulang paling lama tiap jam; Google membacanya jauh lebih jarang dari itu.
export const revalidate = 3600

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl()
  // Hanya produk yang tampil satuan di toko — khusus isi paket tak punya halaman yang boleh diindeks.
  const products = (await getCachedProducts()).filter(tampilDiToko)
  return [
    { url: `${base}/`, changeFrequency: 'daily', priority: 1 },
    { url: `${base}/products`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/business-partnership`, changeFrequency: 'monthly', priority: 0.5 },
    ...products.map((p) => ({
      url: `${base}${productPath(p.id, p.name)}`,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
  ]
}
