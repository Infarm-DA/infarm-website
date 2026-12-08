// src/lib/data/categories.ts
// Sumber tunggal daftar kategori produk (slug + label tampilan).
// Dipakai bersama oleh grid kategori beranda, kapsul filter, dan judul katalog.

import type { ProductCategory } from '@/types/product'

export type CategoryOption = {
  slug: ProductCategory
  label: string
}

// Urutan kategori sesuai tampilan di beranda & kapsul filter.
// Label diganti tim sales 2026-12-03; slug SENGAJA tetap (tersimpan di products.category + CHECK
// constraint DB, nama berkas banner, dan URL ?category= yang sudah dibagikan/terindeks).
// Mengganti nama tampilan cukup di sini — jangan ikut mengganti slug.
export const PRODUCT_CATEGORIES: CategoryOption[] = [
  { slug: 'paket', label: 'Paket Berkebun' },
  { slug: 'media-tanam', label: 'Media Tanam' },
  { slug: 'fertilizer', label: 'Nutrisi' },
  { slug: 'garden-tools', label: 'Alat Berkebun' },
  { slug: 'hidroponik', label: 'Hidroponik' },
  { slug: 'bag', label: 'Planter Bag' },
  { slug: 'benih-bca', label: 'Benih Premium' },
  { slug: 'pot', label: 'Pot Tanaman' },
]

// Mencari label tampilan dari slug kategori (atau undefined bila slug tak dikenal)
export function getCategoryLabel(slug: string | null): string | undefined {
  return PRODUCT_CATEGORIES.find((c) => c.slug === slug)?.label
}
