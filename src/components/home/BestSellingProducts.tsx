'use client'

// src/components/home/BestSellingProducts.tsx
// Section beranda "Katalog Terlaris": grid produk diurut penjualan, dibatasi per LANGKAH lalu
// dibuka bertahap lewat tombol "Tampilkan Lebih Banyak" (bukan infinite scroll — dulu kartu terus
// bertambah saat digulir sehingga pembeli tak pernah sampai ke bawah beranda).
//
// Satu langkah = 16 kartu di layar < xl (mobile 2 kolom = 8 baris) dan 20 kartu di xl+ (5 kolom =
// 4 baris); angkanya di lib/home-catalog.ts. HALAMAN PERTAMA (20 produk) di-render SERVER lewat
// props initialProducts → bagian HTML ISR beranda, kembali ke beranda tak berkedip. Pembatasan per
// ukuran layar memakai kelas CSS (bukan JS media query) supaya HTML server dan client sama persis.
// Klik tombol → langkah +1; bila produk yang sudah dimuat kurang dari kebutuhan langkah berikutnya,
// satu halaman lagi diambil dari GET /api/products/best-selling-catalog.

import { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import type { CatalogCardProduct } from '@/types/product'
import ProductCard from '@/components/product/ProductCard'
import {
  HOME_CATALOG_PAGE_SIZE,
  HOME_CATALOG_STEP_DESKTOP,
  HOME_CATALOG_STEP_MOBILE,
} from '@/lib/home-catalog'

export default function BestSellingProducts({
  initialProducts = [],
  initialHasMore = true,
}: {
  initialProducts?: CatalogCardProduct[]
  initialHasMore?: boolean
}) {
  const [products, setProducts] = useState<CatalogCardProduct[]>(initialProducts)
  // Halaman API berikutnya. 0 sudah di-render server; bila server gagal (kosong) mulai dari 0.
  const [page, setPage] = useState(initialProducts.length > 0 ? 1 : 0)
  const [hasMore, setHasMore] = useState(initialHasMore)
  const [steps, setSteps] = useState(1) // berapa kali "langkah" sudah dibuka
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState(false)

  const loadingRef = useRef(false) // guard sinkron: cegah dua fetch bersamaan (klik ganda)

  // === Ambil satu halaman berikutnya lalu APPEND. true bila berhasil. ===
  const fetchNextPage = useCallback(async (): Promise<boolean> => {
    if (loadingRef.current) return false
    loadingRef.current = true
    setIsLoading(true)
    setError(false)
    try {
      const res = await fetch(
        `/api/products/best-selling-catalog?page=${page}&pageSize=${HOME_CATALOG_PAGE_SIZE}`,
      )
      if (!res.ok) throw new Error('fetch failed')
      const data = (await res.json()) as { products: CatalogCardProduct[]; hasMore: boolean }
      setProducts((prev) => [...prev, ...data.products])
      setHasMore(data.hasMore)
      setPage((p) => p + 1)
      return true
    } catch {
      setError(true)
      return false
    } finally {
      setIsLoading(false)
      loadingRef.current = false
    }
  }, [page])

  // === Tombol "Tampilkan Lebih Banyak" ===
  const showMore = async () => {
    const nextSteps = steps + 1
    // Satu halaman API (20) = satu langkah desktop ≥ satu langkah mobile, jadi cukup satu fetch.
    if (hasMore && products.length < nextSteps * HOME_CATALOG_STEP_DESKTOP) {
      const ok = await fetchNextPage()
      if (!ok) return
    }
    setSteps(nextSteps)
  }

  const visibleMobile = steps * HOME_CATALOG_STEP_MOBILE
  const visibleDesktop = steps * HOME_CATALOG_STEP_DESKTOP
  // Tombol dihitung per ukuran layar: di mobile bisa masih ada kartu tersembunyi walau di desktop
  // semua kartu yang dimuat sudah tampil.
  const moreOnMobile = hasMore || products.length > visibleMobile
  const moreOnDesktop = hasMore || products.length > visibleDesktop

  const showInitialSkeleton = isLoading && products.length === 0
  const showEmpty = !isLoading && !error && products.length === 0 && !hasMore

  return (
    <section className="w-full">
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        {/* === Heading === */}
        <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Produk Pilihan</p>
        <h2 className="mt-1 text-2xl font-bold text-brand-primary sm:text-3xl">Katalog Terlaris</h2>

        {/* === Grid produk === */}
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {products.slice(0, visibleDesktop).map((product, i) => (
            // Kartu di luar jatah mobile hanya tampil di xl+ (5 kolom).
            <li key={product.id} className={i >= visibleMobile ? 'hidden xl:block' : undefined}>
              <ProductCard product={product} />
            </li>
          ))}
          {showInitialSkeleton &&
            Array.from({ length: HOME_CATALOG_STEP_MOBILE }).map((_, i) => (
              <li key={`skeleton-${i}`}>
                <SkeletonCard />
              </li>
            ))}
        </ul>

        {/* === Kondisi kosong === */}
        {showEmpty && <p className="py-16 text-center text-sm text-zinc-400">Belum ada produk.</p>}

        {/* === Error === */}
        {error && <p className="pt-6 text-center text-sm text-zinc-500">Gagal memuat produk. Coba lagi.</p>}

        {/* === Tampilkan lebih banyak ===
            Juga jadi cadangan bila server gagal mengirim halaman pertama (kartu kosong, hasMore
            masih true): klik memuat halaman 0 dari client. */}
        {(moreOnMobile || moreOnDesktop || error) && (
          <div
            className={`pt-6 text-center ${moreOnMobile || error ? '' : 'max-xl:hidden'} ${
              moreOnDesktop || error ? '' : 'xl:hidden'
            }`}
          >
            <button
              type="button"
              onClick={showMore}
              disabled={isLoading}
              className="rounded-xl border border-brand-primary bg-white px-6 py-2.5 text-sm font-semibold text-brand-primary transition hover:bg-brand-surface disabled:opacity-60"
            >
              {isLoading ? 'Memuat…' : 'Tampilkan Lebih Banyak'}
            </button>
          </div>
        )}

        {/* === Tombol lihat semua produk === */}
        <div className="pb-2 pt-6">
          <Link
            href="/products"
            className="flex w-full items-center justify-center rounded-xl bg-brand-primary px-6 py-3 text-base font-bold text-white shadow-sm transition hover:brightness-90 active:scale-[0.99]"
          >
            Lihat Semua Produk
          </Link>
        </div>
      </div>
    </section>
  )
}

// Kartu skeleton (placeholder) saat halaman pertama dimuat di client
function SkeletonCard() {
  return (
    <div className="animate-pulse overflow-hidden rounded-xl border border-zinc-100 bg-white">
      <div className="aspect-square w-full bg-zinc-100" />
      <div className="space-y-2 p-3">
        <div className="h-3 w-3/4 rounded bg-zinc-100" />
        <div className="h-3 w-1/2 rounded bg-zinc-100" />
      </div>
    </div>
  )
}
