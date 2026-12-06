// src/lib/catalog-items.ts
// Data ringan untuk katalog /products: hanya field yang dipakai kartu + filter/sort.
//
// Halaman katalog mengirim daftar ini LANGSUNG bersama HTML-nya (29 Okt 2026). Sebelumnya browser
// baru mengambil /api/products/list SETELAH JavaScript selesai dimuat — ±930 KB JSON (semua 317
// produk termasuk yang diarsipkan, lengkap dengan deskripsi & galeri) — sehingga di HP 4G rak
// katalog kosong ±4,5 detik (WebPageTest iPhone 15 / 4G / Singapura: LCP 6,7 dtk).
//
// Fungsi di sini MURNI agar bisa dipakai di server component dan unit test.

import type { CatalogCardProduct, StoredProduct } from '@/types/product'
import { thumbUrl } from '@/lib/product-thumb'
import { tampilDiToko } from '@/lib/khusus-paket'

/** Produk katalog: field kartu (termasuk jumlah terjual) + createdAt untuk urutan "Terbaru". */
export type CatalogItem = CatalogCardProduct & { createdAt: string }

/** Jumlah kartu teratas yang fotonya dimuat paling awal (2 baris di HP). */
export const CATALOG_PRIORITY_COUNT = 4

/** Produk tampil (tidak diarsipkan, bukan khusus isi paket), dipangkas ke field katalog, urut terbaru dulu.
 * `soldCounts` = angka "N terjual" per product id (getCachedDisplaySoldCounts); 0/kosong tak dikirim. */
export function toCatalogItems(
  products: readonly StoredProduct[],
  soldCounts: Readonly<Record<string, number>> = {},
): CatalogItem[] {
  return products
    .filter(tampilDiToko)
    .map((p) => ({
      id: p.id,
      name: p.name,
      originalPrice: p.originalPrice,
      promoPrice: p.promoPrice,
      imageUrl: p.imageUrl,
      category: p.category,
      ...(p.badge ? { badge: p.badge } : {}),
      ...(soldCounts[p.id] > 0 ? { soldCount: soldCounts[p.id] } : {}),
      createdAt: p.createdAt,
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * URL thumbnail kartu teratas pada tampilan bawaan (semua kategori, urut terbaru) — untuk
 * di-preload server. Hanya URL foto produk Supabase (yang punya thumbnail).
 */
export function catalogPriorityImages(items: readonly CatalogItem[], count = CATALOG_PRIORITY_COUNT): string[] {
  return items
    .slice(0, count)
    .map((p) => thumbUrl(p.imageUrl))
    .filter((u): u is string => Boolean(u) && /^https?:\/\//.test(u))
}
