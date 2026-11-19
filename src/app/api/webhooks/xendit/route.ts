// src/app/api/webhooks/xendit/route.ts
// Webhook (callback) Xendit untuk Invoice. HANYA POST — App Router otomatis membalas 405 untuk
// method lain karena hanya POST yang diekspor di file ini (tak perlu handler GET tiruan).
//
// Endpoint ini TIDAK memakai requireAdmin(): pemanggilnya Xendit, bukan admin OMS. Satu-satunya
// pembeda callback asli vs palsu adalah header `x-callback-token` (Xendit tak menandatangani body),
// jadi token diverifikasi lebih dulu SEBELUM body dibaca.
//
// ── Kenapa DB di-UPDATE sebelum membalas 200, bukan "balas dulu lalu proses async" ──
// Di serverless (Vercel) proses dibekukan/dimatikan segera setelah response dikirim. Promise yang
// dibiarkan menggantung TIDAK dijamin selesai — akibatnya webhook membalas 200, DB tak pernah
// terupdate, dan Xendit TIDAK akan mengulang kirim karena sudah menerima 200. Pembayaran hilang
// tanpa jejak. Membuatnya benar-benar async butuh `waitUntil` dari `@vercel/functions`
// (dependency baru) atau queue. Update di sini cuma satu UPDATE ber-index (nomor_invoice unique),
// jauh di bawah batas waktu callback Xendit — jadi di-`await`.
//
// ── Kenapa hampir semua kegagalan tetap dibalas 200 ──
// Xendit mengulang kirim untuk respons non-2xx. Mengulang tak akan menolong kalau masalahnya
// permanen (invoice tak dikenal, status tak kita tangani) — yang terjadi hanya banjir retry.
// Status non-2xx disimpan untuk hal yang MEMANG layak diulang / harus diperbaiki:
//   401 token salah · 500 env belum di-set.

import { NextResponse } from 'next/server'
import { getOrderByOrderId, settleRefundByReference } from '@/lib/mock-db/orders'
import { handleFailed, handlePaid } from '@/lib/payment-settlement'
import { reportRefundToGa } from '@/lib/ga-refund'
import {
  isLegacyInvoiceCallback,
  parseXenditCallback,
  resolvePaymentOutcome,
  verifyCallbackToken,
} from '@/lib/xendit/webhook'
import {
  callbackEventName,
  parseRefundCallback,
  type RefundCallback,
} from '@/lib/xendit/refund-callback'

// createAdminClient (Supabase) + node:crypto butuh runtime Node.js, bukan Edge
export const runtime = 'nodejs'

// Alasan sama dengan webhook Midtrans (audit U5): callback Lunas menunggu booking kurir, GA4, dan
// Meta sebelum membalas, jadi batas durasinya ditetapkan eksplisit.
export const maxDuration = 60

// Prefix log seragam supaya mudah di-grep di log Vercel
const LOG = '[xendit-webhook]'

