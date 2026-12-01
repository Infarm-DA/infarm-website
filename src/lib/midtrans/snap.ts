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
// `gross_amount` = orders.jumlah_total apa adanya (INTEGER rupiah), selalu dari DB.
//
// `item_details` (rincian barang di dashboard Midtrans → Product details) dikirim sejak 22 Okt 2026,
// dengan DUA pengaman. Midtrans mewajibkan jumlah seluruh baris sama persis dengan gross_amount;
// selisih Rp1 membuat SELURUH pembuatan tagihan ditolak dan pembeli tak bisa membayar.
//   1. buildItemDetails() menghitung ulang jumlahnya; tidak pas → item_details tidak dikirim.
//   2. Midtrans tetap menolak permintaan yang memuat item_details → diulang SEKALI tanpanya.
// Rincian barang hanya pelengkap tampilan; ia tak boleh menjadi alasan checkout gagal.

import 'server-only'

import { deploymentEnv } from '@/lib/deployment-env'
import { midtransCredentials } from '@/lib/midtrans/config'
import { PAYMENT_DURATION_SECONDS } from '@/lib/payment-window'
import type { Order } from '@/types/order'

const LOG = '[midtrans-snap]'
const REQUEST_TIMEOUT_MS = 12_000

// Env daftar metode bayar yang boleh tampil di halaman Snap, dipisah koma, kode `enabled_payments`
// Midtrans (mis. `other_qris,gopay,shopeepay,ovo,dana,bca_va`).
//
// KOSONG = tidak dikirim = semua metode yang aktif di akun tampil (sumber kebenarannya dashboard
// Midtrans). Sengaja opsional dengan alasan yang sama seperti XENDIT_ALLOWED_CHANNELS: kode yang
// belum aktif di akun bisa membuat Snap menolak. Kesepakatan metode bayar 2026-11-20: QRIS,
// GoPay/ShopeePay/OVO/DANA, VA — tanpa kartu kredit (lihat CLAUDE.md → "Metode bayar yang dipakai").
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

// === Notifikasi untuk deployment PREVIEW ===
//
// Midtrans hanya punya SATU Payment Notification URL per akun (dashboard), dan akun sandbox dipakai
// bersama oleh production (masa uji) dan semua preview PR. Tanpa ini, pesanan yang dibayar di
// preview memberi kabar ke production — yang tak mengenal invoice-nya (database terpisah) — sehingga
// pesanan preview tak pernah Lunas.
//
// Header `X-Override-Notification` (fitur resmi Midtrans, per transaksi) mengganti tujuan notifikasi
// HANYA untuk transaksi itu. Dipasang HANYA di deployment preview (deploymentEnv) dan kunci sandbox:
// production tak pernah mengirim header ini, jadi tetap memakai URL dashboard. Lokal (deployment
// 'development') juga tidak — localhost tak bisa dijangkau Midtrans.
//
// Preview dilindungi Vercel Authentication, jadi URL membawa `x-vercel-protection-bypass` dari
// VERCEL_AUTOMATION_BYPASS_SECRET (diisi Vercel otomatis setelah "Protection Bypass for Automation"
// diaktifkan). Secret itu hanya membuka deployment PREVIEW, dan hanya terkirim ke Midtrans sandbox.
//
// Host dibatasi ke *.vercel.app: origin berasal dari header permintaan, dan notifikasi tak boleh
// bisa diarahkan ke host lain.
export const NOTIFICATION_OVERRIDE_HEADER = 'X-Override-Notification'

export function previewNotificationUrl(
  origin: string,
  env: Record<string, string | undefined> = process.env,
  production = false,
): string | undefined {
  if (production || deploymentEnv(env) !== 'preview') return undefined
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.vercel.app')) return undefined
  const target = new URL('/api/webhooks/midtrans', url.origin)
  const bypass = env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim()
  if (bypass) target.searchParams.set('x-vercel-protection-bypass', bypass)
  return target.toString()
}

export type SnapItem = { id: string; name: string; price: number; quantity: number }

// Batas Midtrans untuk `id` & `name` item.
const cut50 = (s: string) => s.slice(0, 50)

