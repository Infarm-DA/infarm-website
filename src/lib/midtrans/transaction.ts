// src/lib/midtrans/transaction.ts
// Core API Midtrans untuk transaksi yang SUDAH ada: baca status, kedaluwarsakan, kembalikan dana.
// SERVER ONLY. Semua berbasis `order_id` (= nomor invoice) — kita tak perlu menyimpan id transaksi
// Midtrans untuk memanggil apa pun di sini.
//
//   GET  {api}/v2/{order_id}/status
//   POST {api}/v2/{order_id}/expire
//   POST {api}/v2/{order_id}/refund   { refund_key, amount, reason }
//
// ⚠️ Status bisnis ada di `status_code` DI DALAM badan, bukan hanya di HTTP status: mis. expire yang
// berhasil dijawab `status_code: "407"`, refund yang disetujui `"200"`. Keduanya dibaca.

import 'server-only'

import { midtransCredentials } from '@/lib/midtrans/config'
import { describeError } from '@/lib/midtrans/snap'
import { parseTransaction, type MidtransTransaction } from '@/lib/midtrans/notification'

const LOG = '[midtrans-tx]'
const REQUEST_TIMEOUT_MS = 12_000

type Raw = { httpStatus: number; body: Record<string, unknown>; text: string }

async function call(method: 'GET' | 'POST', orderId: string, action: string, body?: unknown):
  Promise<{ ok: true; raw: Raw } | { ok: false; reason: 'not-configured' | 'network'; detail: string }> {
  const credentials = midtransCredentials()
  if (!credentials.ok) return { ok: false, reason: 'not-configured', detail: credentials.detail }
  try {
    const res = await fetch(`${credentials.apiBase}/v2/${encodeURIComponent(orderId)}/${action}`, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: credentials.authHeader,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await res.text()
    let parsed: Record<string, unknown> = {}
    try {
      parsed = JSON.parse(text) as Record<string, unknown>
    } catch {
      // badan bukan JSON — dibiarkan kosong, pemanggil menilai lewat httpStatus
    }
    return { ok: true, raw: { httpStatus: res.status, body: parsed, text } }
  } catch (e) {
    return { ok: false, reason: 'network', detail: e instanceof Error ? e.name : 'unknown' }
  }
}

function statusCodeOf(raw: Raw): string {
  return typeof raw.body.status_code === 'string' ? raw.body.status_code : String(raw.httpStatus)
}

// === Status ===

export type StatusResult =
  | { ok: true; transaction: MidtransTransaction }
  | { ok: false; reason: 'not-configured' | 'not-found' | 'http-error' | 'network'; detail: string }

// Keadaan TERKINI transaksi. `not-found` = belum ada transaksi untuk order_id ini — terjadi bila
// pembeli membuka halaman Snap tapi belum memilih metode bayar (Snap baru membuat transaksi saat
// metode dipilih).
export async function getTransactionStatus(orderId: string): Promise<StatusResult> {
  const r = await call('GET', orderId, 'status')
  if (!r.ok) return r
  const code = statusCodeOf(r.raw)
  if (code === '404' || r.raw.httpStatus === 404) {
    return { ok: false, reason: 'not-found', detail: describeError(r.raw.text) }
  }
  const tx = parseTransaction(r.raw.body)
  if (!tx) return { ok: false, reason: 'http-error', detail: `${code} ${describeError(r.raw.text)}` }
  return { ok: true, transaction: tx }
}

// === Kedaluwarsakan ===

export type ExpireResult =
  | { ok: true; status: string }
  | { ok: false; reason: 'not-configured' | 'already-settled' | 'http-error' | 'network'; detail: string; paymentType?: string }

// Menutup tagihan supaya TIDAK BISA dibayar lagi. Dipanggil saat pesanan dibatalkan — padanan
// cancelXenditSession(). TIDAK memindahkan uang dan TIDAK menyentuh database.
//
// ── Belum ada transaksi = tak ada yang perlu ditutup di sisi Midtrans ──
// Bila pembeli belum pernah memilih metode bayar, order_id belum dikenal Core API (404). Tak ada uang
// yang bisa masuk lewat transaksi yang tak ada, jadi ini dilaporkan ok. ⚠️ Halaman Snap-nya sendiri
// tetap bisa dibuka sampai `page_expiry` (Midtrans tak punya API untuk mematikan token Snap); pembeli
// yang membayar di tab yang masih terbuka akan tertangkap webhook sebagai "pembayaran masuk untuk
// pesanan yang sudah dibatalkan" → perlu refund manual, sama seperti jalur Xendit.
//
// `transactionId` (orders.id_transaksi) dicoba bila order_id tak dikenal — DANA hanya bisa dicari &
// ditutup lewat transaction_id (lihat getTransactionStatusByAny di bawah). Token Snap yang masih
// tersimpan di kolom itu tak dikenal Get Status, jadi tak mengubah hasil untuk metode lain.
export async function expireTransaction(orderId: string, transactionId?: string): Promise<ExpireResult> {
  const status = await getTransactionStatusByAny([orderId, transactionId])
  if (!status.ok) {
    if (status.reason === 'not-found') {
      console.log(`${LOG} ${orderId} belum punya transaksi Midtrans — tak ada yang perlu dikedaluwarsakan`)
      return { ok: true, status: 'NO_TRANSACTION' }
    }
    return { ok: false, reason: status.reason === 'not-configured' ? 'not-configured' : status.reason === 'network' ? 'network' : 'http-error', detail: status.detail }
  }

  const s = status.transaction.transactionStatus
  if (s === 'settlement' || s === 'capture') {
    return { ok: false, reason: 'already-settled', detail: `transaksi berstatus ${s} — sudah dibayar, tak bisa dikedaluwarsakan` }
  }
  if (s === 'expire' || s === 'cancel' || s === 'deny' || s === 'failure') {
    return { ok: true, status: s.toUpperCase() }
  }

  // Expire dicoba lewat order_id dulu (semua metode selain DANA), lalu lewat transaction_id bila
  // order_id dijawab 404. Jangan menebak dari order_id di jawaban Get Status: untuk DANA, Get Status
  // lewat transaction_id mengembalikan order_id = nomor invoice kita, padahal expire lewat nomor
  // invoice itu tetap 404 "Transaction doesn't exist" (uji preview INV-20261103-PBT6RJ9T, 3 Nov 2026).
  //
  // DANA sama sekali TIDAK mendukung Expire — lewat transaction_id pun 404 (INV-20261103-ZT00D90H).
  // Docs DANA Midtrans hanya menyediakan Get Status, Refund, dan CANCEL, semuanya lewat
  // transaction_id. Jadi bila semua expire 404, tagihan ditutup dengan Cancel; hasilnya sama-sama
  // tak bisa dibayar lagi.
  const targets = [...new Set([orderId, status.transaction.transactionId, transactionId].map((id) => id?.trim()).filter((id): id is string => Boolean(id)))]
  let code = ''
  let text = ''
  for (const target of targets) {
    const r = await call('POST', target, 'expire')
    if (!r.ok) return r
    code = statusCodeOf(r.raw)
    text = r.raw.text
    if (code === '407' || r.raw.body.transaction_status === 'expire') {
      console.log(`${LOG} ${orderId} dikedaluwarsakan${target === orderId ? '' : ` lewat transaction_id ${target}`}`)
      return { ok: true, status: 'EXPIRED' }
    }
    if (code !== '404' && r.raw.httpStatus !== 404) break
  }
  const txId = status.transaction.transactionId?.trim() || transactionId?.trim()
  if ((code === '404' || code === '') && txId) {
    const r = await call('POST', txId, 'cancel')
    if (!r.ok) return r
    code = statusCodeOf(r.raw)
    text = r.raw.text
    if (code === '200' || r.raw.body.transaction_status === 'cancel') {
      console.log(`${LOG} ${orderId} dibatalkan lewat cancel transaction_id ${txId} (metode tanpa expire, mis. DANA)`)
      return { ok: true, status: 'CANCELLED' }
    }
  }
  return { ok: false, reason: 'http-error', detail: `${code} ${describeError(text)}`, paymentType: status.transaction.paymentType }
}

// Status dengan beberapa kandidat id, dicoba berurutan; yang pertama ditemukan dipakai.
//
// DANA (dan metode BI-SNAP lain) TIDAK bisa dicari lewat order_id: Get Status menjawab 404 walau
// transaksinya Settlement di dashboard (INV-20261021-YCZAJXW3 & BHQEA8GD, 21 Okt 2026 — log
// "tak dikenal Get Status"). Docs DANA Midtrans: Get Status memakai transaction_id. Metode lain
// tetap bisa dicari lewat keduanya, jadi urutan kandidat aman untuk semua metode.
export async function getTransactionStatusByAny(ids: Array<string | undefined>): Promise<StatusResult> {
  const unik = [...new Set(ids.map((id) => id?.trim()).filter((id): id is string => Boolean(id)))]
  let last: StatusResult = { ok: false, reason: 'not-found', detail: 'tanpa id' }
  for (const id of unik) {
    last = await getTransactionStatus(id)
    if (last.ok || last.reason !== 'not-found') return last
  }
  return last
}

// === Pengembalian dana ===

export type RefundResult =
  | { ok: true; status: string; reference: string; amount: number }
  | { ok: false; reason: 'not-configured' | 'not-refundable' | 'http-error' | 'network'; detail: string; errorCode?: string }

// Mengembalikan dana penuh sebuah transaksi `settlement` ke sumbernya (kartu, GoPay, ShopeePay,
// DANA, OVO, QRIS — docs Refund). `refundKey` = kunci idempoten kita (huruf/angka/`-`/`_`); Midtrans
// menerima pengulangan dengan kunci yang sama sampai 7 hari, jadi percobaan ulang tak mengirim dua kali.
//
// Status yang dijawab:
//   200 disetujui · 406 refund_key ganda · 412 transaksi tak bisa diubah (mis. VA, belum settlement)
//   · 414 nominal tak valid · 401 kunci salah
// `transactionId` (bila ada) dipakai di URL menggantikan order_id — wajib untuk DANA, lihat
// getTransactionStatusByAny di atas.
export async function refundTransaction(input: { orderId: string; transactionId?: string; refundKey: string; amount: number; reason: string }): Promise<RefundResult> {
  const r = await call('POST', input.transactionId?.trim() || input.orderId, 'refund', {
    refund_key: input.refundKey,
    amount: input.amount,
    reason: input.reason.slice(0, 255),
  })
  if (!r.ok) return r
  const code = statusCodeOf(r.raw)
  const detail = describeError(r.raw.text)

  if (code === '200' || code === '201') {
    const status = typeof r.raw.body.transaction_status === 'string' ? r.raw.body.transaction_status : 'refund'
    const amount = Number.parseFloat(String(r.raw.body.refund_amount ?? input.amount))
    return { ok: true, status, reference: input.refundKey, amount: Number.isFinite(amount) ? amount : input.amount }
  }
  // 412: "Merchant cannot modify the status of the transaction" — kanal/status yang tak bisa
  // dikembalikan lewat API. Admin perlu jalur manual, mengulang tak menolong.
  if (code === '412') return { ok: false, reason: 'not-refundable', detail, errorCode: code }
  return { ok: false, reason: 'http-error', detail: `${code} ${detail}`, errorCode: code }
}
