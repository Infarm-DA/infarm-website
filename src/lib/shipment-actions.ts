// src/lib/shipment-actions.ts
// Aturan tindakan admin atas pengiriman pesanan yang macet: kapan "Booking ulang" dan "Catat resi
// manual" boleh dipakai, serta validasi isian resi manual.
// Murni — tanpa I/O — supaya dipakai SAMA oleh tombol di OMS (tampil/tidak) dan oleh route server
// (menolak/tidak), dan bisa diuji tanpa database.

import type { Order } from '@/types/order'
import { isUnpaidBalanceError, UNPAID_BALANCE_STEPS } from '@/lib/mengantar-order-doc'

// Kolom pesanan yang dibutuhkan penilaian. Bentuk Order apa adanya, supaya baris tabel OMS bisa
// langsung dinilai tanpa dipetakan dulu.
export type ShipmentActionInput = Pick<
  Order,
  | 'status'
  | 'paymentStatus'
  | 'trackingNumber'
  | 'shipmentStatus'
  | 'shipmentBookingStartedAt'
  | 'shipmentError'
  | 'mengantarOrderId'
  | 'mengantarBatchId'
>

// === Masa berlaku kunci booking (audit U5) ===

// Kunci BOOKING yang lebih tua dari ini dianggap milik pemanggil yang sudah mati. Jauh di atas batas
// durasi webhook (maxDuration 60 dtk) dan timeout POST /order Mengantar (±12 dtk), jadi pemegang
// kunci yang masih hidup tak mungkin disalip.
export const SHIPMENT_BOOKING_STALE_MS = 10 * 60_000

// true bila kunci BOOKING pesanan ini sudah basi. Kunci tanpa waktu (dipasang sebelum migration
// 20261119120000) TIDAK dianggap basi: umurnya tak diketahui, jadi tetap ditangani manual.
export function isBookingLockStale(
  order: Pick<Order, 'shipmentStatus' | 'shipmentBookingStartedAt'>,
  nowMs: number = Date.now(),
): boolean {
  if (order.shipmentStatus !== 'BOOKING' || !order.shipmentBookingStartedAt) return false
  const mulai = Date.parse(order.shipmentBookingStartedAt)
  return Number.isFinite(mulai) && nowMs - mulai > SHIPMENT_BOOKING_STALE_MS
}

// === Melanjutkan booking dari callback ulangan (audit U5) ===

// true bila pesanan Lunas & Diproses belum ber-resi dan booking-nya tak pernah tuntas: belum pernah
// dimulai (fungsi mati di antara tanda Lunas dan kunci booking) atau masih terkunci BOOKING. FAILED
// dan DEFERRED sengaja TIDAK: yang pertama menunggu keputusan admin (Booking ulang), yang kedua
// dibooking cron pagi. Dipanggil webhook pembayaran HANYA untuk callback yang datang setelah pesanan
// Lunas — bukan dari cabang kalah-balapan, di mana callback kembarnya sedang membooking saat itu juga.
export function needsBookingResume(
  order: Pick<Order, 'paymentStatus' | 'status' | 'trackingNumber' | 'shipmentStatus'>,
): boolean {
  return (
    order.paymentStatus === 'Lunas' &&
    order.status === 'Diproses' &&
    !order.trackingNumber?.trim() &&
    (order.shipmentStatus === undefined || order.shipmentStatus === 'BOOKING')
  )
}

// === Booking ulang ===

