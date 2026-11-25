// src/app/api/webhooks/midtrans/route.ts
// Notifikasi pembayaran (HTTP Notification) Midtrans. HANYA POST.
// URL ini didaftarkan di dashboard Midtrans: Settings → Configuration → Payment Notification URL
//   https://shop.infarm.co.id/api/webhooks/midtrans
//
// Tanpa requireAdmin(): pemanggilnya Midtrans. Asal notifikasi dibuktikan oleh `signature_key`
// (SHA512 atas order_id + status_code + gross_amount + server key) — diperiksa SEBELUM apa pun.
//
// ── Urutan ──
//   1. Tanda tangan cocok?           tidak → 401
//   2. Baca status TERKINI dari Get Status API (bukan dari payload) — notifikasi Midtrans bisa
//      datang tak berurutan & ganda (docs), status API adalah keadaan transaksi saat ini.
//   3. Terjemahkan status → lunas / gagal / percobaan gagal / abaikan (lib/midtrans/notification.ts)
//   4. Efeknya dijalankan lib/payment-settlement.ts — SAMA PERSIS dengan webhook Xendit: kunci
//      "hanya satu callback yang boleh menandai Lunas", booking kurir, purchase GA4 & Meta.
//
// ── Balasan ──
// Midtrans mengulang untuk respons non-2xx (500 sekali, 503 empat kali, lainnya sampai lima kali
// dengan jeda 2–210 menit) dan menunggu paling lama 15 detik. Sama seperti webhook Xendit, kegagalan
// PERMANEN (pesanan tak dikenal, status yang tak kita tangani) dibalas 200 supaya tak jadi banjir
// retry; non-2xx disimpan untuk yang layak diulang: env kosong / gagal membaca status / gagal tulis DB.

import { NextResponse } from 'next/server'
import { getOrderByOrderId, setOrderTransactionId, settleRefundByReference } from '@/lib/mock-db/orders'
import { handleFailed, handlePaid } from '@/lib/payment-settlement'
import { reportRefundToGa } from '@/lib/ga-refund'
import {
  parseTransaction,
  paymentMethodOf,
  statusMeansPaid,
  resolveMidtransOutcome,
  verifySignature,
  type MidtransTransaction,
} from '@/lib/midtrans/notification'
import { getTransactionStatusByAny } from '@/lib/midtrans/transaction'
import type { Order } from '@/types/order'

// node:crypto + Supabase butuh runtime Node.js, bukan Edge
export const runtime = 'nodejs'

// Notifikasi Lunas menunggu Get Status Midtrans, booking kurir, purchase GA4, dan Meta CAPI sebelum
// membalas. Tanpa batas eksplisit, fungsi bisa dihentikan di tengah booking dan pesanan tertinggal
// Lunas tanpa resi (audit U5). Jumlah timeout terburuknya ±40 dtk (status 12 + POST /time 8 +
// POST /order 12 + GA4 4 + Meta 4) ditambah query database, jadi 60 dtk masih menyisakan ruang.
export const maxDuration = 60

const LOG = '[midtrans-webhook]'

