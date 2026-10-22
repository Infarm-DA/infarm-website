// src/lib/mock-db/cached-reads.ts
// Pembungkus baca data BER-CACHE khusus untuk STOREFRONT (halaman publik yang di-render server,
// mis. detail produk /produk/[id]). Memakai unstable_cache Next.js: hasil query Supabase disimpan
// & di-revalidasi tiap 30 detik, ATAU langsung saat mutasi memanggil revalidateTag(tag terkait).
//
// KENAPA terpisah dari fungsi dasar di products.ts/reviews.ts/combos.ts/orders.ts:
// - Fungsi dasar dipakai juga oleh API OMS & pembuatan order yang WAJIB baca data FRESH
//   (mis. validasi stok/harga otoritatif). Membungkus fungsi dasar langsung akan membuat
//   jalur itu ikut ter-cache (berbahaya). Jadi hanya storefront yang memakai wrapper ini.
// - Tanpa cache ini, query Supabase = fetch no-store → memaksa halaman detail jadi dynamic
//   (mengabaikan `export const revalidate`). Dengan cache ini, halaman kembali bisa ISR.
//
// TAG revalidasi (dipanggil dari API mutasi via revalidateTag):
//   'products' → create/update/delete produk, order create/cancel (stok berubah)
//   'reviews'  → review create/reply/visibility
//   'combos'   → combo create/update/delete/toggle
//   'sales'    → order create/cancel (jumlah terjual berubah)
//   'settings' → admin menyimpan pengaturan toko (mis. minimum total belanja)

import { unstable_cache } from 'next/cache'
import { readProducts, getProductById } from './products'
import { getReviewsByProduct, getProductRatingSummary, getRatingSummaryByProduct } from './reviews'
import { readActiveCombosPublic } from './combos'
import { getSalesCountByProduct } from './orders'
import { getVariantsByProduct } from './variants'
import { getMinOrderAmount, getSetting } from './settings'
import { readTerjualChannelLain } from './terjual-channel-lain'
import { mergeSoldCounts, saklarNyala, SAKLAR_TERJUAL_CHANNEL_LAIN } from '@/lib/sold-display'
import type { Product, CatalogCardProduct } from '@/types/product'

// Durasi cache storefront (detik). Data e-commerce tak berubah tiap detik; 30s cukup segar.
const REVALIDATE = 30

// Seluruh produk (untuk peta stok/gambar combo & "dilihat sebelumnya" di detail produk).
export const getCachedProducts = unstable_cache(readProducts, ['storefront-products'], {
  revalidate: REVALIDATE,
  tags: ['products'],
})

// Combo aktif (rekomendasi paket di detail produk). Anon key + RLS (SEC-031), bukan service_role.
// Kunci cache diganti supaya hasil lama dari service_role tak terbaca setelah deploy.
export const getCachedCombos = unstable_cache(readActiveCombosPublic, ['storefront-combos-public'], {
  revalidate: REVALIDATE,
  tags: ['combos'],
})

// Peta jumlah terjual per produk ("N terjual" di detail produk).
export const getCachedSalesCountByProduct = unstable_cache(
  () => getSalesCountByProduct(),
  ['storefront-sales'],
  { revalidate: REVALIDATE, tags: ['sales'] },
)

// Angka "N terjual" yang TAMPIL di kartu & detail produk: website, ditambah penjualan channel lain
// bila saklar tampilkan_terjual_channel_lain nyala (lib/sold-display.ts). JANGAN dipakai untuk
// mengurutkan atau melaporkan — itu tetap getCachedSalesCountByProduct (website saja).
// Saklar diubah lewat SQL (tanpa revalidateTag), jadi perubahannya tampil saat cache 30 dtk habis.
export const getCachedDisplaySoldCounts = unstable_cache(
  async () => {
    const [website, saklar] = await Promise.all([
      getSalesCountByProduct(),
      getSetting(SAKLAR_TERJUAL_CHANNEL_LAIN),
    ])
    const nyala = saklarNyala(saklar)
    return mergeSoldCounts(website, nyala ? await readTerjualChannelLain() : {}, nyala)
  },
  ['storefront-sales-display'],
  { revalidate: REVALIDATE, tags: ['sales', 'settings'] },
)

