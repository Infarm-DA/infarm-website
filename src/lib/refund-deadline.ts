// src/lib/refund-deadline.ts
// Tenggat refund OTOMATIS (kembali ke sumber) per gateway & channel — dipakai kartu halaman
// Pengembalian Dana OMS untuk memberi tahu admin sampai kapan tombol "Kembalikan lewat …" masih
// bisa diterima gateway. Murni — tanpa I/O, aman diimpor dari komponen 'use client'.
//
// ── Kenapa perlu ──
// Uji 18 Nov 2026 (preview, Midtrans sandbox): refund DANA untuk pesanan yang dibayar HARI ITU
// berhasil, tetapi untuk pesanan berumur 13 hari ditolak "418 Payment provider validation failed".
// Lewat tenggat, uang hanya bisa kembali lewat transfer manual — admin perlu tahu SEBELUM terlambat.
//
// ── Angka yang belum pasti ──
// Tenggat DANA di Midtrans BELUM dikonfirmasi Midtrans (To-Do Notion "tanyakan Midtrans: batas
// waktu refund DANA (418)…"). Nilai di bawah ditandai SEMENTARA; karena itu kartu hanya
// MEMPERINGATKAN, tombol refund otomatis tetap tampil. Ganti angkanya begitu jawaban datang.
// Angka Xendit berasal dari dokumentasi Xendit (lihat komentar lib/payment-method.ts).
//
// Hitungan dimulai dari TANGGAL PESANAN (`date`), bukan tanggal bayar — kolom tanggal bayar tak
// ikut di data kartu. Tagihan berlaku 24 jam, jadi selisihnya paling banyak sehari dan arahnya
// aman: tenggat yang tampil tak pernah lebih longgar daripada yang sebenarnya.

import { normalizeChannelKey } from '@/lib/payment-method'

const DAY_MS = 86_400_000

// Hari kalender sejak pesanan. undefined = tenggatnya tak diketahui → kartu tak menampilkan apa pun.
export const REFUND_WINDOW_DAYS: Record<'midtrans' | 'xendit', Partial<Record<string, number>>> = {
  midtrans: {
    // SEMENTARA — belum dikonfirmasi Midtrans. Terbukti: 0 hari diterima, 13 hari ditolak (418).
    DANA: 7,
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

// Channel yang angkanya masih dugaan — kartu menambahkan kata "perkiraan".
const PROVISIONAL: Record<'midtrans' | 'xendit', ReadonlySet<string>> = {
  midtrans: new Set(['DANA']),
  xendit: new Set(),
}

// Sisa hari ≤ angka ini → kartu berwarna peringatan (bukan sekadar info).
export const REFUND_DEADLINE_WARN_DAYS = 2

export type RefundDeadline = {
  /** ISO tanggal terakhir refund otomatis masih bisa diterima (akhir hari ke-N). */
  deadlineIso: string
  /** Sisa hari kalender; negatif = sudah lewat. */
  daysLeft: number
  state: 'aman' | 'segera' | 'lewat'
  /** true bila angka tenggatnya belum dikonfirmasi gateway. */
  provisional: boolean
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
    provisional: PROVISIONAL[gateway].has(key),
    windowDays,
  }
}
