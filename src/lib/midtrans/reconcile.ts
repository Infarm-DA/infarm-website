// src/lib/midtrans/reconcile.ts
// Bertanya ke Midtrans SEBELUM penyapu (cron expire-orders) menyentuh pesanan Midtrans. SERVER ONLY.
//
// ── Masalah yang ditutup ──
// Penyapu menutup pesanan berdasarkan UMUR (`created_at` + 24 jam), tanpa bertanya ke gateway. Untuk
// Xendit itu dulu dianggap cukup karena callback-nya jalur utama. Terbukti berbahaya untuk Midtrans
// 2026-10-21: INV-20261021-S6W6VGX9 berstatus Settlement Rp79.080 di dashboard Midtrans, tapi PENDING
// di database — dibayar saat Payment Notification URL masih kosong, dan log notifikasinya hanya memuat
// email ke pembeli (tak ada tombol kirim ulang). Tanpa pemeriksaan ini, penyapu akan MEMBATALKAN
// pesanan yang uangnya sudah masuk dan melepas stoknya. Hal yang sama terjadi di production setiap kali
// satu notifikasi hilang (gangguan jaringan, deploy, URL salah).
//
// ── Keputusan ──
//   sudah lunas di Midtrans           → 'paid'  : tandai Lunas lewat jalur yang SAMA dengan webhook
//   belum pernah ada transaksi (404)  → 'expire': pembeli tak pernah memilih metode, aman ditutup
//   expire / cancel / deny / failure  → 'expire'
//   masih pending (mis. VA menunggu)  → 'close-then-expire': tutup transaksinya dulu di Midtrans, BARU
//                                       pesanan dibatalkan — kalau tidak, pembeli masih bisa membayar
//                                       VA untuk pesanan yang stoknya sudah dilepas
//   status tak terbaca / kurang bayar / refund / tak dikenal → 'skip': JANGAN sentuh, coba lagi besok.
//     Menunda satu hari jauh lebih murah daripada membatalkan pesanan yang mungkin sudah dibayar.

import 'server-only'

import { getTransactionStatusByAny, expireTransaction, type StatusResult } from '@/lib/midtrans/transaction'
import { resolveMidtransOutcome, type MidtransTransaction } from '@/lib/midtrans/notification'

export type ReconcileDecision =
  | { action: 'paid'; transaction: MidtransTransaction }
  | { action: 'expire' }
  | { action: 'close-then-expire' }
  | { action: 'skip'; reason: string }

// MURNI — keputusan dari jawaban Get Status + nominal tagihan DB. Diekspor untuk unit test.
export function decideBeforeExpire(status: StatusResult, expectedAmount: number): ReconcileDecision {
  if (!status.ok) {
    if (status.reason === 'not-found') return { action: 'expire' }
    return { action: 'skip', reason: `MIDTRANS_STATUS_UNAVAILABLE:${status.reason}` }
  }

  const outcome = resolveMidtransOutcome(status.transaction, expectedAmount)
  switch (outcome.kind) {
    case 'paid':
      return { action: 'paid', transaction: status.transaction }
    case 'failed':
      return { action: 'expire' }
    case 'attempt-failed':
      // deny/failure = percobaan terakhir ditolak; transaksinya sendiri sudah tak bisa dibayar.
      return { action: 'expire' }
    case 'pending':
      return { action: 'close-then-expire' }
    case 'underpaid':
      return { action: 'skip', reason: 'AMOUNT_MISMATCH' }
    case 'refund':
      return { action: 'skip', reason: 'REFUNDED_AT_MIDTRANS' }
    case 'ignored':
      return { action: 'skip', reason: `UNKNOWN_STATUS:${outcome.rawStatus}` }
  }
}

// Status terkini + keputusan untuk satu pesanan Midtrans. Untuk 'close-then-expire', transaksinya
// SUDAH dicoba ditutup di sini: berhasil → 'expire'; ternyata sudah lunas → dibaca ulang; gagal → 'skip'.
// `transactionId` = orders.id_transaksi. Sebelum pembeli memilih metode isinya token Snap (tak
// dikenal Get Status); begitu notifikasi `pending` pertama tiba, webhook menimpanya dengan
// transaction_id Midtrans (rememberTransactionId di route webhook). Itulah yang membuat pesanan DANA
// — yang TAK BISA dicari lewat order_id — tetap terbaca di sini dan tidak dibatalkan walau sudah
// dibayar (INV-20261021-BHQEA8GD/YCZAJXW3, INV-20261022-QN6H3A2P).
//
// Sisa celah yang diterima: bila SEMUA notifikasi DANA sebuah pesanan hilang (termasuk `pending`),
// order_id tetap 404 dan pesanan dibatalkan setelah 24 jam. Pembayaran yang tiba sesudahnya
// tertangkap webhook sebagai "dibayar setelah dibatalkan" dan masuk daftar Pengembalian Dana.
export async function reconcileBeforeExpire(orderId: string, expectedAmount: number, transactionId?: string): Promise<ReconcileDecision> {
  const decision = decideBeforeExpire(await getTransactionStatusByAny([orderId, transactionId]), expectedAmount)
  if (decision.action !== 'close-then-expire') return decision

  const closed = await expireTransaction(orderId, transactionId)
  if (closed.ok) return { action: 'expire' }
  if (closed.reason === 'already-settled') {
    // Dibayar tepat di sela-sela pembacaan dan penutupan — baca ulang supaya tercatat Lunas.
    const again = decideBeforeExpire(await getTransactionStatusByAny([orderId, transactionId]), expectedAmount)
    return again.action === 'paid' ? again : { action: 'skip', reason: 'SETTLED_DURING_CLOSE' }
  }
  return { action: 'skip', reason: `MIDTRANS_CLOSE_FAILED:${closed.reason}` }
}
