// src/app/api/products/search/route.ts
// API pencarian produk untuk autocomplete (kolom pencarian hero beranda).
// Menggantikan pendekatan lama yang mengirim SELURUH produk ke client (payload berat) →
// kini client fetch saran on-type. Cocokkan nama/kategori (case-insensitive) HANYA dari produk
// OMS non-arsip (PURE Supabase, TANPA dummy — selaras katalog & "Produk Terlaris"),
// maksimal MAX_RESULTS. Baca produk OMS dari cache (revalidate 30s).

import { NextResponse } from 'next/server'
import { getCachedProducts } from '@/lib/mock-db/cached-reads'
import { tampilDiToko } from '@/lib/khusus-paket'
import { getCategoryLabel } from '@/lib/data/categories'
import type { Product } from '@/types/product'
import { publicCacheHeaders } from '@/lib/cdn-cache'

export const runtime = 'nodejs'

const MAX_RESULTS = 8

// GET ?q=keyword → { products: Product[] } (kartu ringan untuk dropdown saran)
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

  // Cocokkan nama, slug kategori ("garden-tools" → "garden tools"), DAN nama tampilan kategori
  // ("Alat Berkebun") — slug tak lagi sama dengan nama yang dilihat pembeli sejak 2026-12-03.
  const products = pool
    .filter((p) => {
      const name = p.name.toLowerCase()
      const cat = p.category.toLowerCase()
      const label = (getCategoryLabel(p.category) ?? '').toLowerCase()
      return (
        name.includes(q) || cat.includes(q) || cat.replace(/-/g, ' ').includes(q) || label.includes(q)
      )
    })
    .slice(0, MAX_RESULTS)

  return NextResponse.json({ products }, { headers: publicCacheHeaders(request) })
}
