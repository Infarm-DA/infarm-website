// src/app/api/payments/invoice/route.ts
// Menyediakan halaman pembayaran Xendit (Payment Session) untuk sebuah pesanan yang SUDAH tersimpan.
//   POST /api/payments/invoice  { invoice: "INV-..." }
//   → { invoiceUrl, invoiceId, expiryDate, reused? }
//
// Nama path & bentuk responsnya DIPERTAHANKAN dari era Invoice API v2 (dilepas 2026-09-28) supaya
// halaman checkout dan tombol "Bayar Sekarang" tak perlu berubah: `invoiceUrl` kini berisi
// `payment_link_url` sesi, `invoiceId` berisi `payment_session_id` (`ps-…`).
//
// ── Memakai ulang lebih dulu, menerbitkan belakangan ──
// Bila pesanan masih memegang sesi yang belum kedaluwarsa, sesi ITU yang dikembalikan
// (`reused: true`) tanpa memanggil Xendit sama sekali. Endpoint ini dipanggil dari halaman
// checkout DAN dari tombol "Bayar Sekarang" di halaman sukses — tanpa pemakaian ulang, setiap
// tekan menerbitkan sesi baru untuk pesanan yang sama (API-XND-027).
//
// ── Metode pembayaran dipilih di halaman Xendit, bukan di sini ──
// Sempat ada pemilih metode di checkout (2026-09-18, dicabut hari yang sama). Keputusan pemilik
// proyek: satu tempat memilih saja, dan tempat itu halaman Xendit — Payment Session mode
// PAYMENT_LINK mempertahankan itu. Kanal yang tampil = yang aktif di akun Xendit, kecuali
// `XENDIT_ALLOWED_CHANNELS` diisi (lihat lib/xendit/session.ts). Endpoint ini tak perlu tahu
// metode apa pun: satu pesanan, satu sesi, dan pembeli yang berubah pikiran cukup memilih ulang di
// halaman Xendit tanpa sesi diterbitkan lagi.
//
// ── Yang TIDAK dipercaya dari client ──
// Client hanya mengirim NOMOR INVOICE. Nominal, nama, dan nomor telepon dibaca dari tabel
// `orders`. Kalau nominal diambil dari body, siapa pun bisa membuat invoice Rp1.000 untuk pesanan
// Rp1.000.000 lalu membayarnya — dan meski webhook menolaknya sebagai kurang bayar, pembeli sudah
// melihat "pembayaran berhasil" di halaman Xendit.
//
// ── Pesanan tidak dibuat di sini ──
// Order sudah ada sebelum endpoint ini dipanggil: `POST /api/orders/create` menjalankan RPC atomik
// `create_order_with_items` (insert orders + order_items + potong stok). Endpoint ini HANYA
// menerbitkan tagihannya.
//
// ── Pesanan mana yang boleh ditagih ──
// Hanya yang `status_pembayaran` masih `Menunggu` dan belum dibatalkan. Menerbitkan invoice untuk
// pesanan yang sudah Lunas berarti pembeli bisa membayar dua kali untuk satu pesanan.

import { NextResponse } from 'next/server'
import {
  claimInvoiceIssue,
  getOrderByOrderId,
  releaseInvoiceIssue,
  setOrderTransactionId,
} from '@/lib/mock-db/orders'
import { createXenditSession } from '@/lib/xendit/session'
import { createSnapTransaction } from '@/lib/midtrans/snap'
import { activePaymentProvider, type PaymentProvider } from '@/lib/payment-provider'
import { RATE_LIMITS, enforceRateLimit, getClientIp } from '@/lib/rate-limit'
import type { Order } from '@/types/order'

// createAdminClient (Supabase) butuh runtime Node.js, bukan Edge
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG = '[payments-invoice]'

