// src/lib/data/categories.ts
// Sumber tunggal daftar kategori produk (slug + label tampilan).
// Dipakai bersama oleh grid kategori beranda, kapsul filter, dan judul katalog.

import type { ProductCategory } from '@/types/product'

export type CategoryOption = {
  slug: ProductCategory
  label: string
}

// Urutan kategori sesuai tampilan di beranda & kapsul filter
export const PRODUCT_CATEGORIES: CategoryOption[] = [
  { slug: 'paket', label: 'Paket' },
  { slug: 'media-tanam', label: 'Media Tanam' },
  { slug: 'fertilizer', label: 'Fertilizer' },
  { slug: 'garden-tools', label: 'Garden Tools' },
  { slug: 'hidroponik', label: 'Hidroponik' },
  { slug: 'bag', label: 'Bag' },
  { slug: 'benih-bca', label: 'Benih BCA' },
  { slug: 'pot', label: 'Pot' },
]

// Mencari label tampilan dari slug kategori (atau undefined bila slug tak dikenal)
export function getCategoryLabel(slug: string | null): string | undefined {
  return PRODUCT_CATEGORIES.find((c) => c.slug === slug)?.label
}
