// src/lib/payment-provider.ts
// Payment gateway mana yang dipakai. Murni (hanya membaca env & data pesanan), tanpa rahasia.
//
// ── Dua pertanyaan berbeda ──
//   activePaymentProvider()  → gateway untuk tagihan BARU. Dari env PAYMENT_PROVIDER.
//   providerOfOrder(order)   → gateway yang MENERBITKAN tagihan pesanan yang sudah ada.
//
// Keduanya sengaja dipisah. Saat PAYMENT_PROVIDER dipindah dari xendit ke midtrans, pesanan yang
// sudah menunggu bayar di Xendit tetap HARUS dibatalkan & di-refund lewat Xendit — membatalkannya
// lewat Midtrans tak menutup apa pun dan tagihan Xendit-nya tetap bisa dibayar.
//
// ── Kenapa bawaannya xendit ──
// Kode Midtrans masuk sebelum akun Midtrans-nya aktif. Bawaan xendit berarti men-deploy kode ini
// TIDAK mengubah apa pun; pindah gateway adalah satu langkah sadar: isi PAYMENT_PROVIDER=midtrans
// (+ kunci Midtrans) di Vercel lalu redeploy. Kembali ke Xendit = hapus/ubah env itu lagi.

import type { Order } from '@/types/order'

export type PaymentProvider = 'xendit' | 'midtrans'

// Nilai env apa pun selain 'midtrans' (termasuk kosong & salah ketik) → xendit. Salah ketik yang
// diam-diam memilih gateway yang belum dikonfigurasi akan mematikan checkout; yang ini paling
// buruk hanya berarti perpindahan belum terjadi — terlihat di log, tak merusak apa pun.
export function parsePaymentProvider(raw: string | undefined): PaymentProvider {
  return raw?.trim().toLowerCase() === 'midtrans' ? 'midtrans' : 'xendit'
}

export function activePaymentProvider(): PaymentProvider {
  return parsePaymentProvider(process.env.PAYMENT_PROVIDER)
}

// Gateway penerbit tagihan sebuah pesanan, dibaca dari jejak yang ditinggalkan tagihannya:
//   orders.invoice_url    → halaman Snap `app(.sandbox).midtrans.com/...` atau halaman Xendit
//   orders.id_transaksi   → id sesi Xendit `ps-…`
// Tanpa jejak sama sekali (pesanan yang belum pernah ditagih) → gateway yang aktif sekarang, karena
// tagihan pertamanya nanti memang akan diterbitkan gateway itu.
export function providerOfOrder(
  order: Pick<Order, 'invoiceUrl' | 'transactionId'>,
  fallback: PaymentProvider = activePaymentProvider(),
): PaymentProvider {
  const url = order.invoiceUrl?.toLowerCase() ?? ''
  if (url.includes('midtrans.com')) return 'midtrans'
  if (url.includes('xendit.co')) return 'xendit'
  if (order.transactionId?.startsWith('ps-')) return 'xendit'
  return fallback
}
