// src/lib/midtrans/snap.ts
// Halaman pembayaran ter-host Midtrans (Snap, mode redirect). SERVER ONLY.
//
//   POST {app(.sandbox).midtrans.com}/snap/v1/transactions  → 201 { token, redirect_url }
//
// Mode REDIRECT (pembeli dibawa ke `redirect_url`), bukan popup Snap.js: halaman checkout & tombol
// "Bayar Sekarang" sudah bekerja dengan cara itu untuk Xendit (`window.location.assign(invoiceUrl)`),
// jadi keduanya tak perlu berubah, CSP tak perlu mengizinkan skrip Midtrans, dan client key tak
// dibutuhkan sama sekali. Pembeli tetap MEMILIH metode bayar di halaman Midtrans — keputusan pemilik
// proyek 2026-09-18 ("satu tempat memilih, di halaman gateway") tetap berlaku.
//
// ── order_id WAJIB = orders.nomor_invoice ──
// Webhook mencari pesanan lewat `order_id` notifikasi. Format nomor invoice (`INV-YYYYMMDD-XXXXXXXX`)
// memenuhi aturan Midtrans: alfanumerik, `-`, `_`, `~`, `.`, maks. 50 karakter.
//
// ⚠️ Midtrans menolak order_id yang SUDAH PERNAH dipakai. Satu pesanan karenanya hanya bisa punya satu
// tagihan Snap — yang menjaganya adalah pemakaian ulang tagihan hidup di /api/payments/invoice
// (orders.invoice_url + invoice_expires_at). Tagihan yang kedaluwarsa menutup pesanannya, jadi tak
// pernah perlu diterbitkan ulang.
//
// ── Nominal ──
// `gross_amount` = orders.jumlah_total apa adanya (INTEGER rupiah), selalu dari DB. `item_details`
// SENGAJA tidak dikirim: Midtrans mewajibkan jumlahnya sama persis dengan gross_amount, sementara
// tagihan kita sudah memuat ongkir dan dikurangi diskon/subsidi — menyusun ulang semuanya sebagai
// baris item hanya membuka peluang selisih Rp1 yang membuat SELURUH pembayaran ditolak.

import 'server-only'

import { midtransCredentials } from '@/lib/midtrans/config'
import { PAYMENT_DURATION_SECONDS } from '@/lib/payment-window'
import type { Order } from '@/types/order'

const LOG = '[midtrans-snap]'
const REQUEST_TIMEOUT_MS = 12_000

// Env daftar metode bayar yang boleh tampil di halaman Snap, dipisah koma, kode `enabled_payments`
// Midtrans (mis. `gopay,shopeepay,other_qris,credit_card`).
//
// KOSONG = tidak dikirim = semua metode yang aktif di akun tampil (sumber kebenarannya dashboard
// Midtrans). Sengaja opsional dengan alasan yang sama seperti XENDIT_ALLOWED_CHANNELS: kode yang
// belum aktif di akun bisa membuat Snap menolak. Kesepakatan metode bayar 2026-10-20: e-wallet
// ShopeePay/GoPay/OVO/DANA, QRIS, kartu kredit.
export const ENABLED_PAYMENTS_ENV = 'MIDTRANS_ENABLED_PAYMENTS'