// Rincian tagihan sebagai baris item, mengikuti rumus total checkout (lib/promo-cart.ts):
//   jumlah_total = subtotal barang + ongkir − diskon − ongkir yang ditanggung promo
// Diskon & subsidi ongkir dikirim sebagai baris BERHARGA MINUS — cara yang didokumentasikan Midtrans
// untuk potongan/voucher. Produk gratis hadiah promo (harga 0) dilewati: tak menambah tagihan.
// undefined bila ada nilai yang tak bulat atau jumlahnya tak sama persis dengan total pesanan.
export function buildItemDetails(order: Order): SnapItem[] | undefined {
  const lines: SnapItem[] = []
  const dipakai = new Set<string>()
  for (const it of order.items ?? []) {
    if (!(it.price > 0)) continue
    const nama = it.variantName ? `${it.name} (${it.variantName})` : it.name
    // SKU tampil sebagai "Product ID" di dashboard Midtrans — itu yang dicari FAT/CS dan gudang,
    // bukan UUID database. Pesanan dengan produk tanpa SKU jatuh ke id varian/produk.
    const dasar = it.sku?.trim() || it.variantId || it.productId
    let id = cut50(dasar)
    // id ganda (produk yang sama di dua baris, mis. dari paket) diberi akhiran supaya tetap unik.
    for (let n = 2; dipakai.has(id); n++) id = cut50(`${dasar}-${n}`)
    dipakai.add(id)
    lines.push({ id, name: cut50(nama || 'Produk'), price: it.price, quantity: it.quantity })
  }
  if (lines.length === 0) return undefined

  const ongkir = order.shippingCost ?? 0
  const subsidi = order.shippingSubsidy ?? 0
  const diskon = order.discount ?? 0
  if (ongkir > 0) lines.push({ id: 'ONGKIR', name: 'Ongkos kirim', price: ongkir, quantity: 1 })
  if (subsidi > 0) lines.push({ id: 'GRATIS-ONGKIR', name: 'Gratis ongkir (promo)', price: -subsidi, quantity: 1 })
  if (diskon > 0) lines.push({ id: 'DISKON', name: 'Diskon promo', price: -diskon, quantity: 1 })

  const bulat = lines.every((l) => Number.isInteger(l.price) && Number.isInteger(l.quantity) && l.quantity >= 1)
  const jumlah = lines.reduce((a, l) => a + l.price * l.quantity, 0)
  return bulat && jumlah === order.totalAmount ? lines : undefined
}

