// src/lib/product-thumb.ts
// Konvensi thumbnail foto produk (tanpa Vercel Image Optimization — sengaja, demi tagihan).
//
// Foto asli disimpan di bucket `product-images` pada `products/<nama>.webp` (1000×1000).
// Thumbnail-nya dibuat sebelumnya (skrip impor & `npm run buat-thumbnail`) di `thumbs/<nama>.webp`,
// maks 400×400 (fit inside), WebP kualitas ~75. Kartu katalog & strip thumbnail cukup memakai ini.
//
// Fungsi di sini MURNI (tanpa jaringan) agar bisa dipakai di server, client, skrip, dan unit test.

/** Ukuran sisi terpanjang thumbnail (px). */
export const THUMB_MAX_SIZE = 400
/** Kualitas WebP thumbnail. */
export const THUMB_QUALITY = 75
/** Folder thumbnail di dalam bucket `product-images`. */
export const THUMB_FOLDER = 'thumbs'
/** Folder foto asli di dalam bucket `product-images`. */
export const ORIGINAL_FOLDER = 'products'

// Cocok: .../product-images/products/<nama>.webp (opsional query string), nama tanpa "/".
const POLA = /\/product-images\/products\/([^/?#]+\.webp)(\?[^#]*)?$/i

/** Path objek thumbnail di bucket untuk path asli `products/<nama>.webp`; null bila tidak cocok. */
export function thumbPath(originalPath: string): string | null {
  const m = /^products\/([^/]+\.webp)$/i.exec(originalPath)
  return m ? `${THUMB_FOLDER}/${m[1]}` : null
}

/**
 * URL thumbnail untuk URL publik foto produk. URL yang tidak mengikuti pola
 * (placeholder lokal, SVG, domain lain, folder lain) dikembalikan apa adanya.
 */
export function thumbUrl(url: string): string
export function thumbUrl(url: string | null | undefined): string | null | undefined
export function thumbUrl(url: string | null | undefined): string | null | undefined {
  if (!url) return url
  const m = POLA.exec(url)
  if (!m) return url
  const awal = url.slice(0, m.index)
  return `${awal}/product-images/${THUMB_FOLDER}/${m[1]}${m[2] ?? ''}`
}

/** True bila URL adalah foto produk asli yang punya (atau seharusnya punya) thumbnail. */
export function hasThumbPattern(url: string | null | undefined): boolean {
  return !!url && POLA.test(url)
}

/** Nama file (`<nama>.webp`) dari URL foto produk asli; null bila tidak cocok pola. */
export function namaFotoDariUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const m = POLA.exec(url)
  return m ? m[1] : null
}
