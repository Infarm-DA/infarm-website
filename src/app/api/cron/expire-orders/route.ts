// src/app/api/cron/expire-orders/route.ts
// Penyapu pesanan kedaluwarsa. Dua pekerjaan:
//   FASE 1 — pesanan hidup yang tenggat bayarnya lewat → tutup DAN kembalikan stoknya.
//   FASE 2 — pesanan yang sudah dibatalkan tapi status BAYARNYA masih "Menunggu" → rapikan
//            pembukuannya saja, tanpa menyentuh stok (stoknya sudah kembali saat dibatalkan).
//   FASE 3 — pesanan batal yang sebagian stoknya GAGAL kembali (orders.stock_restore_pending,
//            audit U4) → coba kembalikan lagi. Berhasil = alarm OMS-nya hilang sendiri.
//   FASE 4 — pesanan Lunas yang belum punya nomor invoice FAT (SI.WEB.…) → beri nomor. Jaring
//            pengaman bila pemberian nomor saat Lunas gagal (migration 20261129120000).
//   GET (Authorization: Bearer $CRON_SECRET) → sapu, balas ringkasan.
//   GET ?dryRun=1 → laporkan saja, tidak mengubah apa pun.
//
// ── Kenapa penyapu ini ada ──
// Stok dipotong saat pesanan DIBUAT, bukan saat dibayar (anti-oversell). Konsekuensinya setiap
// pesanan yang mati WAJIB melepaskan stoknya kembali. Satu-satunya pelepas yang ada sebelumnya
// adalah callback "invoice expired" dari Xendit — dan callback itu hanya datang bila event-nya
// memang terdaftar di Dashboard, hanya dikirim sekali, dan tak pernah datang sama sekali untuk
// pesanan yang pembelinya tak pernah menekan "Bayar" (tak ada invoice, jadi tak ada yang
// kedaluwarsa). Akibatnya nyata dan sudah terukur: 8 pesanan menggantung di "Menunggu" sambil
// menahan 9 unit stok yang tak pernah terjual, sampai dibereskan tangan manusia.
//
// Penyapu ini menutup ketiga lubang itu sekaligus, karena tenggatnya dihitung dari `created_at`
// pesanan sendiri — tidak bertanya ke Xendit, tidak menunggu dikabari siapa pun.
//
// ── Kenapa tetap tidak menggantikan webhook ──
// Webhook tetap jalur cepat; penyapu adalah jaring pengaman yang memastikan tak ada yang tertinggal
// selamanya. Sejak 13 Nov 2026 (audit U10, plan Pro) ia jalan TIAP JAM (vercel.json), bukan lagi
// 1×/hari seperti batas plan Hobby dulu — stok pesanan yang tak dibayar kini kembali paling lambat
// ±1 jam setelah tenggat (jendela bayar 24 jam + GRACE_MS), bukan sampai ~24 jam sesudahnya. Ketiga
// fase aman diulang: masing-masing hanya memproses baris yang memenuhi syarat dan diklaim bersyarat.

import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import {
  fillPendingFatInvoiceNumbers,
  getOrderByOrderId,
  readCancelledWithPendingPayment,
  readExpiredPendingInvoices,
  markCancelledPaymentFailed,
  recordPaymentAfterCancel,
} from '@/lib/mock-db/orders'
import { expireOrder, revalidateAfterExpiry } from '@/lib/order-expiry'
import { retryPendingStockRestores } from '@/lib/order-stock-return'
import { readInvoicesWithPendingStock } from '@/lib/mock-db/stock-restore'
import { SESSION_DURATION_SECONDS } from '@/lib/xendit/session'
import { providerOfOrder } from '@/lib/payment-provider'
import { reconcileBeforeExpire } from '@/lib/midtrans/reconcile'
import { paymentMethodOf } from '@/lib/midtrans/notification'
import { handlePaid } from '@/lib/payment-settlement'