// Alasan pesanan TIDAK boleh dibooking ulang, atau null bila boleh.
//
// Yang boleh: sudah Lunas, belum dibatalkan, belum ber-resi, dan booking-nya GAGAL (FAILED) atau
// tak pernah berjalan sama sekali (kosong — webhook pembayaran tak sampai, "lunas tanpa resi").
//
// Yang sengaja TIDAK boleh:
//   - DEFERRED: cron mengantar-pickup membookingnya sendiri saat tanggal jemput masuk jendela H+2;
//     membooking lebih awal justru ditolak Mengantar (MGT-85).
//   - BOOKING yang masih baru: pemicu lain sedang memegang kunci. Kunci yang sudah BASI (fungsi mati
//     di tengah panggilan, lihat isBookingLockStale) BOLEH dibooking ulang: resinya mungkin sudah
//     terbit di Mengantar, tapi POST /order memakai kunci idempotensi yang sama sehingga Mengantar
//     mengembalikan order itu alih-alih menerbitkan resi kedua. Kunci tanpa waktu (sebelum
//     migration 20261119120000) tetap ditolak: cek dashboard Mengantar, lalu catat resinya manual.
//   - Pesanan belum Lunas: booking memotong saldo Mengantar untuk paket yang belum dibayar.
export function rebookBlockReason(order: ShipmentActionInput, nowMs: number = Date.now()): string | null {
  if (order.paymentStatus !== 'Lunas') return 'Pesanan belum lunas.'
  if (order.status === 'Dibatalkan') return 'Pesanan sudah dibatalkan.'
  if (order.trackingNumber?.trim()) return 'Pesanan sudah punya resi.'
  // Dikirim/Selesai tanpa resi = pesanan lama yang ditangani di luar sistem; jangan dibooking lagi.
  if (order.status !== 'Diproses') return 'Hanya pesanan berstatus Diproses yang bisa dibooking.'
  // Saldo Mengantar kurang (MGT-91): pesanannya SUDAH ada di Mengantar berstatus Belum Dibayar.
  // Booking ulang memakai kunci idempotensi yang sama → Mengantar hanya memutar ulang jawaban tanpa
  // resi itu (24 jam), dan dengan kunci baru justru membuat pesanan KEDUA. Jalan keluarnya membayar
  // di dashboard lalu "Cek resi di Mengantar".
  if (order.shipmentStatus === 'FAILED' && isUnpaidBalanceError(order.shipmentError)) {
    return UNPAID_BALANCE_STEPS
  }
  if (order.shipmentStatus === 'DEFERRED') {
    return 'Booking ditunda sampai tanggal jemput masuk jendela Mengantar; resi terbit otomatis lewat cron pagi.'
  }
  if (order.shipmentStatus === 'BOOKING' && !isBookingLockStale(order, nowMs)) {
    return order.shipmentBookingStartedAt
      ? 'Booking sedang berjalan. Tunggu 10 menit; bila resi belum terbit, tombol Booking ulang bisa dipakai.'
      : 'Booking sedang/pernah berjalan dan belum selesai. Cek dashboard Mengantar dulu; bila resinya sudah ada, catat manual.'
  }
  if (order.shipmentStatus && order.shipmentStatus !== 'FAILED' && order.shipmentStatus !== 'BOOKING') {
    return `Status pengiriman "${order.shipmentStatus}" tidak bisa dibooking ulang.`
  }
  return null
}

// Tombol "Booking ulang" ditampilkan bila aturan di atas mengizinkan.
export function canRebook(order: ShipmentActionInput): boolean {
  return rebookBlockReason(order) === null
}

// === Cek resi di Mengantar (saldo kurang, MGT-91) ===
//
// Untuk pesanan yang booking-nya berakhir "Belum Dibayar" di Mengantar karena saldo kurang. Setelah
// admin mengisi saldo dan menekan Bayar Pesanan di dashboard Mengantar, resinya terbit DI SANA —
// tapi tak pernah sampai ke kita: webhook status mencari pesanan lewat resi, sedangkan kita belum
// punya resinya. Tombol ini membaca pesanan itu lewat ORDER_ID (GET /order?order_id=, operasi BACA:
// gratis, tanpa efek samping) lalu mencatat resinya.

// Alasan "Cek resi di Mengantar" TIDAK boleh dipakai, atau null bila boleh.
export function checkMengantarAwbBlockReason(order: ShipmentActionInput): string | null {
  if (order.paymentStatus !== 'Lunas') return 'Pesanan belum lunas.'
  if (order.status === 'Dibatalkan') return 'Pesanan sudah dibatalkan.'
  if (order.status !== 'Diproses') return 'Hanya pesanan berstatus Diproses yang bisa dicek resinya.'
  if (order.trackingNumber?.trim()) return 'Pesanan sudah punya resi.'
  if (order.shipmentStatus !== 'FAILED' || !isUnpaidBalanceError(order.shipmentError)) {
    return 'Hanya untuk pesanan yang tertahan karena saldo Mengantar tidak cukup.'
  }
  if (!order.mengantarOrderId?.trim()) {
    return 'Nomor pesanan Mengantar (ORDER_ID) tidak tersimpan. Cek di dashboard Mengantar, lalu Catat resi manual.'
  }
  return null
}

export function canCheckMengantarAwb(order: ShipmentActionInput): boolean {
  return checkMengantarAwbBlockReason(order) === null
}

// === Bayar & terbitkan resi (saldo kurang, lapis 1) ===
//
// Membayar pesanan Belum Dibayar yang SUDAH ada di Mengantar lewat POST /order/pay-unpaid, sehingga
// admin tak perlu membuka dashboard Mengantar. Tak pernah membuat pesanan baru, dan batch yang sudah
// lunas dilewati Mengantar (tak ditagih dua kali). Butuh batch_id dari jawaban booking.

// Alasan "Bayar & terbitkan resi" TIDAK boleh dipakai, atau null bila boleh.
export function payUnpaidBlockReason(order: ShipmentActionInput): string | null {
  const dasar = checkMengantarAwbBlockReason(order)
  if (dasar && !dasar.startsWith('Nomor pesanan Mengantar')) return dasar
  if (!order.mengantarBatchId?.trim()) {
    return 'Batch Mengantar tidak tersimpan, jadi tak bisa dibayar dari OMS. Bayar di dashboard Mengantar (Riwayat Pesanan → Bayar Pesanan), lalu Cek resi.'
  }
  return null
}

export function canPayUnpaid(order: ShipmentActionInput): boolean {
  return payUnpaidBlockReason(order) === null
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
