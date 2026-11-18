// src/lib/refund-deadline.ts
// Tenggat refund OTOMATIS (kembali ke sumber) per gateway & channel — dipakai kartu halaman
// Pengembalian Dana OMS untuk memberi tahu admin sampai kapan tombol "Kembalikan lewat …" masih
// bisa diterima gateway. Murni — tanpa I/O, aman diimpor dari komponen 'use client'.
//
// ── Kenapa perlu ──
// Lewat tenggat, gateway menolak refund otomatis dan uang hanya bisa kembali lewat transfer manual —
// admin perlu tahu SEBELUM terlambat.
//
// ── Sumber angka ──
// Midtrans: tabel resmi "What payment method that have refund feature?"
//   (docs.midtrans.com/docs/what-payment-method-that-have-refund-feature, dibaca 18 Nov 2026).
//   Bila dua halaman Midtrans berbeda (Direct Refund menyebut GoPay 180 hari), dipakai yang TERPENDEK.
//   QRIS bergantung dompet pembeli (GoPay on-us 45, off-us 7, ShopeePay 365) dan pengakuisisinya tak
//   tercatat di pesanan → dipakai 7 hari, kartu memberi catatan.
//   OVO 7 hari = merchant reguler (180 hanya untuk tipe bisnis OTA).
//   ⚠️ Refund DANA pesanan 13 hari pada uji sandbox 18 Nov ditolak "418 Payment provider validation
//   failed", padahal tabel resmi 45 hari — jadi 418 itu BUKAN soal tenggat (penyebabnya ditanyakan
//   ke Midtrans, To-Do Notion). Karena itu tombol refund otomatis tetap tampil walau sudah lewat.
// Xendit: dokumentasi Xendit (lihat komentar lib/payment-method.ts).
//
// Hitungan dimulai dari TANGGAL PESANAN (`date`), bukan tanggal bayar/settle — kolom itu tak ikut
// di data kartu. Tagihan berlaku 24 jam, jadi selisihnya paling banyak sehari dan arahnya
// aman: tenggat yang tampil tak pernah lebih longgar daripada yang sebenarnya.

import { normalizeChannelKey } from '@/lib/payment-method'

const DAY_MS = 86_400_000

// Hari kalender sejak pesanan. undefined = tenggatnya tak diketahui → kartu tak menampilkan apa pun.
export const REFUND_WINDOW_DAYS: Record<'midtrans' | 'xendit', Partial<Record<string, number>>> = {
  midtrans: {
    DANA: 45,
    GOPAY: 45,
    SHOPEEPAY: 365,
    QRIS: 7, // terpendek dari GoPay on-us 45 / off-us 7 / ShopeePay 365
    OVO: 7, // merchant reguler
    CREDIT_CARD: 180, // "maksimal 6 bulan"
    KREDIVO: 14,
    AKULAKU: 180, // "maksimal 6 bulan"
  },
  xendit: {
    OVO: 14,
    DANA: 30,
    LINKAJA: 30,
    QRIS: 30,
    GOPAY: 45,
    SHOPEEPAY: 365,
    CREDIT_CARD: 365,
    CARDS: 365,
  },
}

// Catatan di kartu untuk channel yang angkanya disederhanakan.
const CATATAN: Record<'midtrans' | 'xendit', Partial<Record<string, string>>> = {
  midtrans: {
    QRIS: 'QRIS memakai batas terpendek 7 hari; bisa sampai 45 atau 365 hari tergantung dompet pembeli',
  },
  xendit: {},
}

// Sisa hari ≤ angka ini → kartu berwarna peringatan (bukan sekadar info).
export const REFUND_DEADLINE_WARN_DAYS = 2

export type RefundDeadline = {
  /** ISO tanggal terakhir refund otomatis masih bisa diterima (akhir hari ke-N). */
  deadlineIso: string
  /** Sisa hari kalender; negatif = sudah lewat. */
  daysLeft: number
  state: 'aman' | 'segera' | 'lewat'
  /** Penjelasan bila angkanya disederhanakan (mis. QRIS memakai batas terpendek). */
  catatan?: string
  windowDays: number
}

// Tenggat refund otomatis untuk satu pesanan, atau null bila tenggatnya tak diketahui (metode tak
// tercatat, transfer bank, atau channel yang belum didaftarkan di REFUND_WINDOW_DAYS).
export function refundDeadline(input: {
  gateway?: 'midtrans' | 'xendit'
  paymentMethod?: string | null
  orderDate: string
  nowMs?: number
}): RefundDeadline | null {
  const gateway = input.gateway ?? 'xendit'
  const raw = input.paymentMethod?.trim()
  if (!raw) return null
  const key = normalizeChannelKey(raw)
  const windowDays = REFUND_WINDOW_DAYS[gateway][key]
  if (windowDays === undefined) return null

  const startMs = Date.parse(input.orderDate)
  if (!Number.isFinite(startMs)) return null

  const deadlineMs = startMs + windowDays * DAY_MS
  const nowMs = input.nowMs ?? Date.now()
  const daysLeft = Math.floor((deadlineMs - nowMs) / DAY_MS)
  const state: RefundDeadline['state'] =
    nowMs > deadlineMs ? 'lewat' : daysLeft <= REFUND_DEADLINE_WARN_DAYS ? 'segera' : 'aman'

  return {
    deadlineIso: new Date(deadlineMs).toISOString(),
    daysLeft,
    state,
    catatan: CATATAN[gateway][key],
    windowDays,
  }
}