// Minimum total belanja (store_settings). Jarang berubah tapi dibaca di tiap kunjungan
// keranjang/checkout → cache + tag 'settings' (di-invalidasi saat admin menyimpan pengaturan).
export const getCachedMinOrderAmount = unstable_cache(
  () => getMinOrderAmount(),
  ['storefront-min-order-amount'],
  { revalidate: REVALIDATE, tags: ['settings'] },
)

// Peta ringkasan rating (rata-rata + jumlah) per produk untuk kartu katalog beranda.
// Tag 'reviews' → ikut ter-invalidasi saat ada mutasi ulasan.
export const getCachedRatingSummaryByProduct = unstable_cache(
  () => getRatingSummaryByProduct(),
  ['storefront-rating-all'],
  { revalidate: REVALIDATE, tags: ['reviews'] },
)

// Satu produk berdasarkan id. keyParts menyertakan id agar tiap produk punya entri cache sendiri.
export function getCachedProductById(id: string) {
  return unstable_cache(() => getProductById(id), ['storefront-product', id], {
    revalidate: REVALIDATE,
    tags: ['products'],
  })()
}

// Varian sebuah produk (chip pilihan di detail produk). Kosong bila produk tak bervarian.
// Tag 'variants' untuk revalidasi saat OMS kelola varian nanti (form OMS di luar scope sekarang).
export function getCachedVariantsByProduct(id: string) {
  return unstable_cache(() => getVariantsByProduct(id), ['storefront-variants', id], {
    revalidate: REVALIDATE,
    tags: ['variants'],
  })()
}

// Ulasan tampil untuk satu produk.
export function getCachedReviewsByProduct(id: string) {
  return unstable_cache(() => getReviewsByProduct(id), ['storefront-reviews', id], {
    revalidate: REVALIDATE,
    tags: ['reviews'],
  })()
}

// Ringkasan rating (skor + jumlah) untuk satu produk.
export function getCachedRatingSummary(id: string) {
  return unstable_cache(() => getProductRatingSummary(id), ['storefront-rating', id], {
    revalidate: REVALIDATE,
    tags: ['reviews'],
  })()
}

// Satu halaman "Katalog Terlaris" (produk non-arsip diurut penjualan terbanyak; tie-break terbaru).
// Memakai data BER-CACHE (getCachedProducts + getCachedSalesCountByProduct) → sort/slice di memori
// (murah). Dipakai bersama oleh API infinite-scroll & render server halaman pertama di beranda.
export async function getBestSellingCatalogPage(
  page: number,
  pageSize: number,
): Promise<{ products: CatalogCardProduct[]; hasMore: boolean; page: number }> {
  // `sold` (website) menentukan URUTAN; `shown` hanya angka yang tampil di kartu.
  const [all, sold, shown, ratings] = await Promise.all([
    getCachedProducts(),
    getCachedSalesCountByProduct(),
    getCachedDisplaySoldCounts(),
    getCachedRatingSummaryByProduct(),
  ])
  const active = all.filter((p) => !p.archived)

  const sorted = active
    .map((p, index) => ({ p, index, s: sold[p.id] ?? 0 }))
    .sort((a, b) => b.s - a.s || a.index - b.index)
    .map((x) => x.p)

  const start = page * pageSize
  const slice = sorted.slice(start, start + pageSize)

  // Kirim field kartu produk (buang galeri/stock agar payload ringan) + sosial-proof (terjual/rating)
  const products: CatalogCardProduct[] = slice.map((p) => ({
    id: p.id,
    name: p.name,
    originalPrice: p.originalPrice,
    promoPrice: p.promoPrice,
    imageUrl: p.imageUrl,
    category: p.category,
    badge: p.badge,
    soldCount: shown[p.id] ?? 0,
    rating: ratings[p.id]?.rating ?? 0,
    reviewCount: ratings[p.id]?.reviewCount ?? 0,
  }))

  return { products, hasMore: start + pageSize < sorted.length, page }
}