// Pesan yang boleh dilihat pembeli. Detail teknis (respons Xendit, alasan penjaga lingkungan)
// SENGAJA tak diteruskan — bisa memuat konfigurasi internal, dan tak berguna bagi pembeli.
const PUBLIC_ERRORS: Record<string, string> = {
  'not-configured': 'Pembayaran belum dikonfigurasi. Silakan hubungi kami.',
  'blocked-environment': 'Pembayaran belum dikonfigurasi. Silakan hubungi kami.',
  'invalid-order': 'Data pesanan tidak lengkap. Silakan hubungi kami.',
  'http-error': 'Gagal membuat halaman pembayaran. Silakan coba lagi.',
  'no-session-url': 'Gagal membuat halaman pembayaran. Silakan coba lagi.',
  network: 'Gagal menghubungi layanan pembayaran. Silakan coba lagi.',
}

// Sisa waktu minimum agar sesi lama layak dipakai ulang. Sesi yang tinggal beberapa detik secara
// teknis masih hidup, tapi mengarahkan pembeli ke sana berarti ia kedaluwarsa di tengah pembeli
// memilih metode & menyalin nomor — lebih baik terbitkan yang baru sekalian.
const REUSE_MIN_REMAINING_MS = 5 * 60 * 1000

// Sesi tersimpan yang masih layak dipakai ulang, atau null bila harus menerbitkan yang baru.
function liveInvoiceOf(
  order: Order,
): { invoiceUrl: string; invoiceId: string; expiryDate: string } | null {
  const url = order.invoiceUrl
  const expiresAt = order.invoiceExpiresAt
  // Belum pernah ditagih, atau migration 20260908120000 belum dijalankan sehingga kolomnya tak
  // pernah terisi. Keduanya berarti: terbitkan seperti biasa.
  if (!url || !expiresAt) return null

  const expiryMs = Date.parse(expiresAt)
  // Tanggal tak terbaca → perlakukan seolah tak ada. Menebak bahwa ia masih hidup berisiko
  // mengarahkan pembeli ke halaman pembayaran yang sudah mati.
  if (Number.isNaN(expiryMs)) return null
  if (expiryMs - Date.now() < REUSE_MIN_REMAINING_MS) return null

  return { invoiceUrl: url, invoiceId: order.transactionId ?? '', expiryDate: expiresAt }
}

// Permintaan yang kalah klaim (audit U11) menunggu pemenangnya selesai menerbitkan, lalu memakai
// ulang tagihannya — pembeli yang menekan dua kali tetap sampai ke halaman pembayaran yang sama.
// 10 × 700 ms ≈ 7 dtk: penerbitan Midtrans/Xendit biasanya < 2 dtk.
const WAIT_FOR_WINNER_STEPS = 10
const WAIT_FOR_WINNER_MS = 700

async function waitForWinnerInvoice(
  invoice: string,
): Promise<{ invoiceUrl: string; invoiceId: string; expiryDate: string } | null> {
  for (let i = 0; i < WAIT_FOR_WINNER_STEPS; i++) {
    await new Promise((resolve) => setTimeout(resolve, WAIT_FOR_WINNER_MS))
    const fresh = await getOrderByOrderId(invoice)
    const live = fresh ? liveInvoiceOf(fresh) : null
    if (live) return live
  }
  return null
}

// Asal URL situs, untuk menyusun success/failure redirect.
//
// Header proxy DIDAHULUKAN atas `request.url`: di belakang proxy Vercel, `request.url` bisa memuat
// host internal, dan redirect ke host internal akan membuat pembeli mendarat di halaman yang tak
// bisa dibuka. `NEXT_PUBLIC_SITE_URL` menang di atas segalanya untuk kasus domain kustom.
function resolveOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')

  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  if (host) {
    const proto = request.headers.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https')
    return `${proto}://${host}`
  }

  try {
    return new URL(request.url).origin
  } catch {
    return ''
  }
}

// Menerbitkan halaman pembayaran di gateway yang AKTIF (env PAYMENT_PROVIDER, bawaan xendit — lihat
// lib/payment-provider.ts). Hasil kedua gateway disamakan bentuknya supaya sisa route ini tak perlu
// tahu gateway mana yang menjawab:
//   Xendit   : id sesi `ps-…` + payment_link_url
//   Midtrans : token Snap + redirect_url. id_transaksi ditimpa transaction_id Midtrans saat lunas.
type PaymentPageResult =
  | { ok: true; provider: PaymentProvider; session: { sessionId: string; paymentUrl: string; expiresAt: string } }
  | { ok: false; provider: PaymentProvider; reason: string; detail: string }