// ── Pesanan Midtrans: tanya status dulu (2026-10-21) ──
// Penyapu menutup berdasarkan UMUR. Untuk pesanan yang ditagih Midtrans, status transaksinya dibaca
// lebih dulu (lib/midtrans/reconcile.ts): yang ternyata SUDAH DIBAYAR ditandai Lunas lewat jalur yang
// sama dengan webhook (booking kurir, purchase GA4/Meta), bukan dibatalkan. Terbukti perlu pada
// INV-20261021-S6W6VGX9 — Settlement di Midtrans, PENDING di DB karena notifikasinya tak pernah terkirim.
// Pesanan Xendit tak berubah perilakunya.

// createAdminClient (Supabase) + node:crypto butuh runtime Node.js, bukan Edge
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG = '[cron:expire-orders]'

// Tenggang di atas umur sesi pembayaran. Callback Xendit bisa terlambat beberapa menit, dan menutup
// pesanan lebih dulu daripada callback-nya hanya akan membuat dua jalur berebut baris yang sama.
// Satu jam cukup lapang tanpa membuat stok tertahan lama.
const GRACE_MS = 60 * 60 * 1000

// Batas pesanan per jalannya. Menahan durasi fungsi tetap terduga; sisanya terbawa ke jalan
// berikutnya (sejam lagi), dan karena urutannya terlama-dulu, yang paling lama tertahan didahulukan.
const MAX_PER_RUN = 50

// Satu pesanan bisa memicu beberapa penulisan (status, stok per gudang, riwayat mutasi), jadi
// batas durasi dinaikkan dari bawaan 10 detik.
export const maxDuration = 60

// Membandingkan header Authorization dengan CRON_SECRET secara waktu-konstan.
// Panjang dicek lebih dulu karena timingSafeEqual melempar bila panjang buffer beda.
function authorized(request: Request): { ok: true } | { ok: false; reason: string } {
  const secret = process.env.CRON_SECRET
  if (!secret) return { ok: false, reason: 'not-configured' }

  const header = request.headers.get('authorization')
  if (!header) return { ok: false, reason: 'missing-header' }

  const expected = `Bearer ${secret}`
  const a = Buffer.from(header)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return { ok: false, reason: 'mismatch' }
  return timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: 'mismatch' }
}

