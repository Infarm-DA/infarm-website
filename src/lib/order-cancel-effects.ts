// src/lib/order-cancel-effects.ts
// SATU pintu efek pembatalan pesanan (audit PR 2, 16 Nov 2026). Dulu blok yang sama — kembalikan
// stok, lepas kuota promo, tutup tagihan, tandai refund, segarkan cache — disalin di lima tempat:
// update-status (OMS), cancel (tautan token), cancel-by-phone, bulk-cancel, dan penyapu kedaluwarsa.
// Perbaikan seperti audit U4 (stok gagal kembali) dulu harus diulang di setiap salinan.
//
// PRASYARAT untuk semua fungsi di sini: pemanggil SUDAH memenangkan perubahan status ke Dibatalkan
// (compare-and-swap / klaim bersyarat). Fungsi ini tak memeriksa ulang — memanggilnya dua kali
// untuk pesanan yang sama mengembalikan stok dua kali (SEC-020).
//
// Penghapusan penjemputan Mengantar SENGAJA tidak di sini: hanya jalur OMS yang boleh menyentuh
// pesanan ber-resi, dan ia dijalankan pemanggilnya paling akhir (lihat update-status).
import 'server-only'

import { revalidatePath, revalidateTag } from 'next/cache'
import { revalidateProductPage } from '@/lib/product-page-cache'
import { markRefundNeeded } from '@/lib/mock-db/orders'
import { releasePromoQuota } from '@/lib/mock-db/promotions'
import { expireInvoiceForCancelledOrder, type InvoiceExpiryReport } from '@/lib/order-invoice-expiry'
import { returnCancelledOrderStock } from '@/lib/order-stock-return'
import type { Order } from '@/types/order'

// === Lepas yang ditahan pesanan ===

// Mengembalikan stok ke gudang pemenuh (beserta riwayat mutasinya; yang gagal ditandai untuk
// dicoba ulang, audit U4) lalu melepas kuota promo yang dipakai pesanan ini (idempoten).
// Dipakai sendirian oleh penyapu kedaluwarsa: tagihannya sudah mati di gateway dan pesanannya
// belum pernah lunas, jadi tak ada tagihan yang perlu ditutup maupun refund yang perlu ditandai.
export async function releaseCancelledOrderHolds(order: Order): Promise<void> {
  await returnCancelledOrderStock(order)
  await releasePromoQuota(order.orderId)
}

// === Efek lengkap pembatalan ===

export type CancellationEffects = {
  // Hasil menutup tagihan yang mungkin masih hidup (Xendit/Midtrans).
  invoiceExpiry: InvoiceExpiryReport
  // true = pesanan sudah LUNAS saat dibatalkan → uang pembeli masih di kita, sudah ditandai refund.
  perluRefund: boolean
}

// Efek pembatalan oleh manusia (admin, pembeli lewat tautan/telepon, batal massal), berurutan:
//   1. stok & kuota promo kembali   — keadaan kita sendiri, didahulukan
//   2. tagihan yang masih hidup ditutup — supaya pembeli tak bisa membayar pesanan yang sudah batal
//      (uang lewat VA tak bisa dikembalikan otomatis). Pesanan lunas otomatis dilewati.
//   3. pesanan LUNAS ditandai perlu refund — keadaan yang paling mudah terlupakan
// Kegagalan menutup tagihan tidak melempar; tercatat di kolom invoice_expire_error untuk admin.
export async function applyCancellationEffects(order: Order): Promise<CancellationEffects> {
  await releaseCancelledOrderHolds(order)
  const invoiceExpiry = await expireInvoiceForCancelledOrder(order)
  const perluRefund = order.paymentStatus === 'Lunas'
  if (perluRefund) await markRefundNeeded(order.orderId)
  return { invoiceExpiry, perluRefund }
}

// === Segarkan cache ===

// Menyegarkan cache toko & dashboard setelah stok kembali. Dipisah dari efek di atas supaya
// pemanggil yang menutup banyak pesanan sekaligus (penyapu, batal massal) cukup memanggilnya
// SEKALI di akhir dengan gabungan produk yang tersentuh, bukan sekali per pesanan.
export function revalidateAfterCancellation(productIds: string[]): void {
  revalidatePath('/')
  revalidatePath('/products')
  for (const id of new Set(productIds)) revalidateProductPage(id)
  revalidateTag('products', 'max')
  // Stok varian dibaca dari cache bertanda 'variants' (cached-reads.ts) — ikut disegarkan.
  revalidateTag('variants', 'max')
  revalidateTag('sales', 'max')
  revalidatePath('/oms/dashboard')
}