async function createPaymentPage(order: Order, origin: string): Promise<PaymentPageResult> {
  const provider = activePaymentProvider()
  if (provider === 'midtrans') {
    const r = await createSnapTransaction(order, origin)
    return r.ok
      ? { ok: true, provider, session: { sessionId: r.transaction.token, paymentUrl: r.transaction.paymentUrl, expiresAt: r.transaction.expiresAt } }
      : { ok: false, provider, reason: r.reason, detail: r.detail }
  }
  const r = await createXenditSession(order, origin)
  return r.ok
    ? { ok: true, provider, session: { sessionId: r.session.sessionId, paymentUrl: r.session.paymentUrl, expiresAt: r.session.expiresAt } }
    : { ok: false, provider, reason: r.reason, detail: r.detail }
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(
    `payments-invoice:ip:${getClientIp(request)}`,
    RATE_LIMITS.PAYMENT_CREATE_IP,
  )
  if (limited) return limited

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  const invoice = typeof body.invoice === 'string' ? body.invoice.trim().replace(/^#/, '') : ''
  if (!invoice) return NextResponse.json({ error: 'Field `invoice` wajib diisi.' }, { status: 400 })

  const order = await getOrderByOrderId(invoice)
  if (!order) {
    // Pesan sengaja sama untuk "tak ada" dan "tak boleh": nomor invoice adalah satu-satunya kunci
    // endpoint ini, jadi membedakan keduanya memberi tahu penebak nomor mana yang benar-benar ada.
    return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 })
  }
  if (order.status === 'Dibatalkan') {
    return NextResponse.json(
      { error: 'Pesanan sudah dibatalkan — tidak bisa dibayar.' },
      { status: 409 },
    )
  }
  if (order.paymentStatus === 'Lunas') {
    return NextResponse.json({ error: 'Pesanan sudah dibayar.' }, { status: 409 })
  }

  // === Pakai ulang tagihan yang masih hidup ===
  //
  // Tanpa ini, setiap tekan "Bayar Sekarang" menerbitkan tagihan BARU untuk pesanan yang sama
  // (API-XND-027). Akibatnya satu pesanan bisa punya beberapa tagihan hidup sekaligus: pembeli
  // bisa membuka tagihan lama dari tab/email dan membayar nominal yang sudah tak berlaku, dan
  // rekonsiliasi di dashboard Xendit berubah jadi menebak mana yang sebenarnya dibayar.
  //
  // Dijawab dari DB, TANPA bertanya ke Xendit — lebih cepat bagi pembeli, dan tetap bekerja saat
  // Xendit lambat atau tak terjangkau, yaitu justru saat orang paling sering menekan tombolnya
  // berkali-kali.
  const reusable = liveInvoiceOf(order)
  if (reusable) {
    console.log(`${LOG} invoice=${invoice} pakai ulang tagihan, kedaluwarsa ${reusable.expiryDate}`)
    return NextResponse.json({ ...reusable, reused: true })
  }

  // === Kunci penerbitan (audit U11) ===
  // Pemeriksaan "ada tagihan hidup?" di atas dan penerbitan di bawah dulu tak terkunci: dua
  // permintaan serentak sama-sama melihat "belum ada" dan sama-sama menerbitkan — dua sesi Xendit
  // hidup untuk satu pesanan, atau Midtrans menolak order_id yang kedua. Kini hanya pemegang klaim
  // yang menerbitkan; yang lain menunggu lalu memakai ulang tagihan pemenangnya.
  const claim = await claimInvoiceIssue(invoice)
  if (claim === 'BUSY') {
    const winner = await waitForWinnerInvoice(invoice)
    if (winner) {
      console.log(`${LOG} invoice=${invoice} permintaan serentak → pakai tagihan pemenang`)
      return NextResponse.json({ ...winner, reused: true })
    }
    return NextResponse.json(
      {
        error: 'Tagihan pesanan ini sedang dibuat. Tunggu beberapa detik lalu tekan Bayar lagi.',
        code: 'INVOICE_IN_PROGRESS',
      },
      { status: 409 },
    )
  }

  try {
    if (claim === 'CLAIMED') {
      // Dibaca ULANG setelah klaim: `order` di atas bisa dibaca sebelum permintaan lain selesai
      // menerbitkan lalu melepas klaimnya — tanpa pemeriksaan ini permintaan itu menerbitkan
      // tagihan kedua tepat setelah yang pertama tersimpan.
      const fresh = await getOrderByOrderId(invoice)
      const live = fresh ? liveInvoiceOf(fresh) : null
      if (live) return NextResponse.json({ ...live, reused: true })
      if (fresh?.paymentStatus === 'Lunas' || fresh?.status === 'Dibatalkan') {
        return NextResponse.json({ error: 'Status pesanan sudah berubah. Muat ulang halaman.' }, { status: 409 })
      }
    }
    return await issueInvoice(request, invoice, order)
  } finally {
    if (claim === 'CLAIMED') await releaseInvoiceIssue(invoice)
  }
}

