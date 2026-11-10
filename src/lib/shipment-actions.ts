// src/lib/shipment-actions.ts
// Aturan tindakan admin atas pengiriman pesanan yang macet: kapan "Booking ulang" boleh dipakai.
// Murni — tanpa I/O — supaya dipakai SAMA oleh tombol di OMS (tampil/tidak) dan oleh route server
// (menolak/tidak), dan bisa diuji tanpa database.

import type { Order } from '@/types/order'

// Kolom pesanan yang dibutuhkan penilaian. Bentuk Order apa adanya, supaya baris tabel OMS bisa
// langsung dinilai tanpa dipetakan dulu.
export type ShipmentActionInput = Pick<
  Order,
  'status' | 'paymentStatus' | 'trackingNumber' | 'shipmentStatus'
>

// === Booking ulang ===

// Alasan pesanan TIDAK boleh dibooking ulang, atau null bila boleh.
//
// Yang boleh: sudah Lunas, belum dibatalkan, belum ber-resi, dan booking-nya GAGAL (FAILED) atau
// tak pernah berjalan sama sekali (kosong — webhook pembayaran tak sampai, "lunas tanpa resi").
//
// Yang sengaja TIDAK boleh:
//   - DEFERRED: cron mengantar-pickup membookingnya sendiri saat tanggal jemput masuk jendela H+2;
//     membooking lebih awal justru ditolak Mengantar (MGT-85).
//   - BOOKING: pemicu lain sedang memegang kunci. Bila kuncinya tertinggal (fungsi mati di tengah
//     panggilan), resinya mungkin SUDAH terbit di Mengantar — booking lagi berisiko resi ganda dan
//     saldo terpotong dua kali. Jalan keluarnya: cek dashboard Mengantar, lalu catat resinya manual.
//   - Pesanan belum Lunas: booking memotong saldo Mengantar untuk paket yang belum dibayar.
export function rebookBlockReason(order: ShipmentActionInput): string | null {
  if (order.paymentStatus !== 'Lunas') return 'Pesanan belum lunas.'
  if (order.status === 'Dibatalkan') return 'Pesanan sudah dibatalkan.'
  if (order.trackingNumber?.trim()) return 'Pesanan sudah punya resi.'
  // Dikirim/Selesai tanpa resi = pesanan lama yang ditangani di luar sistem; jangan dibooking lagi.
  if (order.status !== 'Diproses') return 'Hanya pesanan berstatus Diproses yang bisa dibooking.'
  if (order.shipmentStatus === 'DEFERRED') {
    return 'Booking ditunda sampai tanggal jemput masuk jendela Mengantar; resi terbit otomatis lewat cron pagi.'
  }
  if (order.shipmentStatus === 'BOOKING') {
    return 'Booking sedang/pernah berjalan dan belum selesai. Cek dashboard Mengantar dulu; bila resinya sudah ada, catat manual.'
  }
  if (order.shipmentStatus && order.shipmentStatus !== 'FAILED') {
    return `Status pengiriman "${order.shipmentStatus}" tidak bisa dibooking ulang.`
  }
  return null
}

// Tombol "Booking ulang" ditampilkan bila aturan di atas mengizinkan.
export function canRebook(order: ShipmentActionInput): boolean {
  return rebookBlockReason(order) === null
}
