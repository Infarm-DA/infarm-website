// src/app/(store)/products/page.tsx
// Halaman katalog produk (/products). Berada di route group (store) → otomatis dapat AppBar.
// useSearchParams (di ProductCatalog) wajib dibungkus <Suspense> agar build Next.js tidak error.

import { Suspense } from 'react'
import { preload } from 'react-dom'
import ProductCatalog from '@/components/product/ProductCatalog'
import { getCachedDisplaySoldCounts, getCachedProducts } from '@/lib/mock-db/cached-reads'
import { catalogPriorityImages, toCatalogItems } from '@/lib/catalog-items'
import type { Metadata } from 'next'

// Canonical katalog: varian ?category=/?sort= dianggap halaman yang sama oleh Google.
export const metadata: Metadata = {
  title: 'Katalog Produk — infarm.id',
  alternates: { canonical: '/products' },
}

// Revalidasi halaman cadangan tiap 1 jam (ISR), sama dengan cache data produk (STOREFRONT_REVALIDATE). Daftar produk kini ikut
// dikirim bersama halaman (lihat src/lib/catalog-items.ts); setiap perubahan produk/stok tetap
// langsung tampil karena jalur ubah produk memanggil revalidatePath('/products') +
// revalidateTag('products').
export const revalidate = 3600

export default async function ProductsPage() {
  const [products, soldCounts] = await Promise.all([getCachedProducts(), getCachedDisplaySoldCounts()])
  const items = toCatalogItems(products, soldCounts)

  // Foto kartu teratas diunduh bersamaan dengan JavaScript, bukan menunggu kartu dirender.
  for (const href of catalogPriorityImages(items)) {
    preload(href, { as: 'image', fetchPriority: 'high' })
  }

  return (
    // pt-14: ruang untuk AppBar fixed (h-14) yang dirender di layout (store)
    <main className="flex flex-1 flex-col bg-brand-surface pt-14">
      {/* ProductCatalog membaca ?category (useSearchParams) → wajib dalam Suspense */}
      <Suspense fallback={<CatalogFallback />}>
        <ProductCatalog initialProducts={items} />
      </Suspense>
    </main>
  )
}

// Placeholder sederhana saat ProductCatalog (client) belum siap di-hidrasi
function CatalogFallback() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="h-8 w-48 animate-pulse rounded bg-zinc-200" />
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="aspect-[3/4] animate-pulse rounded-xl bg-zinc-200" />
        ))}
      </div>
    </div>
  )
}
