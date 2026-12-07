// src/lib/product-page-cache.ts
// Menyegarkan halaman detail SATU produk seketika — SERVER ONLY.
//
// Memakai tag per produk, bukan revalidatePath: alamat halaman memuat nama produk, sedangkan titik
// tulis (stok, pesanan, ulasan) hanya memegang id. Tag dipasang di baca per produk cached-reads.ts.

import { revalidateTag } from 'next/cache'

export function productPageTag(id: string): string {
  return `produk:${id}`
}

// expire 0 = kunjungan berikutnya langsung melihat data baru, bukan salinan lama sekali lagi.
export function revalidateProductPage(id: string): void {
  revalidateTag(productPageTag(id), { expire: 0 })
}