export async function GET(request: Request) {
  const auth = authorized(request)
  if (!auth.ok) {
    if (auth.reason === 'not-configured') {
      // Salah konfigurasi KITA → 500, bukan 401. Menyamakannya membuat cron yang mati karena env
      // kosong terlihat seperti serangan.
      console.error(`${LOG} CRON_SECRET belum di-set di environment`)
      return NextResponse.json({ error: 'Cron belum dikonfigurasi.' }, { status: 500 })
    }
    console.warn(`${LOG} ditolak: ${auth.reason}`)
    return NextResponse.json({ error: 'Tidak berwenang.' }, { status: 401 })
  }

  const cutoff = new Date(Date.now() - SESSION_DURATION_SECONDS * 1000 - GRACE_MS)
  const cutoffIso = cutoff.toISOString()

  // Dua pekerjaan berbeda, sengaja dibaca bersamaan:
  //   FASE 1 — pesanan hidup yang tenggat bayarnya lewat → tutup DAN kembalikan stoknya.
  //   FASE 2 — pesanan yang sudah dibatalkan tapi status BAYARNYA tertinggal di "Menunggu"
  //            → perbaiki pembukuannya saja, tanpa menyentuh stok sama sekali.
  const [invoices, staleCancelled] = await Promise.all([
    readExpiredPendingInvoices(cutoffIso, MAX_PER_RUN),
    readCancelledWithPendingPayment(cutoffIso, MAX_PER_RUN),
  ])

  // `?dryRun=1` → laporkan APA yang akan disentuh, jangan sentuh apa pun. Endpoint ini membatalkan
  // pesanan dan menggerakkan stok; sebelum menyalakannya di lingkungan yang datanya sudah lama
  // menumpuk, orang perlu bisa melihat daftarnya lebih dulu tanpa mengubah satu baris pun.
  // Vercel tak pernah mengirim parameter ini, jadi jalur terjadwal selalu yang sungguhan.
  if (new URL(request.url).searchParams.get('dryRun') === '1') {
    console.log(
      `${LOG} DRY RUN — ${invoices.length} akan ditutup, ${staleCancelled.length} akan dirapikan`,
    )
    return NextResponse.json({
      dryRun: true,
      checked: invoices.length,
      wouldExpire: invoices,
      wouldMarkFailed: staleCancelled,
      wouldRetryStock: await readInvoicesWithPendingStock(MAX_PER_RUN),
      cutoff: cutoffIso,
    })
  }

  // FASE 3 lebih dulu dan TERPISAH dari dua fase lain: ia tak bergantung pada tenggat bayar, dan
  // tetap harus berjalan pada pagi yang tak punya satu pun pesanan kedaluwarsa.
  const stock = await retryPendingStockRestores(MAX_PER_RUN)
  if (stock.productIds.length > 0) revalidateAfterExpiry(stock.productIds)
  if (stock.restored.length > 0 || stock.stillFailing.length > 0) {
    console.log(
      `${LOG} stok tertunda: ${stock.restored.length} berhasil dikembalikan, ${stock.stillFailing.length} masih gagal`,
    )
  }
  // FASE 4, juga terpisah: nomor FAT tak bergantung pada tenggat bayar. Tak pernah melempar.
  const fatNumbered = await fillPendingFatInvoiceNumbers(MAX_PER_RUN)
  if (fatNumbered.length > 0) console.log(`${LOG} nomor invoice FAT diisi untuk ${fatNumbered.length} pesanan`)

  const stockSummary = { stockRestored: stock.restored, stockStillFailing: stock.stillFailing, fatNumbered }

  if (invoices.length === 0 && staleCancelled.length === 0) {
    console.log(`${LOG} tak ada yang perlu dibereskan (batas ${cutoffIso})`)
    return NextResponse.json({
      checked: 0,
      expired: [],
      markedFailed: [],
      ...stockSummary,
      cutoff: cutoffIso,
    })
  }

  console.log(
    `${LOG} ${invoices.length} kandidat tutup + ${staleCancelled.length} rapikan, batas ${cutoffIso}`,
  )

  const expired: string[] = []
  // Pesanan Midtrans yang ternyata sudah dibayar — notifikasinya hilang, penyapu yang menyelamatkan.
  const paidLate: string[] = []
  const skipped: { invoice: string; reason: string }[] = []
  const productIds: string[] = []
  let failed = 0

  // Berurutan, bukan paralel: beberapa pesanan bisa memuat produk yang sama, dan pengembalian
  // stok serentak untuk baris gudang yang sama saling menimpa.
  for (const invoice of invoices) {
    const order = await getOrderByOrderId(invoice)
    if (!order) {
      // Terbaca sebagai kandidat lalu hilang = terhapus di antara dua query. Bukan kegagalan.
      skipped.push({ invoice, reason: 'NOT_FOUND' })
      continue
    }

    if (providerOfOrder(order) === 'midtrans') {
      const check = await reconcileBeforeExpire(invoice, order.totalAmount, order.transactionId)
      if (check.action === 'paid') {
        // Notifikasi pembayarannya tak pernah diproses. Ditandai Lunas lewat penangan yang SAMA dengan
        // webhook — kunci "Lunas sekali" di dalamnya tetap menjaga dari booking ganda.
        console.warn(`${LOG} invoice=${invoice} SUDAH DIBAYAR di Midtrans tapi PENDING di DB — ditandai Lunas, bukan dibatalkan`)
        const tx = check.transaction
        const res = await handlePaid(order, invoice, LOG, tx.transactionId, paymentMethodOf(tx), tx.settlementTime)
        if (res.status >= 500) failed++
        else paidLate.push(invoice)
        continue
      }
      if (check.action === 'skip') {
        console.warn(`${LOG} invoice=${invoice} dilewati (${check.reason}) — dicoba lagi pada jalan berikutnya`)
        skipped.push({ invoice, reason: check.reason })
        continue
      }
      // 'expire' → lanjut ditutup seperti biasa (transaksi Midtrans-nya sudah mati / tak pernah ada).
    }

    const outcome = await expireOrder(order, invoice, 'cron')
    if (!outcome.ok) {
      failed++
      continue
    }
    if (!outcome.released) {
      skipped.push({ invoice, reason: outcome.reason })
      continue
    }

    expired.push(invoice)
    for (const item of order.items) productIds.push(item.productId)
  }

  // Sekali di akhir, bukan per pesanan — lihat catatan di revalidateAfterExpiry.
  if (expired.length > 0) revalidateAfterExpiry(productIds)

  // === FASE 2: rapikan status bayar pesanan yang sudah dibatalkan ===
  //
  // Murni pembukuan — TIDAK memanggil expireOrder dan TIDAK menyentuh stok. Pesanannya sudah
  // dibatalkan, jadi stoknya sudah kembali saat pembatalan itu; menggerakkannya lagi di sini akan
  // menggelembungkan stok. Yang diperbaiki hanya lencana pembayaran yang berbunyi "Menunggu" pada
  // pesanan yang sudah mati, sehingga admin tak lagi mengira uangnya masih mungkin masuk.
  const markedFailed: string[] = []
  for (const invoice of staleCancelled) {
    // Dibaca ulang, bukan percaya hasil query tadi: pembayaran bisa saja masuk di sela-sela.
    // Menandai Gagal pesanan yang ternyata sudah dibayar akan menghapus jejak uang yang nyata.
    const order = await getOrderByOrderId(invoice)
    if (!order || order.paymentStatus !== 'Menunggu') continue

    // Pesanan Midtrans yang dibatalkan bisa saja SUDAH dibayar (mis. DANA yang tak bisa ditutup, tab
    // Snap yang masih terbuka, atau notifikasinya hilang). Menandainya Gagal akan menghapus jejak uang
    // yang nyata — jadi pembayarannya dicatat dan pesanan masuk daftar Pengembalian Dana.
    if (providerOfOrder(order) === 'midtrans') {
      const check = await reconcileBeforeExpire(invoice, order.totalAmount, order.transactionId)
      if (check.action === 'paid') {
        const tx = check.transaction
        const recorded = await recordPaymentAfterCancel(invoice, {
          ...(tx.transactionId ? { transactionId: tx.transactionId } : {}),
          ...(paymentMethodOf(tx) ? { paymentMethod: paymentMethodOf(tx) } : {}),
          // Waktu settlement dari Midtrans, bukan jam cron — cron bisa menemukannya berjam-jam kemudian.
          ...(tx.settlementTime ? { paidAt: tx.settlementTime } : {}),
        })
        console.error(
          `${LOG} invoice=${invoice} DIBATALKAN tapi SUDAH DIBAYAR di Midtrans — ` +
            (recorded === 'error' ? 'gagal dicatat, dicoba lagi besok' : 'masuk daftar Pengembalian Dana'),
        )
        if (recorded === 'error') failed++
        else skipped.push({ invoice, reason: 'PAID_BUT_CANCELLED' })
        continue
      }
      if (check.action === 'skip') {
        skipped.push({ invoice, reason: check.reason })
        continue
      }
    }

    // Bersyarat (Dibatalkan & masih Menunggu): pembayaran yang tercatat di sela pemeriksaan di atas
    // dan penulisan ini tak boleh tertimpa Gagal.
    const saved = await markCancelledPaymentFailed(invoice)
    if (saved === 'error') {
      console.error(`${LOG} invoice=${invoice} gagal merapikan status bayar`)
      failed++
      continue
    }
    if (saved === 'no-row') {
      skipped.push({ invoice, reason: 'STATUS_CHANGED' })
      continue
    }
    markedFailed.push(invoice)
  }

  console.log(
    `${LOG} selesai — ${expired.length} ditutup, ${paidLate.length} ternyata lunas, ${markedFailed.length} dirapikan, ` +
      `${skipped.length} dilewati, ${failed} gagal`,
  )

  return NextResponse.json({
    checked: invoices.length + staleCancelled.length,
    expired,
    paidLate,
    markedFailed,
    skipped,
    failed,
    ...stockSummary,
    cutoff: cutoffIso,
    ranAt: new Date().toISOString(),
  })
}
