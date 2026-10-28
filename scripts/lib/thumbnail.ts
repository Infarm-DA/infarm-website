// scripts/lib/thumbnail.ts
// Pembuat thumbnail foto produk untuk skrip lokal (impor-produk & buat-thumbnail). Konvensi path
// & ukuran ada di src/lib/product-thumb.ts — storefront memuat thumbnail lewat ThumbImage dan
// kembali ke foto asli bila thumbnail belum ada.
//
// sharp hanya devDependency → modul ini KHUSUS skrip lokal, jangan diimpor dari kode Next.

import sharp from 'sharp'
import { THUMB_MAX_SIZE, THUMB_QUALITY } from '@/lib/product-thumb'

/** Ubah foto (biasanya WebP 1000–1200 px) menjadi thumbnail WebP maks. 400×400, rasio dijaga. */
export function buatThumbnail(bytes: Uint8Array | Buffer): Promise<Buffer> {
  return sharp(bytes, { failOn: 'error' })
    .resize({ width: THUMB_MAX_SIZE, height: THUMB_MAX_SIZE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: THUMB_QUALITY })
    .toBuffer()
}