export type SnapPayloadOptions = { now?: Date; enabledPayments?: string[]; durationSeconds?: number; withItems?: boolean }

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
  const items = opts.withItems === false ? undefined : buildItemDetails(order)

  // Objek callback dompet hanya boleh dikirim bila metodenya ikut tampil. Midtrans MENOLAK seluruh
  // tagihan ("Shopeepay callback url can't be used if shopeepay payment type is not enabled") bila
  // `shopeepay.callback_url` dikirim sementara `shopeepay` tak ada di enabled_payments — terjadi di
  // uji beli asli production 1 Des 2026 (INV-20261201-91HFX69G), karena daftar production belum
  // memuat ShopeePay. Daftar kosong = semua metode aktif di akun tampil → callback tetap dikirim.
  const daftar = opts.enabledPayments && opts.enabledPayments.length > 0 ? opts.enabledPayments : null
  const metodeTampil = (kode: string) => daftar === null || daftar.includes(kode)

  return {
    transaction_details: { order_id: order.orderId, gross_amount: order.totalAmount },
    ...(items ? { item_details: items } : {}),
    customer_details: {
      first_name: order.customerName.slice(0, 50),
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
    },
    ...(opts.enabledPayments && opts.enabledPayments.length > 0 ? { enabled_payments: opts.enabledPayments } : {}),
    // 3-D Secure untuk kartu kredit — wajib untuk merchant baru di Indonesia. Kartu tak dipakai sejak
    // 2026-11-20 (tak ada di MIDTRANS_ENABLED_PAYMENTS), tapi dibiarkan supaya bila kelak diaktifkan
    // lagi transaksinya tetap aman.
    credit_card: { secure: true },
    callbacks: { finish },
    // Pembeli dari HP membayar di APLIKASI GoPay/ShopeePay (deeplink), bukan di halaman Snap, jadi
    // `callbacks.finish` saja tak membawanya pulang: setelah bayar ia tertinggal di aplikasi dompet.
    // Dua objek ini memberi tahu aplikasi dompet ke mana kembali (docs Snap: gopay.enable_callback +
    // callback_url, shopeepay.callback_url). GoPay hanya menghormati URL dari request API, bukan
    // dari dashboard. Tujuannya sama dengan `finish` — halaman yang membaca status dari database.
    // Hanya untuk metode yang ada di enabled_payments (lihat `metodeTampil` di atas).
    ...(metodeTampil('gopay') ? { gopay: { enable_callback: true, callback_url: finish } } : {}),
    ...(metodeTampil('shopeepay') ? { shopeepay: { callback_url: finish } } : {}),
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
  const enabledPayments = enabledPaymentsFromEnv(process.env[ENABLED_PAYMENTS_ENV])
  const payload = buildSnapPayload(order, origin, { now, enabledPayments })
  if (!('item_details' in payload)) {
    console.log(`${LOG} ${order.orderId} item_details tidak dikirim (jumlah baris tak sama dengan total)`)
  }
  console.log(
    `${LOG} membuat transaksi ${order.orderId} nominal=${order.totalAmount} (kunci ${credentials.production ? 'PRODUCTION' : 'sandbox'})`,
  )

  const notifyUrl = previewNotificationUrl(origin, process.env, credentials.production)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: credentials.authHeader,
    ...(notifyUrl ? { [NOTIFICATION_OVERRIDE_HEADER]: notifyUrl } : {}),
  }
  // Hanya origin yang dicatat — URL lengkapnya memuat secret bypass.
  if (notifyUrl) {
    const bypass = new URL(notifyUrl).searchParams.has('x-vercel-protection-bypass')
    console.log(
      `${LOG} ${order.orderId} notifikasi preview → ${new URL(notifyUrl).origin}/api/webhooks/midtrans` +
        ` (bypass proteksi: ${bypass ? 'ada' : 'TIDAK ADA — notifikasi akan ditolak 401 oleh Vercel Authentication'})`,
    )
  }

  try {
    const res = await fetch(`${credentials.snapBase}/snap/v1/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await res.text()
    if (!res.ok) {
      // Ditolak dengan item_details terlampir (4xx parameter, bukan 401 kunci salah): ulang SEKALI
      // tanpa rincian barang. Pembeli tetap bisa membayar; yang hilang hanya tampilan di dashboard.
      if ('item_details' in payload && res.status >= 400 && res.status < 500 && res.status !== 401) {
        console.warn(`${LOG} ${order.orderId} ditolak dengan item_details (${res.status} ${describeError(text)}) — diulang tanpa rincian`)
        return createSnapWithoutItems(order, origin, now, enabledPayments, credentials, headers)
      }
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

// Pengulangan tanpa item_details — sama persis dengan permintaan pertama selain rincian barang.
async function createSnapWithoutItems(
  order: Order,
  origin: string,
  now: Date,
  enabledPayments: string[] | undefined,
  credentials: Extract<ReturnType<typeof midtransCredentials>, { ok: true }>,
  headers: Record<string, string>,
): Promise<CreateSnapResult> {
  const payload = buildSnapPayload(order, origin, { now, enabledPayments, withItems: false })
  try {
    const res = await fetch(`${credentials.snapBase}/snap/v1/transactions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await res.text()
    if (!res.ok) return { ok: false, reason: 'http-error', detail: `${res.status} ${describeError(text)}` }
    const root = JSON.parse(text) as Record<string, unknown>
    const token = typeof root.token === 'string' ? root.token : ''
    const paymentUrl = typeof root.redirect_url === 'string' ? root.redirect_url : ''
    if (!token || !paymentUrl) return { ok: false, reason: 'no-session-url', detail: `respons tak lengkap: ${text.slice(0, 300)}` }
    return { ok: true, transaction: { token, paymentUrl, expiresAt: new Date(now.getTime() + PAYMENT_DURATION_SECONDS * 1000).toISOString() } }
  } catch (e) {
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
