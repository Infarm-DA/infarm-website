// src/lib/midtrans/notification.ts
// Verifikasi & pemetaan notifikasi (webhook) Midtrans. MURNI — tanpa I/O; server key dioper sebagai
// argumen supaya seluruh aturan bisa diuji tanpa env, jaringan, maupun database.
//
// ── Verifikasi: signature_key, bukan token statis ──
// Berbeda dari Xendit (header statis `x-callback-token`), Midtrans MENANDATANGANI setiap notifikasi:
//   signature_key = SHA512(order_id + status_code + gross_amount + ServerKey)   (hex)
// (docs "HTTP(S) Notification / Webhooks" → Verifying Notification Authenticity). Payload yang
// tandatangannya tak cocok tak boleh diproses sama sekali.
//
// ── Lalu status dibaca ULANG dari Get Status API ──
// Docs Midtrans menyarankan memastikan status lewat GET /v2/{order_id}/status sebelum memenuhi
// pesanan, dan menyebut dua sifat notifikasi yang membuat itu perlu: (1) bisa datang TIDAK BERURUTAN
// (settlement sebelum pending), (2) bisa terkirim GANDA. Status dari API adalah keadaan TERKINI
// transaksi, jadi notifikasi `pending` yang tiba terlambat sesudah `settlement` tak bisa lagi menarik
// pesanan mundur. Route memakai fungsi di berkas ini pada jawaban Get Status, bukan pada payload.
//
// ── Arti status (docs "Transaction Status") ──
//   settlement       uang masuk                                  → Lunas
//   capture          kartu berhasil ditagih; Lunas HANYA bila fraud_status 'accept' (atau tak ada)
//   pending / authorize  menunggu pembeli / pre-otorisasi       → tak ada perubahan
//   deny / failure   SATU percobaan ditolak/galat; pembeli masih bisa mencoba lagi di halaman Snap
//                    selama tagihan hidup                        → pesanan DIBIARKAN
//   expire           tagihan kedaluwarsa                         → pesanan ditutup, stok dilepas
//   cancel           dibatalkan merchant (kita sendiri, lewat API) → pesanan ditutup, stok dilepas
//   refund / partial_refund                                      → urusan jalur pengembalian dana

import { createHash, timingSafeEqual } from 'node:crypto'

// === Tanda tangan ===

export function expectedSignature(orderId: string, statusCode: string, grossAmount: string, serverKey: string): string {
  return createHash('sha512').update(`${orderId}${statusCode}${grossAmount}${serverKey}`, 'utf8').digest('hex')
}

export type SignatureCheck = { ok: true } | { ok: false; reason: 'missing-fields' | 'mismatch' }

// Membandingkan `signature_key` payload dengan tanda tangan yang dihitung, secara waktu-konstan.
// Nilai dipakai PERSIS seperti dikirim (string `gross_amount` "10000.00", bukan angka hasil parse):
// mengubah bentuknya sebelum di-hash membuat tanda tangan asli pun gagal cocok.
export function verifySignature(body: unknown, serverKey: string): SignatureCheck {
  if (typeof body !== 'object' || body === null) return { ok: false, reason: 'missing-fields' }
  const b = body as Record<string, unknown>
  const orderId = typeof b.order_id === 'string' ? b.order_id : ''
  const statusCode = typeof b.status_code === 'string' ? b.status_code : ''
  const grossAmount = typeof b.gross_amount === 'string' ? b.gross_amount : ''
  const given = typeof b.signature_key === 'string' ? b.signature_key.trim().toLowerCase() : ''
  if (!orderId || !statusCode || !grossAmount || !given) return { ok: false, reason: 'missing-fields' }

  const a = Buffer.from(given)
  const e = Buffer.from(expectedSignature(orderId, statusCode, grossAmount, serverKey))
  if (a.length !== e.length) return { ok: false, reason: 'mismatch' }
  return timingSafeEqual(a, e) ? { ok: true } : { ok: false, reason: 'mismatch' }
}

// === Status transaksi ===

// Bentuk yang dipakai dari notifikasi maupun jawaban Get Status (keduanya berbagi field ini).
export type MidtransTransaction = {
  orderId: string
  transactionStatus: string // lowercase: settlement, capture, pending, …
  fraudStatus?: string
  grossAmount: number
  paymentType?: string
  transactionId?: string
  // Untuk metode bayar yang tercatat di OMS
  vaBank?: string
  store?: string
  // Refund — ada pada status refund/partial_refund
  refundKey?: string
  // Waktu uang benar-benar masuk menurut Midtrans (ISO, +07:00) → orders.paid_at. Hanya ada pada
  // transaksi settlement; kosong untuk status lain.
  settlementTime?: string
}

