// src/components/home/CategoryGrid.tsx
// Section 3 homepage: grid navigasi kategori produk. Server Component, responsive.
// Tiap kartu memakai foto latar per kategori (daftar CATEGORY_IMAGES di lib/home-images.ts)
// dengan overlay gelap agar judul putih tetap kontras.

import Link from 'next/link'
import Image from 'next/image'
import { PRODUCT_CATEGORIES } from '@/lib/data/categories'
import { CATEGORY_IMAGES } from '@/lib/home-images'

// Menampilkan grid kategori produk yang bisa diklik untuk menuju katalog terfilter.
export default function CategoryGrid() {
  return (
    <section className="w-full">
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <h2 className="mb-4 text-xl font-bold text-zinc-900 sm:text-2xl">Kategori Produk</h2>

        {/* 2 kolom di mobile, 3 di tablet ke atas */}
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          {PRODUCT_CATEGORIES.map((cat) => {
            const bgImage = CATEGORY_IMAGES[cat.slug] ?? null
            return (
            <li key={cat.slug}>
              <Link
                href={`/products?category=${cat.slug}`}
                // Desktop (sm+): tombol ~25% lebih pendek (aspect 16/7.5 vs 16/10). Lebar tetap →
                // Image `fill object-cover` tetap crop close-up (scale gambar tak berubah, hanya height tombol turun).
                className="relative flex aspect-[16/10] items-center justify-center overflow-hidden rounded-xl shadow-sm transition active:scale-[0.98] sm:aspect-[16/7.5]"
              >
                {/* Foto latar per kategori (.webp/.jpg). bg-brand-primary = fallback bila belum ada foto. */}
                <span aria-hidden className="absolute inset-0 bg-brand-primary" />
                {bgImage && (
                  <Image
                    src={bgImage}
                    alt=""
                    fill
                    sizes="(max-width: 640px) 50vw, 33vw"
                    className="object-cover"
                  />
                )}
                {/* Overlay gelap agar judul putih tetap kontras di atas foto */}
                <span aria-hidden className="absolute inset-0 bg-black/40" />

                <span className="relative px-2 text-center text-sm font-extrabold leading-tight text-white drop-shadow sm:text-xl">
                  {cat.label}
                </span>
              </Link>
            </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