export async function POST(request: Request) {
  // 1) Token dulu, body belakangan — jangan pernah memproses payload yang belum terverifikasi.
  const check = verifyCallbackToken(request.headers.get('x-callback-token'))
  if (!check.ok) {
    if (check.reason === 'not-configured') {
      // Salah konfigurasi KITA, bukan request nakal → 500 supaya Xendit mengulang setelah env di-set.
      console.error(`${LOG} XENDIT_CALLBACK_TOKEN belum di-set di environment`)
      return NextResponse.json({ error: 'Webhook belum dikonfigurasi.' }, { status: 500 })
    }
    console.warn(`${LOG} ditolak: token ${check.reason}`)
    return NextResponse.json({ error: 'Token callback tidak valid.' }, { status: 401 })
  }

  // 2) Body
  let body: unknown
  try {
    body = await request.json()
  } catch {
    console.warn(`${LOG} body bukan JSON valid`)
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  // 2b) Callback PENGEMBALIAN DANA — diperiksa SEBELUM parser invoice.
  //
  // Bentuknya berbeda total dari callback invoice: ia dibungkus `{ event, data: {...} }` dan TIDAK
  // memuat `external_id` kita sama sekali. Tanpa cabang ini ia akan jatuh ke `UNSUPPORTED_PAYLOAD`
  // dan hasil pengembalian dana tak pernah sampai ke pesanan mana pun — baris SEDANG_DIPROSES
  // menggantung selamanya.
  const refund = parseRefundCallback(body)
  if (refund) return handleRefundCallback(refund)

  const parsed = parseXenditCallback(body)
  if (!parsed) {
    // Bisa jadi callback jenis lain (payout, payment_token, dll) yang belum kita tangani. Balas 200
    // agar Xendit tidak mengulang terus-menerus untuk sesuatu yang memang bukan urusan endpoint ini.
    // Nama event ikut dicatat: callback refund eWallet pertama (2026-09-14) dulu lenyap di sini
    // dengan pesan yang tak menyebut event-nya — padahal nama itu saja sudah cukup untuk langsung
    // menemukan penyebabnya. Aman dicatat: token callback sudah diverifikasi di langkah 1.
    const eventName = callbackEventName(body)
    if (isLegacyInvoiceCallback(body)) {
      // Invoice API v2 dilepas 2026-09-28. Callback seperti ini berarti masih ada tagihan lama
      // (dari masa uji) yang beredar di akun Xendit — bukan pembayaran pembeli sungguhan.
      console.warn(`${LOG} callback Invoice API v2 LAMA diabaikan (jalur sudah dilepas)`)
      return NextResponse.json({ received: true, handled: false, reason: 'LEGACY_INVOICE_CALLBACK' })
    }
    console.warn(
      `${LOG} payload tak dikenali${eventName ? ` (event=${eventName})` : ''} — tanpa data.reference_id/status, dilewati`,
    )
    return NextResponse.json({
      received: true,
      handled: false,
      reason: 'UNSUPPORTED_PAYLOAD',
      ...(eventName ? { event: eventName } : {}),
    })
  }

  console.log(
    `${LOG} masuk invoice=${parsed.invoice} event=${parsed.event} status=${parsed.rawStatus} paid=${parsed.paidAmount} bentuk=${parsed.source}`,
  )

  // 3) Pesanan harus ada. Nominal tagihan dibaca dari DB, bukan dari payload.
  const order = await getOrderByOrderId(parsed.invoice)
  if (!order) {
    console.warn(`${LOG} invoice=${parsed.invoice} tak ditemukan di orders`)
    return NextResponse.json({ received: true, handled: false, reason: 'ORDER_NOT_FOUND' })
  }

  const outcome = resolvePaymentOutcome(parsed, order.totalAmount)

  // 4) Tindakan per hasil
  switch (outcome.kind) {
    case 'pending':
      console.log(`${LOG} invoice=${parsed.invoice} masih PENDING — tak ada perubahan`)
      return NextResponse.json({ received: true, handled: false, reason: 'STILL_PENDING' })

    case 'ignored':
      console.warn(`${LOG} invoice=${parsed.invoice} status tak dikenal: ${outcome.rawStatus}`)
      return NextResponse.json({ received: true, handled: false, reason: 'UNKNOWN_STATUS' })

    case 'attempt-failed':
      // Satu PERCOBAAN bayar gagal (`payment.failure`), tapi sesinya masih hidup dan pembeli bisa
      // mencoba metode lain. Pesanan & stok TIDAK disentuh — yang menutup pesanan hanya
      // `payment_session.expired` (atau penyapu cron). Lihat catatan di lib/xendit/webhook.ts.
      console.log(`${LOG} invoice=${parsed.invoice} percobaan bayar gagal (${parsed.rawStatus}) — sesi masih hidup, tak ada perubahan`)
      return NextResponse.json({ received: true, handled: false, reason: 'ATTEMPT_FAILED' })

    case 'underpaid':
      // JANGAN tandai Lunas. Barang bisa terkirim padahal uangnya kurang.
      console.error(
        `${LOG} invoice=${parsed.invoice} KURANG BAYAR: terbayar ${outcome.paidAmount} < tagihan ${outcome.expectedAmount} — pesanan dibiarkan, perlu ditinjau admin`,
      )
      return NextResponse.json({ received: true, handled: false, reason: 'AMOUNT_MISMATCH' })

    case 'paid':
      return handlePaid(order, parsed.invoice, LOG, parsed.transactionId, parsed.paymentMethod)

    case 'failed':
      return handleFailed(order, parsed.invoice, parsed.transactionId)
  }
}

// === Callback pengembalian dana ===
//
// Pengenalan dan pemetaan field-nya ada di src/lib/xendit/refund-callback.ts — modul murni yang bisa
// diuji dengan payload sungguhan tanpa menjalankan server. Dipindah dari sini setelah 2026-09-14
// terbukti bentuk yang ditulis dari dokumentasi tak cocok dengan callback yang benar-benar dikirim.
//
// ⚠️ `data.reference_id` di callback refund adalah referensi yang KITA kirim saat meminta refund
// (nomor invoice) — tapi pencocokannya sengaja tetap lewat refund_reference: refund yang dimulai
// dari dashboard Xendit tak membawa reference_id kita, dan satu pesanan hanya boleh ditutup oleh
// refund yang memang diklaim OMS.

async function handleRefundCallback(refund: RefundCallback) {
  console.log(
    `${LOG} callback ${refund.event} ref=${refund.id || '-'} pr=${refund.paymentRequestId || '-'} py=${refund.paymentId || '-'} status=${refund.status || '-'}`,
  )

  // Keberhasilan ditentukan `data.status`, bukan nama event-nya. Keduanya hampir selalu sepakat,
  // tapi `status` adalah nilai yang didokumentasikan punya himpunan tertutup
  // (SUCCEEDED/FAILED/PENDING/CANCELLED) sementara nama event bisa bertambah kapan saja.
  const status = refund.status.toUpperCase()

  if (status === 'PENDING') {
    // Belum ada yang bisa disimpulkan. Barisnya memang sudah SEDANG_DIPROSES.
    return NextResponse.json({ received: true, handled: false, reason: 'REFUND_STILL_PENDING' })
  }

  const berhasil = status === 'SUCCEEDED'
  if (!berhasil && status !== 'FAILED' && status !== 'CANCELLED') {
    // Status di luar himpunan yang dikenal — JANGAN menebak. Menebaknya "berhasil" akan menutup
    // pekerjaan yang belum selesai; menebaknya "gagal" akan menyuruh admin mengirim ulang uang
    // yang mungkin sudah terkirim.
    console.error(`${LOG} status refund tak dikenal: ${refund.status} (ref ${refund.id})`)
    return NextResponse.json({ received: true, handled: false, reason: 'UNKNOWN_REFUND_STATUS' })
  }

  // Dicoba dengan nomor refund (`data.id`) lebih dulu, lalu payment_request_id, lalu payment_id.
  //
  // Semuanya perlu karena isi refund_reference BERGANTI selama prosesnya: saat diklaim ia berisi
  // `pr-…` (sudah diketahui sebelum Xendit dipanggil), lalu ditimpa nomor refund `rfd-…` begitu
  // balasan HTTP Xendit diterima. Callback yang tiba sesudah pergantian itu cocok lewat nomor
  // refund; yang tiba SEBELUMNYA hanya bisa cocok lewat payment_request_id. payment_id cadangan
  // terakhir bila suatu saat Xendit hanya menyertakan itu.
  const kandidat = [refund.id, refund.paymentRequestId, refund.paymentId].filter(Boolean)
  for (const ref of kandidat) {
    const hasil = await settleRefundByReference(ref, berhasil, refund.detail || status)
    if (hasil) {
      console.log(
        `${LOG} refund ${hasil.orderId} → ${berhasil ? 'SUDAH_REFUND' : 'PERLU_REFUND (gagal, perlu diulang)'}`,
      )
      // Jalur A laporan refund GA4. `hasil` hanya didapat PEMENANG penutupan (settleRefundByReference
      // kini compare-and-swap), jadi callback kembar tak sampai ke sini. Di-await sebelum membalas
      // karena fungsi serverless dibekukan begitu respons terkirim; kegagalannya tak mengubah balasan.
      if (berhasil) {
        const order = await getOrderByOrderId(hasil.orderId)
        if (order) await reportRefundToGa(order, LOG)
      }
      return NextResponse.json({ received: true, handled: true, orderId: hasil.orderId })
    }
  }

  // Tak cocok dengan baris mana pun: pengembalian yang bukan dimulai dari OMS ini (mis. dijalankan
  // langsung di dashboard Xendit), atau callback kembar yang barisnya sudah ditutup. Keduanya
  // normal — dibalas 200 supaya Xendit berhenti mengulang.
  console.warn(`${LOG} callback refund tak cocok dengan pesanan mana pun (ref ${kandidat.join(', ') || '-'})`)
  return NextResponse.json({ received: true, handled: false, reason: 'REFUND_NOT_MATCHED' })
}