// Menerbitkan tagihan baru & menyimpannya. Dipanggil HANYA oleh pemegang klaim (atau tanpa kunci
// bila kolomnya belum di-migrate).
async function issueInvoice(request: Request, invoice: string, order: Order): Promise<NextResponse> {
  // Limit per nomor invoice sengaja diperiksa DI SINI, bukan di awal: yang perlu direm adalah
  // PENERBITAN tagihan (panggilan berbayar ke gateway), bukan permintaan yang dijawab dari DB.
  // Kalau ditaruh di atas, pembeli yang menekan tombol enam kali akan ditolak padahal lima
  // permintaan terakhirnya tak menyentuh gateway sama sekali.
  const limitedInvoice = enforceRateLimit(
    `payments-invoice:invoice:${invoice}`,
    RATE_LIMITS.PAYMENT_CREATE_INVOICE,
  )
  if (limitedInvoice) return limitedInvoice

  const result = await createPaymentPage(order, resolveOrigin(request))
  if (!result.ok) {
    // Detail lengkap HANYA ke log server.
    console.error(`${LOG} invoice=${invoice} gagal di ${result.provider} (${result.reason}): ${result.detail}`)
    // 502 untuk kegagalan di sisi Xendit/jaringan (bukan salah pembeli); 400 untuk input/konfigurasi.
    const status = result.reason === 'http-error' || result.reason === 'network' ? 502 : 400
    return NextResponse.json(
      { error: PUBLIC_ERRORS[result.reason] ?? 'Gagal membuat halaman pembayaran.' },
      { status },
    )
  }

  // Simpan id sesi (`ps-…`) → orders.id_transaksi. Ini yang menghubungkan pesanan kita dengan
  // objek pembayaran di dashboard Xendit; tanpanya, pembayaran bermasalah tak bisa dilacak balik,
  // dan pembatalan sesi maupun pengembalian dana tak punya pegangan.
  //
  // Gagal menyimpan TIDAK membatalkan respons: sesi sudah terbit dan pembeli berhak membayarnya.
  // Webhook tetap menemukan pesanan lewat `reference_id` (= nomor invoice), bukan lewat kolom ini.
  // Tapi dicatat sekeras mungkin karena jejaknya jadi tak lengkap. Tautan & masa berlakunya ikut
  // disimpan supaya penekanan tombol berikutnya dijawab dari DB tanpa menerbitkan sesi kedua.
  const saved = await setOrderTransactionId(invoice, result.session.sessionId, {
    url: result.session.paymentUrl,
    expiresAt: result.session.expiresAt,
  })
  if (!saved) {
    console.error(
      `${LOG} invoice=${invoice} sesi terbit (${result.session.sessionId}) tapi GAGAL disimpan ke id_transaksi`,
    )
  }

  console.log(`${LOG} invoice=${invoice} tagihan ${result.provider} terbit, kedaluwarsa ${result.session.expiresAt}`)

  return NextResponse.json({
    invoiceUrl: result.session.paymentUrl,
    invoiceId: result.session.sessionId,
    expiryDate: result.session.expiresAt,
    transactionSaved: saved,
  })
}