export async function POST(request: Request) {
  const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim()
  if (!serverKey) {
    // Salah konfigurasi KITA → 500 supaya Midtrans mengulang setelah env di-set.
    console.error(`${LOG} MIDTRANS_SERVER_KEY belum di-set di environment`)
    return NextResponse.json({ error: 'Webhook belum dikonfigurasi.' }, { status: 500 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    console.warn(`${LOG} body bukan JSON valid`)
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  // 1) Tanda tangan dulu, isi belakangan — payload yang belum terbukti asli tak boleh diproses.
  const check = verifySignature(body, serverKey)
  if (!check.ok) {
    console.warn(`${LOG} ditolak: tanda tangan ${check.reason}`)
    return NextResponse.json({ error: 'Tanda tangan notifikasi tidak valid.' }, { status: 401 })
  }

  const notified = parseTransaction(body)
  if (!notified) {
    // Tanda tangannya sah tapi tak ada order_id/transaction_status — bukan notifikasi transaksi.
    console.warn(`${LOG} notifikasi sah tanpa order_id/transaction_status — dilewati`)
    return NextResponse.json({ received: true, handled: false, reason: 'UNSUPPORTED_PAYLOAD' })
  }

  // 2) Status TERKINI dari Midtrans, bukan dari payload.
  // transaction_id dulu: DANA hanya bisa dicari lewat transaction_id (lib/midtrans/transaction.ts).
  const status = await getTransactionStatusByAny([notified.transactionId, notified.orderId])
  if (!status.ok) {
    if (status.reason === 'not-found') {
      console.warn(`${LOG} invoice=${notified.orderId} tak dikenal Get Status — dilewati`)
      return NextResponse.json({ received: true, handled: false, reason: 'TRANSACTION_NOT_FOUND' })
    }
    // Gangguan sementara / env → layak diulang.
    console.error(`${LOG} invoice=${notified.orderId} gagal membaca status (${status.reason}): ${status.detail}`)
    return NextResponse.json({ error: 'Gagal membaca status transaksi.' }, { status: 500 })
  }
  // Transaksi yang ditemukan harus terbukti milik notifikasi ini. Dua cara:
  //   - order_id-nya sama (semua metode selain DANA), atau
  //   - ditemukan lewat transaction_id yang SAMA PERSIS dengan payload, nominalnya sama, dan
  //     statusnya sama. DANA: Get Status mengembalikan order_id INTERNAL DANA, bukan nomor invoice
  //     kita (INV-20261022-QN6H3A2P → "A1202610220237543eCI0ou25vID", log 22 Okt 2026).
  // Syarat status sama menutup celah payload yang transaction_id-nya ditukar: notifikasi sah
  // berstatus kedaluwarsa tak bisa dipakai menunjuk transaksi lain yang sudah lunas. Status yang
  // belum sama (notifikasi lebih dulu dari Get Status) → 503 supaya Midtrans mengulang.
  const found = status.transaction
  if (found.orderId !== notified.orderId) {
    const sameTx = Boolean(notified.transactionId) && found.transactionId === notified.transactionId
    if (!sameTx || found.grossAmount !== notified.grossAmount) {
      console.error(`${LOG} invoice=${notified.orderId} Get Status mengembalikan order lain (${found.orderId}) — dilewati`)
      return NextResponse.json({ received: true, handled: false, reason: 'ORDER_MISMATCH' })
    }
    if (found.transactionStatus !== notified.transactionStatus) {
      console.warn(
        `${LOG} invoice=${notified.orderId} (order gateway ${found.orderId}) notifikasi=${notified.transactionStatus} tapi Get Status ${found.transactionStatus} — minta Midtrans mengulang`,
      )
      return NextResponse.json({ error: 'Status transaksi belum sama, kirim ulang.' }, { status: 503 })
    }
  }
  // Mulai di sini nomor invoice KITA yang dipakai — bukan order_id internal gateway.
  const tx = { ...found, orderId: notified.orderId }
  console.log(
    `${LOG} masuk invoice=${tx.orderId} notifikasi=${notified.transactionStatus} terkini=${tx.transactionStatus}` +
      `${tx.fraudStatus ? `/${tx.fraudStatus}` : ''} gross=${tx.grossAmount} tipe=${tx.paymentType ?? '-'}`,
  )

  // 3) Pesanan harus ada. Nominal tagihan dibaca dari DB.
  const order = await getOrderByOrderId(tx.orderId)
  if (!order) {
    console.warn(`${LOG} invoice=${tx.orderId} tak ditemukan di orders`)
    return NextResponse.json({ received: true, handled: false, reason: 'ORDER_NOT_FOUND' })
  }

  const outcome = resolveMidtransOutcome(tx, order.totalAmount)
  switch (outcome.kind) {
    case 'pending':
      // Notifikasi bilang LUNAS, Get Status masih pending: Get Status belum ikut berubah. Terjadi
      // pada DANA (INV-20261021-BHQEA8GD, 21 Okt 2026): Settlement di dashboard Midtrans, tapi
      // pesanan tertahan PENDING karena webhook menjawab 200 STILL_PENDING — dan jawaban 2xx
      // membuat Midtrans BERHENTI mengirim ulang. Jawaban 503 meminta Midtrans mengulang
      // notifikasinya; kiriman berikutnya membaca status yang sudah settlement. Payload tetap
      // tidak dipercaya untuk menandai Lunas — keputusannya tetap dari Get Status.
      if (statusMeansPaid(notified)) {
        console.warn(
          `${LOG} invoice=${tx.orderId} notifikasi=${notified.transactionStatus} tapi Get Status masih ${tx.transactionStatus} — minta Midtrans mengulang`,
        )
        return NextResponse.json({ error: 'Status transaksi belum diperbarui, kirim ulang.' }, { status: 503 })
      }
      await rememberTransactionId(order, tx)
      return NextResponse.json({ received: true, handled: false, reason: 'STILL_PENDING' })

    case 'attempt-failed':
      // Satu percobaan ditolak (deny/failure); halaman Snap masih hidup dan pembeli bisa mencoba
      // metode lain. Pesanan & stok TIDAK disentuh — yang menutupnya hanya expire/cancel atau cron.
      await rememberTransactionId(order, tx)
      console.log(`${LOG} invoice=${tx.orderId} percobaan bayar gagal (${tx.transactionStatus}) — tak ada perubahan`)
      return NextResponse.json({ received: true, handled: false, reason: 'ATTEMPT_FAILED' })

    case 'ignored':
      console.warn(`${LOG} invoice=${tx.orderId} status tak dikenal: ${outcome.rawStatus}`)
      return NextResponse.json({ received: true, handled: false, reason: 'UNKNOWN_STATUS' })

    case 'underpaid':
      console.error(
        `${LOG} invoice=${tx.orderId} KURANG BAYAR: terbayar ${outcome.paidAmount} < tagihan ${outcome.expectedAmount} — pesanan dibiarkan, perlu ditinjau admin`,
      )
      return NextResponse.json({ received: true, handled: false, reason: 'AMOUNT_MISMATCH' })

    case 'refund':
      return handleRefundNotification(tx)

    case 'paid':
      return handlePaid(order, tx.orderId, LOG, tx.transactionId, paymentMethodOf(tx), tx.settlementTime)

    case 'failed':
      return handleFailed(order, tx.orderId, tx.transactionId)
  }
}

// === Jejak transaksi untuk penyapu ===
//
// Menyimpan transaction_id Midtrans ke orders.id_transaksi sejak notifikasi PERTAMA (pembeli baru
// memilih metode), bukan baru saat lunas. Cron expire-orders mencari status lewat order_id DAN id ini;
// untuk DANA hanya id ini yang dikenal Get Status. Tanpa jejak ini, pesanan DANA yang notifikasi
// lunasnya hilang terbaca 404 ("tak pernah memilih metode") lalu DIBATALKAN padahal sudah dibayar.
//
// Tak pernah menggagalkan notifikasi: kalau penyimpanannya gagal, keadaannya sama dengan sebelum
// perbaikan ini — dicatat di log, lalu Midtrans tetap dibalas 200.
async function rememberTransactionId(order: Order, tx: MidtransTransaction) {
  const id = tx.transactionId?.trim()
  if (!id || order.paymentStatus === 'Lunas' || order.transactionId === id) return
  const ok = await setOrderTransactionId(order.orderId, id)
  if (ok) console.log(`${LOG} invoice=${order.orderId} transaction_id ${id} disimpan (tipe=${tx.paymentType ?? '-'})`)
  else console.error(`${LOG} invoice=${order.orderId} GAGAL menyimpan transaction_id ${id}`)
}

// === Notifikasi pengembalian dana ===
//
// Refund Midtrans dijawab SINKRON oleh API refund (200 = disetujui), jadi OMS biasanya sudah menutup
// barisnya (SUDAH_REFUND) sebelum notifikasi ini tiba — dan settleRefundByReference yang compare-and-swap
// tak menemukan apa pun untuk ditutup: normal, dibalas 200. Notifikasi ini baru menutup sesuatu bila
// balasan HTTP refund-nya hilang di tengah jalan (baris tertahan SEDANG_DIPROSES dengan refund_key kita).
async function handleRefundNotification(tx: MidtransTransaction) {
  if (!tx.refundKey) {
    console.warn(`${LOG} invoice=${tx.orderId} notifikasi refund tanpa refund_key — dilewati (refund dari dashboard?)`)
    return NextResponse.json({ received: true, handled: false, reason: 'REFUND_NOT_MATCHED' })
  }
  const hasil = await settleRefundByReference(tx.refundKey, true, `Midtrans ${tx.transactionStatus}`)
  if (!hasil) {
    console.log(`${LOG} invoice=${tx.orderId} refund ${tx.refundKey} sudah tercatat / tak cocok — dilewati`)
    return NextResponse.json({ received: true, handled: false, reason: 'REFUND_NOT_MATCHED' })
  }
  const order = await getOrderByOrderId(hasil.orderId)
  if (order) await reportRefundToGa(order, LOG)
  console.log(`${LOG} refund ${hasil.orderId} → SUDAH_REFUND (lewat notifikasi)`)
  return NextResponse.json({ received: true, handled: true, orderId: hasil.orderId })
}
