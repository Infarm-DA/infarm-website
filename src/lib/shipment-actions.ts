// src/lib/shipment-actions.ts
// Aturan tindakan admin atas pengiriman pesanan yang macet: kapan "Booking ulang" dan "Catat resi
// manual" boleh dipakai, serta validasi isian resi manual.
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

// === Catat resi manual ===
//
// Untuk paket yang dibooking DI LUAR sistem (biasanya lewat dashboard Mengantar) saat sistem tak
// bisa membookingnya sendiri: kurir menolak rute (MGT-81), saldo Mengantar kurang lalu dibayar di
// dashboard, atau Mengantar bermasalah menjelang batas 15.30. Resinya dicatat supaya pembeli bisa
// melacak, notifikasi "Booking gagal" hilang, dan pesanan TETAP Diproses sampai kurir memindai paket.
//
// Sebelumnya satu-satunya jalan adalah mengubah status ke "Dikirim": status maju sebelum paket
// dijemput, tanda FAILED tetap menyala, dan _id Mengantar tak tersimpan.

// Status pengiriman yang boleh ditimpa resi manual. BOOKING ikut, berbeda dengan booking ulang:
// kunci yang tertinggal justru kasus utamanya — admin sudah memastikan resinya di dashboard Mengantar.
const MANUAL_FROM_STATUSES: ReadonlyArray<Order['shipmentStatus']> = [undefined, 'FAILED', 'DEFERRED', 'BOOKING']

// Alasan resi TIDAK boleh dicatat manual, atau null bila boleh.
export function manualShipmentBlockReason(order: ShipmentActionInput): string | null {
  if (order.paymentStatus !== 'Lunas') return 'Pesanan belum lunas.'
  if (order.status === 'Dibatalkan') return 'Pesanan sudah dibatalkan.'
  if (order.status !== 'Diproses') return 'Hanya pesanan berstatus Diproses yang bisa dicatat resinya.'
  if (order.trackingNumber?.trim()) return 'Pesanan sudah punya resi.'
  if (!MANUAL_FROM_STATUSES.includes(order.shipmentStatus)) {
    return `Status pengiriman "${order.shipmentStatus}" tidak bisa dicatat manual.`
  }
  return null
}

export function canRecordManualShipment(order: ShipmentActionInput): boolean {
  return manualShipmentBlockReason(order) === null
}

export type ManualShipmentInput = {
  courier: string
  service: string
  trackingNumber: string
  pickupDate?: string // YYYY-MM-DD (WIB) — tanggal jemput yang dipilih di dashboard Mengantar
  mengantarObjectId?: string // _id Mengantar — supaya penjemputan bisa dihapus otomatis saat batal
}

export type ManualShipmentValidation =
  | { ok: true; value: ManualShipmentInput }
  | { ok: false; error: string }

const POLA_RESI = /^[A-Za-z0-9-]{6,40}$/
const POLA_TANGGAL = /^\d{4}-\d{2}-\d{2}$/
const POLA_OBJECT_ID = /^[a-f0-9]{24}$/i

function teks(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

// Memeriksa isian form. Dipakai server (otoritatif) dan form OMS (pesan lebih awal).
export function validateManualShipment(raw: Record<string, unknown>): ManualShipmentValidation {
  const courier = teks(raw.courier)
  const service = teks(raw.service)
  // Spasi di tengah dibuang: resi sering tersalin dari PDF/WhatsApp dengan spasi pemisah.
  const trackingNumber = teks(raw.trackingNumber).replace(/\s+/g, '')
  const pickupDate = teks(raw.pickupDate)
  const mengantarObjectId = teks(raw.mengantarObjectId).toLowerCase()

  if (!courier || courier.length > 50) return { ok: false, error: 'Nama ekspedisi wajib diisi (maks. 50 karakter).' }
  if (!service || service.length > 50) return { ok: false, error: 'Jenis layanan wajib diisi (maks. 50 karakter).' }
  if (!POLA_RESI.test(trackingNumber)) {
    return { ok: false, error: 'No. resi wajib diisi: 6–40 huruf, angka, atau tanda hubung.' }
  }
  if (pickupDate && (!POLA_TANGGAL.test(pickupDate) || Number.isNaN(Date.parse(`${pickupDate}T00:00:00Z`)))) {
    return { ok: false, error: 'Tanggal jemput tidak valid.' }
  }
  if (mengantarObjectId && !POLA_OBJECT_ID.test(mengantarObjectId)) {
    return { ok: false, error: 'ID Mengantar harus 24 karakter heksadesimal (kosongkan bila tak tahu).' }
  }

  return {
    ok: true,
    value: {
      courier,
      service,
      trackingNumber,
      ...(pickupDate ? { pickupDate } : {}),
      ...(mengantarObjectId ? { mengantarObjectId } : {}),
    },
  }
}
