// src/lib/order-bulk-cancel.ts
// Aturan MURNI "batalkan pesanan terpilih" di halaman Pesanan OMS — dipakai klien (menghitung
// berapa yang bisa dibatalkan sebelum admin menekan tombol) DAN server (yang otoritatif; selalu
// dinilai ulang dari baris database terbaru, bukan dari data yang dikirim klien).
//
// ── Kenapa hanya pesanan BELUM DIBAYAR ──
// Membatalkan pesanan Lunas memicu pengembalian dana dan penghapusan penjemputan kurir di
// Mengantar (permanen). Kesalahan centang pada 5 pesanan Lunas = 5 refund + 5 resi mati. Pesanan
// seperti itu tetap dibatalkan SATU PER SATU lewat tombol "Detail", supaya setiap keputusan yang
// menyangkut uang pembeli dibuat dengan sadar (keputusan pemilik 12 Nov 2026).

import type { Order } from '@/types/order'

// Batas jumlah pesanan per permintaan. Tiap pesanan bisa memanggil API gateway pembayaran untuk
// menutup tagihannya (±0,5 dtk), dan permintaannya diproses berurutan — 50 masih jauh di bawah
// batas durasi fungsi. Lebih dari itu: pilih ulang setelah batch pertama selesai.
export const MAX_BULK_CANCEL = 50

export type BulkCancelBlocker =
  | 'BUKAN_MENUNGGU_PEMBAYARAN'
  | 'SUDAH_LUNAS'
  | 'ADA_PENGIRIMAN'

// Alasan yang ditampilkan ke admin untuk pesanan yang dilewati.
export const BULK_CANCEL_BLOCKER_LABEL: Record<BulkCancelBlocker, string> = {
  BUKAN_MENUNGGU_PEMBAYARAN: 'status bukan Menunggu Pembayaran',
  SUDAH_LUNAS: 'sudah Lunas — batalkan lewat tombol Detail',
  ADA_PENGIRIMAN: 'sudah punya pengiriman kurir — batalkan lewat tombol Detail',
}

// null = boleh dibatalkan lewat aksi massal; selain itu = alasan dilewati.
export function bulkCancelBlocker(
  order: Pick<Order, 'status' | 'paymentStatus' | 'trackingNumber' | 'shipmentStatus'>,
): BulkCancelBlocker | null {
  // Lunas diperiksa lebih dulu: status pemenuhan bisa saja masih tertinggal di "Menunggu
  // Pembayaran" sesaat setelah webhook menandai Lunas, dan pesanan itu tetap tak boleh lolos.
  if (order.paymentStatus === 'Lunas') return 'SUDAH_LUNAS'
  if ((order.status ?? 'Menunggu Pembayaran') !== 'Menunggu Pembayaran') return 'BUKAN_MENUNGGU_PEMBAYARAN'
  // Pesanan belum bayar tak semestinya punya resi; kalau ada (data uji, resi manual), jangan sampai
  // aksi massal menyentuh jalur penghapusan penjemputan.
  const adaPengiriman =
    Boolean(order.trackingNumber?.trim()) ||
    order.shipmentStatus === 'BOOKED' ||
    order.shipmentStatus === 'BOOKING' ||
    order.shipmentStatus === 'CANCEL_FAILED'
  if (adaPengiriman) return 'ADA_PENGIRIMAN'
  return null
}

// Membersihkan daftar invoice dari body permintaan: string, dipangkas, tanpa duplikat.
// null = bentuknya salah (bukan array string).
export function parseBulkInvoices(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string')) return null
  return [...new Set((raw as string[]).map((v) => v.trim()).filter(Boolean))]
}