// Midtrans menulis waktu sebagai "YYYY-MM-DD HH:mm:ss" dalam zona GMT+7 (WIB) tanpa penanda zona.
// Diubah ke ISO ber-+07:00 supaya Postgres tak menafsirkannya sebagai UTC — selisih 7 jam bisa
// memindahkan pembayaran dini hari ke tanggal (bahkan bulan) yang salah. Bentuk lain → undefined.
export function midtransTimeToIso(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(value.trim())
  if (!m) return undefined
  const iso = `${m[1]}T${m[2]}+07:00`
  return Number.isNaN(Date.parse(iso)) ? undefined : iso
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

// Membaca objek transaksi Midtrans. null bila tak ada order_id atau transaction_status — tanpa
// keduanya tak ada pesanan yang bisa dicari maupun keputusan yang bisa diambil.
export function parseTransaction(body: unknown): MidtransTransaction | null {
  if (typeof body !== 'object' || body === null) return null
  const b = body as Record<string, unknown>
  const orderId = str(b.order_id)
  const transactionStatus = str(b.transaction_status)?.toLowerCase()
  if (!orderId || !transactionStatus) return null

  // `gross_amount` dikirim sebagai string ber-2 desimal ("10000.00"). Tak terbaca → 0, dan 0 akan
  // tertangkap sebagai kurang bayar (menolak-dengan-aman).
  const gross = Number.parseFloat(String(b.gross_amount ?? ''))

  const va = Array.isArray(b.va_numbers) ? (b.va_numbers[0] as Record<string, unknown> | undefined) : undefined
  const vaBank = str(va?.bank) ?? (str(b.permata_va_number) ? 'permata' : undefined)

  // Refund terakhir (bila ada) — `refunds[]` di Get Status, `refund_key` di notifikasi refund.
  const refunds = Array.isArray(b.refunds) ? (b.refunds as Record<string, unknown>[]) : []
  const refundKey = str(b.refund_key) ?? str(refunds[refunds.length - 1]?.refund_key)

  const fraudStatus = str(b.fraud_status)?.toLowerCase()
  const paymentType = str(b.payment_type)?.toLowerCase()
  const transactionId = str(b.transaction_id)
  const store = str(b.store)
  const settlementTime = midtransTimeToIso(b.settlement_time)
  return {
    orderId,
    transactionStatus,
    ...(fraudStatus ? { fraudStatus } : {}),
    grossAmount: Number.isFinite(gross) ? gross : 0,
    ...(paymentType ? { paymentType } : {}),
    ...(transactionId ? { transactionId } : {}),
    ...(vaBank ? { vaBank } : {}),
    ...(store ? { store } : {}),
    ...(refundKey ? { refundKey } : {}),
    ...(settlementTime ? { settlementTime } : {}),
  }
}

// Tindakan atas sebuah pesanan. Sengaja berbentuk sama dengan PaymentOutcome Xendit
// (lib/xendit/webhook.ts) supaya kedua webhook memakai penangan efek yang sama
// (lib/payment-settlement.ts).
export type MidtransOutcome =
  | { kind: 'paid' }
  | { kind: 'failed' }
  | { kind: 'attempt-failed' }
  | { kind: 'pending' }
  | { kind: 'refund' }
  | { kind: 'ignored'; rawStatus: string }
  | { kind: 'underpaid'; paidAmount: number; expectedAmount: number }

// Apakah status sebuah transaksi berarti LUNAS — tanpa memeriksa nominal. Dipakai webhook untuk
// mengenali notifikasi lunas yang tiba SEBELUM Get Status ikut berubah (lihat route webhook).
export function statusMeansPaid(tx: Pick<MidtransTransaction, 'transactionStatus' | 'fraudStatus'>): boolean {
  const s = tx.transactionStatus
  return s === 'settlement' || (s === 'capture' && (!tx.fraudStatus || tx.fraudStatus === 'accept'))
}

// `expectedAmount` dari DB (orders.jumlah_total), BUKAN dari payload — alasan sama dengan Xendit.
export function resolveMidtransOutcome(tx: MidtransTransaction, expectedAmount: number): MidtransOutcome {
  const s = tx.transactionStatus

  if (statusMeansPaid(tx)) {
    if (tx.grossAmount < expectedAmount) {
      return { kind: 'underpaid', paidAmount: tx.grossAmount, expectedAmount }
    }
    return { kind: 'paid' }
  }

  // capture yang ditahan FDS (`challenge`) menunggu keputusan; yang ditolak (`deny`) = percobaan gagal.
  if (s === 'capture') return tx.fraudStatus === 'deny' ? { kind: 'attempt-failed' } : { kind: 'pending' }
  if (s === 'pending' || s === 'authorize') return { kind: 'pending' }
  if (s === 'deny' || s === 'failure') return { kind: 'attempt-failed' }
  if (s === 'expire' || s === 'cancel') return { kind: 'failed' }
  if (s === 'refund' || s === 'partial_refund') return { kind: 'refund' }
  return { kind: 'ignored', rawStatus: s }
}

// === Metode bayar ===

// `payment_type` Midtrans → kode kanal yang dikenali lib/payment-method.ts (tabel itu sudah memuat
// nama-nama ini dari era Xendit), supaya label OMS & aturan refund "transfer bank tak bisa
// dikembalikan otomatis" berlaku tanpa perubahan.
export function paymentMethodOf(tx: MidtransTransaction): string | undefined {
  switch (tx.paymentType) {
    case undefined:
      return undefined
    case 'credit_card':
      return 'CREDIT_CARD'
    case 'gopay':
      return 'GOPAY'
    case 'shopeepay':
      return 'SHOPEEPAY'
    case 'dana':
      return 'DANA'
    case 'ovo':
      return 'OVO'
    case 'qris':
    case 'other_qris':
      return 'QRIS'
    case 'bank_transfer':
      // `va_numbers[0].bank` ('bca', 'bni', 'bri', …) atau 'permata'
      return tx.vaBank ? `${tx.vaBank.toUpperCase()}_VIRTUAL_ACCOUNT` : 'BANK_TRANSFER'
    case 'echannel':
      return 'MANDIRI_VIRTUAL_ACCOUNT' // Mandiri Bill Payment
    case 'cstore':
      return tx.store ? tx.store.toUpperCase() : 'RETAIL_OUTLET'
    case 'akulaku':
      return 'AKULAKU'
    case 'kredivo':
      return 'KREDIVO'
    default:
      return tx.paymentType.toUpperCase()
  }
}