export function enabledPaymentsFromEnv(raw: string | undefined): string[] | undefined {
  const list = (raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  return list.length > 0 ? [...new Set(list)] : undefined
}

// "YYYY-MM-DD HH:MM:SS +0700" — format `expiry.start_time` Midtrans, dalam WIB.
export function formatMidtransTime(d: Date): string {
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${wib.getUTCFullYear()}-${p(wib.getUTCMonth() + 1)}-${p(wib.getUTCDate())} ` +
    `${p(wib.getUTCHours())}:${p(wib.getUTCMinutes())}:${p(wib.getUTCSeconds())} +0700`
  )
}

export type SnapPayloadOptions = { now?: Date; enabledPayments?: string[]; durationSeconds?: number }

// Menyusun badan permintaan Snap. MURNI supaya bentuknya bisa diuji tanpa jaringan.
export function buildSnapPayload(order: Order, origin: string, opts: SnapPayloadOptions = {}): Record<string, unknown> {
  const now = opts.now ?? new Date()
  const minutes = Math.round((opts.durationSeconds ?? PAYMENT_DURATION_SECONDS) / 60)

  // Pembeli dipulangkan ke halaman yang membaca status FRESH dari Supabase — sama dengan Xendit.
  // Midtrans menambahkan `order_id`, `status_code`, `transaction_status` ke URL ini; halaman itu
  // sengaja tak mempercayainya, status yang sah hanya datang dari webhook.
  const base = origin.replace(/\/+$/, '')
  const finish = `${base}/checkout/success?invoice=${encodeURIComponent(order.orderId)}`

  const email = order.customerEmail?.trim()
  const phone = order.customerPhone?.trim()

  return {
    transaction_details: { order_id: order.orderId, gross_amount: order.totalAmount },
    customer_details: {
      first_name: order.customerName.slice(0, 50),
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
    },
    ...(opts.enabledPayments && opts.enabledPayments.length > 0 ? { enabled_payments: opts.enabledPayments } : {}),
    // 3-D Secure untuk kartu kredit — wajib untuk merchant baru di Indonesia.
    credit_card: { secure: true },
    callbacks: { finish },
    // `expiry` = umur TRANSAKSI, dihitung dari saat tagihan dibuat (bukan saat pembeli memilih metode —
    // tanpa start_time, Midtrans menghitungnya dari pemilihan metode dan tenggat cron kita jadi meleset).
    // `page_expiry` = umur HALAMAN Snap; disamakan supaya tautan yang tersimpan mati bersamaan.
    expiry: { start_time: formatMidtransTime(now), unit: 'minute', duration: minutes },
    page_expiry: { duration: minutes, unit: 'minutes' },
    // Nomor invoice ikut sebagai field bebas — tampil di dashboard Midtrans & kembali di notifikasi.
    custom_field1: order.orderId,
  }
}

export type SnapTransaction = {
  token: string
  paymentUrl: string // redirect_url — tujuan redirect pembeli (→ orders.invoice_url)
  expiresAt: string // ISO 8601, dihitung sendiri: Snap tak mengembalikannya
}

export type CreateSnapResult =
  | { ok: true; transaction: SnapTransaction }
  | { ok: false; reason: 'not-configured' | 'blocked-environment' | 'invalid-order' | 'http-error' | 'no-session-url' | 'network'; detail: string }

export async function createSnapTransaction(order: Order, origin: string): Promise<CreateSnapResult> {
  if (!Number.isInteger(order.totalAmount) || order.totalAmount <= 0) {
    return { ok: false, reason: 'invalid-order', detail: `nominal pesanan tidak valid: ${order.totalAmount}` }
  }
  if (!origin) return { ok: false, reason: 'invalid-order', detail: 'origin situs tak diketahui' }

  const credentials = midtransCredentials()
  if (!credentials.ok) {
    console.warn(`${LOG} ${order.orderId} DIBATALKAN — ${credentials.detail}`)
    return { ok: false, reason: credentials.reason, detail: credentials.detail }
  }

  const now = new Date()
  const payload = buildSnapPayload(order, origin, {
    now,
    enabledPayments: enabledPaymentsFromEnv(process.env[ENABLED_PAYMENTS_ENV]),
  })
  console.log(
    `${LOG} membuat transaksi ${order.orderId} nominal=${order.totalAmount} (kunci ${credentials.production ? 'PRODUCTION' : 'sandbox'})`,
  )

  try {
    const res = await fetch(`${credentials.snapBase}/snap/v1/transactions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: credentials.authHeader,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await res.text()
    if (!res.ok) {
      // Midtrans membalas { error_messages: [...] }. 401 = kunci salah; 4xx lain = parameter.
      return { ok: false, reason: 'http-error', detail: `${res.status} ${describeError(text)}` }
    }

    const root = JSON.parse(text) as Record<string, unknown>
    const token = typeof root.token === 'string' ? root.token : ''
    const paymentUrl = typeof root.redirect_url === 'string' ? root.redirect_url : ''
    if (!token || !paymentUrl) {
      return { ok: false, reason: 'no-session-url', detail: `respons tak lengkap: ${text.slice(0, 300)}` }
    }

    return {
      ok: true,
      transaction: {
        token,
        paymentUrl,
        expiresAt: new Date(now.getTime() + PAYMENT_DURATION_SECONDS * 1000).toISOString(),
      },
    }
  } catch (e) {
    // Hanya `name`: pesan error fetch di sebagian runtime memuat detail request.
    return { ok: false, reason: 'network', detail: e instanceof Error ? e.name : 'unknown' }
  }
}

// Pesan galat Midtrans untuk LOG. Snap memakai `error_messages[]`, Core API `status_message`.
export function describeError(text: string): string {
  try {
    const root = JSON.parse(text) as Record<string, unknown>
    if (Array.isArray(root.error_messages)) return root.error_messages.join('; ')
    if (typeof root.status_message === 'string') return root.status_message
  } catch {
    // bukan JSON
  }
  return text.slice(0, 200)
}
