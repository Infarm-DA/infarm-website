// src/app/api/products/search/route.ts
// API pencarian produk untuk autocomplete (kolom pencarian hero beranda).
// Menggantikan pendekatan lama yang mengirim SELURUH produk ke client (payload berat) →
// kini client fetch saran on-type. Cocokkan nama/kategori (case-insensitive) HANYA dari produk
// OMS non-arsip (PURE Supabase, TANPA dummy — selaras katalog & "Produk Terlaris"),
// maksimal MAX_RESULTS. Baca produk OMS dari cache (revalidate 30s).

import { NextResponse } from 'next/server'
import { getCachedProducts } from '@/lib/mock-db/cached-reads'
import { tampilDiToko } from '@/lib/khusus-paket'
import { searchProducts } from '@/lib/product-search'
import type { Product } from '@/types/product'
import { publicCacheHeaders } from '@/lib/cdn-cache'

export const runtime = 'nodejs'

const MAX_RESULTS = 8

// GET ?q=keyword → { products, correctedTerm } (kartu ringan untuk dropdown saran; correctedTerm =
// ejaan yang dipakai bila kata aslinya tak menemukan apa pun, selain itu null)
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const q = (searchParams.get('q') || '').trim().toLowerCase()
  if (!q) return NextResponse.json({ products: [] }, { headers: publicCacheHeaders(request) })

  // HANYA produk OMS yang tampil di toko (non-arsip, bukan khusus isi paket). Tanpa dummy.
  const pool: Product[] = (await getCachedProducts())
    .filter(tampilDiToko)
    .map((p) => ({
      id: p.id,
      name: p.name,
      originalPrice: p.originalPrice,
      promoPrice: p.promoPrice,
      imageUrl: p.imageUrl,
      category: p.category,
      badge: p.badge,
    }))

  // Paling sesuai lebih dulu; aturan yang sama dengan halaman hasil /products?q= (lib/product-search.ts)
  const { products, correctedTerm } = searchProducts(pool, q)

  return NextResponse.json(
    { products: products.slice(0, MAX_RESULTS), correctedTerm },
    { headers: publicCacheHeaders(request) },
  )
}
