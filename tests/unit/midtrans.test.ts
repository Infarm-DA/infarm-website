// tests/unit/midtrans.test.ts
// Integrasi Midtrans ditulis 2026-10-21 SEBELUM akun Midtrans ada — dari dokumentasi resmi saja. Uji di
// sini adalah satu-satunya bukti sampai kunci sandbox tersedia, jadi yang dijaga adalah aturan yang
// MAHAL bila salah dan diam saat salah:
//
//   1. Tanda tangan notifikasi. Rumus SHA512(order_id + status_code + gross_amount + ServerKey) yang
//      salah urutan membuat SETIAP notifikasi asli ditolak (pembayaran tak pernah tercatat); yang
//      terlalu longgar membuat notifikasi palsu menandai pesanan Lunas.
//   2. Terjemahan status. `deny` yang dibaca sebagai "gagal" membatalkan pesanan pembeli yang masih
//      mencoba metode lain; `capture` ber-fraud `challenge` yang dibaca "lunas" mengirim barang untuk
//      transaksi yang mungkin ditolak.
//   3. Pemilihan gateway. Pesanan Xendit yang dibatalkan lewat Midtrans tak menutup apa pun.

import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  expectedSignature,
  midtransTimeToIso,
  parseTransaction,
  paymentMethodOf,
  resolveMidtransOutcome,
  verifySignature,
  type MidtransTransaction,
} from '@/lib/midtrans/notification'
import {
  buildItemDetails,
  buildSnapPayload,
  enabledPaymentsFromEnv,
  formatMidtransTime,
  previewNotificationUrl,
} from '@/lib/midtrans/snap'
import { midtransCredentials, parseIsProduction } from '@/lib/midtrans/config'
import { parsePaymentProvider, providerOfOrder } from '@/lib/payment-provider'
import { paymentMethodInfo } from '@/lib/payment-method'
import { PAYMENT_DURATION_SECONDS } from '@/lib/payment-window'
import { SESSION_DURATION_SECONDS } from '@/lib/xendit/session'
import type { Order } from '@/types/order'

const KEY = 'SB-Mid-server-UJICOBA123'

function signed(fields: Record<string, string>) {
  const sig = createHash('sha512')
    .update(`${fields.order_id}${fields.status_code}${fields.gross_amount}${KEY}`)
    .digest('hex')
  return { ...fields, signature_key: sig }
}

const notif = signed({
  order_id: 'INV-20261021-ABCD1234',
  status_code: '200',
  gross_amount: '75120.00',
  transaction_status: 'settlement',
})

describe('tanda tangan notifikasi', () => {
  it('urutan order_id + status_code + gross_amount + server key, SHA-512 hex', () => {
    expect(expectedSignature('A', '200', '10.00', 'K')).toBe(createHash('sha512').update('A20010.00K').digest('hex'))
  })

  it('notifikasi bertanda tangan benar diterima', () => {
    expect(verifySignature(notif, KEY)).toEqual({ ok: true })
  })

  it('gross_amount diubah (mis. 75120.00 → 1.00) → ditolak', () => {
    expect(verifySignature({ ...notif, gross_amount: '1.00' }, KEY)).toEqual({ ok: false, reason: 'mismatch' })
  })

  it('server key lain → ditolak', () => {
    expect(verifySignature(notif, 'SB-Mid-server-LAIN')).toEqual({ ok: false, reason: 'mismatch' })
  })

  it('gross_amount dipakai PERSIS sebagai string — "75120" tanpa desimal bukan tanda tangan yang sama', () => {
    // Midtrans menandatangani bentuk "75120.00". Menormalkan angkanya sebelum di-hash akan menolak
    // notifikasi asli.
    expect(verifySignature({ ...notif, gross_amount: '75120' }, KEY).ok).toBe(false)
  })

  it('field hilang / bukan objek → ditolak tanpa melempar', () => {
    expect(verifySignature({ order_id: 'X' }, KEY)).toEqual({ ok: false, reason: 'missing-fields' })
    expect(verifySignature(null, KEY)).toEqual({ ok: false, reason: 'missing-fields' })
  })
})

const tx = (over: Partial<MidtransTransaction> = {}): MidtransTransaction => ({
  orderId: 'INV-1',
  transactionStatus: 'settlement',
  grossAmount: 75120,
  ...over,
})

describe('resolveMidtransOutcome', () => {
  it('settlement dengan nominal cukup → paid', () => {
    expect(resolveMidtransOutcome(tx(), 75120)).toEqual({ kind: 'paid' })
  })

  it('settlement KURANG dari tagihan DB → underpaid, tidak pernah paid', () => {
    expect(resolveMidtransOutcome(tx({ grossAmount: 75000 }), 75120)).toEqual({
      kind: 'underpaid',
      paidAmount: 75000,
      expectedAmount: 75120,
    })
  })

  it('capture: accept / tanpa fraud_status → paid; challenge → pending; deny → percobaan gagal', () => {
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'capture', fraudStatus: 'accept' }), 75120).kind).toBe('paid')
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'capture' }), 75120).kind).toBe('paid')
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'capture', fraudStatus: 'challenge' }), 75120).kind).toBe('pending')
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'capture', fraudStatus: 'deny' }), 75120).kind).toBe('attempt-failed')
  })

  it('deny / failure → percobaan gagal (pesanan DIBIARKAN), bukan dibatalkan', () => {
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'deny' }), 75120).kind).toBe('attempt-failed')
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'failure' }), 75120).kind).toBe('attempt-failed')
  })

  it('expire / cancel → failed (pesanan ditutup, stok dilepas)', () => {
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'expire' }), 75120).kind).toBe('failed')
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'cancel' }), 75120).kind).toBe('failed')
  })

  it('pending / authorize → pending; refund → refund; tak dikenal → ignored', () => {
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'pending' }), 75120).kind).toBe('pending')
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'authorize' }), 75120).kind).toBe('pending')
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'partial_refund' }), 75120).kind).toBe('refund')
    expect(resolveMidtransOutcome(tx({ transactionStatus: 'aneh' }), 75120)).toEqual({ kind: 'ignored', rawStatus: 'aneh' })
  })
})

describe('parseTransaction', () => {
  it('membaca gross_amount string ber-desimal, va_numbers, dan refund_key terakhir', () => {
    const t = parseTransaction({
      order_id: 'INV-1',
      transaction_status: 'Settlement',
      gross_amount: '75120.00',
      payment_type: 'bank_transfer',
      va_numbers: [{ bank: 'bca', va_number: '123' }],
      refunds: [{ refund_key: 'a' }, { refund_key: 'b' }],
    })!
    expect(t.transactionStatus).toBe('settlement')
    expect(t.grossAmount).toBe(75120)
    expect(t.vaBank).toBe('bca')
    expect(t.refundKey).toBe('b')
  })

  it('tanpa order_id atau transaction_status → null', () => {
    expect(parseTransaction({ transaction_status: 'settlement' })).toBeNull()
    expect(parseTransaction({ order_id: 'X' })).toBeNull()
  })

  it('gross_amount tak terbaca → 0 (tertangkap sebagai kurang bayar)', () => {
    expect(parseTransaction({ order_id: 'X', transaction_status: 'settlement', gross_amount: 'abc' })!.grossAmount).toBe(0)
  })

  it('settlement_time dibaca sebagai WIB (+07:00), bukan UTC → orders.paid_at', () => {
    const t = parseTransaction({
      order_id: 'INV-1',
      transaction_status: 'settlement',
      gross_amount: '1000.00',
      settlement_time: '2026-11-01 00:10:00',
    })!
    expect(t.settlementTime).toBe('2026-11-01T00:10:00+07:00')
    // Dibayar 00.10 WIB 1 Nov = 17.10 UTC 31 Okt. Tanpa +07:00 pembayaran ini pindah bulan.
    expect(new Date(t.settlementTime!).toISOString()).toBe('2026-10-31T17:10:00.000Z')
  })

  it('tanpa settlement_time (mis. pending) atau bentuk asing → tak ada settlementTime', () => {
    expect(parseTransaction({ order_id: 'X', transaction_status: 'pending' })!.settlementTime).toBeUndefined()
    expect(midtransTimeToIso('2026-11-01T00:10:00Z')).toBeUndefined()
    expect(midtransTimeToIso('2026-13-45 99:99:99')).toBeUndefined()
    expect(midtransTimeToIso(12345)).toBeUndefined()
  })
})

describe('metode bayar → label OMS', () => {
  const family = (t: Partial<MidtransTransaction>) => paymentMethodInfo(paymentMethodOf(tx(t)))?.family

  it('e-wallet, QRIS, kartu terbaca sebagai keluarga yang bisa di-refund otomatis', () => {
    expect(family({ paymentType: 'gopay' })).toBe('e-wallet')
    expect(family({ paymentType: 'shopeepay' })).toBe('e-wallet')
    expect(family({ paymentType: 'dana' })).toBe('e-wallet')
    expect(family({ paymentType: 'ovo' })).toBe('e-wallet')
    expect(family({ paymentType: 'qris' })).toBe('qris')
    expect(family({ paymentType: 'other_qris' })).toBe('qris')
    expect(family({ paymentType: 'credit_card' })).toBe('kartu')
  })

  it('VA tetap terbaca transfer bank — tombol refund otomatis OMS menolaknya', () => {
    expect(family({ paymentType: 'bank_transfer', vaBank: 'bni' })).toBe('transfer-bank')
    expect(paymentMethodInfo(paymentMethodOf(tx({ paymentType: 'bank_transfer', vaBank: 'bni' })))?.channel).toBe('BNI')
    expect(family({ paymentType: 'echannel' })).toBe('transfer-bank')
  })

  it('tanpa payment_type → undefined (tidak ditebak)', () => {
    expect(paymentMethodOf(tx())).toBeUndefined()
  })
})

const order = {
  orderId: 'INV-20261021-ABCD1234',
  customerName: 'Pembeli Uji',
  customerEmail: 'uji@example.com',
  customerPhone: '081234567890',
  totalAmount: 75120,
  items: [{ productId: 'p1', name: 'X', quantity: 1, price: 1 }],
} as unknown as Order

describe('buildItemDetails', () => {
  const base = { orderId: 'INV-1', customerName: 'A', items: [] } as unknown as Order
  const mk = (o: Partial<Order>) => ({ ...base, ...o }) as Order

  it('barang + ongkir = total → baris item lengkap', () => {
    const o = mk({
      totalAmount: 63880,
      shippingCost: 13880,
      items: [{ productId: 'p1', name: 'Nutrisi AB Mix', quantity: 2, price: 25000 }] as Order['items'],
    })
    expect(buildItemDetails(o)).toEqual([
      { id: 'p1', name: 'Nutrisi AB Mix', price: 25000, quantity: 2 },
      { id: 'ONGKIR', name: 'Ongkos kirim', price: 13880, quantity: 1 },
    ])
  })

  it('diskon & gratis ongkir jadi baris minus; produk hadiah Rp0 dilewati; varian ikut di nama', () => {
    const o = mk({
      totalAmount: 90000,
      shippingCost: 15000,
      shippingSubsidy: 15000,
      discount: 10000,
      items: [
        { productId: 'p1', variantId: 'v9', variantName: '50 Biji', name: 'Benih Bayam', quantity: 1, price: 100000 },
        { productId: 'p2', name: 'Hadiah', quantity: 1, price: 0, isPromoItem: true },
      ] as Order['items'],
    })
    const lines = buildItemDetails(o)!
    expect(lines.map((l) => l.id)).toEqual(['v9', 'ONGKIR', 'GRATIS-ONGKIR', 'DISKON'])
    expect(lines[0].name).toBe('Benih Bayam (50 Biji)')
    expect(lines.reduce((a, l) => a + l.price * l.quantity, 0)).toBe(90000)
  })

  it('id item = SKU bila ada (SKU varian/produk), selain itu id produk', () => {
    const o = mk({
      totalAmount: 30000,
      items: [
        { productId: 'p1', sku: 'INF-NUT-ABMIX', name: 'Nutrisi', quantity: 1, price: 10000 },
        { productId: 'p2', name: 'Tanpa SKU', quantity: 1, price: 20000 },
      ] as Order['items'],
    })
    expect(buildItemDetails(o)!.map((l) => l.id)).toEqual(['INF-NUT-ABMIX', 'p2'])
  })

  it('jumlah selisih Rp1 dari total → undefined (tidak dikirim sama sekali)', () => {
    const o = mk({ totalAmount: 50001, shippingCost: 0, items: [{ productId: 'p1', name: 'X', quantity: 1, price: 50000 }] as Order['items'] })
    expect(buildItemDetails(o)).toBeUndefined()
  })

  it('produk sama di dua baris → id dibuat unik; nama dipotong 50 karakter', () => {
    const panjang = 'N'.repeat(80)
    const o = mk({
      totalAmount: 30000,
      items: [
        { productId: 'p1', name: panjang, quantity: 1, price: 10000 },
        { productId: 'p1', name: 'Sama', quantity: 1, price: 20000 },
      ] as Order['items'],
    })
    const lines = buildItemDetails(o)!
    expect(lines.map((l) => l.id)).toEqual(['p1', 'p1-2'])
    expect(lines[0].name).toHaveLength(50)
  })
})

describe('buildSnapPayload', () => {
  const now = new Date('2026-10-21T03:04:05Z') // 10:04:05 WIB

  it('order_id = nomor invoice, gross_amount = total DB; item_details tak dikirim bila jumlahnya tak pas', () => {
    const p = buildSnapPayload(order, 'https://shop.infarm.co.id', { now })
    expect(p.transaction_details).toEqual({ order_id: 'INV-20261021-ABCD1234', gross_amount: 75120 })
    expect(p).not.toHaveProperty('item_details')
  })

  it('finish URL ke halaman sukses toko; expiry & page_expiry = jendela bayar bersama (24 jam)', () => {
    const p = buildSnapPayload(order, 'https://shop.infarm.co.id/', { now })
    expect(p.callbacks).toEqual({ finish: 'https://shop.infarm.co.id/checkout/success?invoice=INV-20261021-ABCD1234' })
    expect(p.expiry).toEqual({ start_time: '2026-10-21 10:04:05 +0700', unit: 'minute', duration: 1440 })
    expect(p.page_expiry).toEqual({ duration: 1440, unit: 'minutes' })
  })

  it('pembeli GoPay/ShopeePay dari HP dipulangkan aplikasi dompet ke halaman sukses yang sama', () => {
    const p = buildSnapPayload(order, 'https://shop.infarm.co.id', { now })
    const sukses = 'https://shop.infarm.co.id/checkout/success?invoice=INV-20261021-ABCD1234'
    expect(p.gopay).toEqual({ enable_callback: true, callback_url: sukses })
    expect(p.shopeepay).toEqual({ callback_url: sukses })
  })

  // Regresi uji beli asli production 1 Des 2026: Midtrans menolak seluruh tagihan bila callback
  // ShopeePay dikirim sementara shopeepay tak ada di enabled_payments.
  it('callback dompet hanya dikirim untuk metode yang ada di enabled_payments', () => {
    const p = buildSnapPayload(order, 'https://x.id', { now, enabledPayments: ['other_qris', 'gopay', 'bni_va'] })
    expect(p).toHaveProperty('gopay')
    expect(p).not.toHaveProperty('shopeepay')
    const q = buildSnapPayload(order, 'https://x.id', { now, enabledPayments: ['other_qris', 'bca_va'] })
    expect(q).not.toHaveProperty('gopay')
    expect(q).not.toHaveProperty('shopeepay')
    const r = buildSnapPayload(order, 'https://x.id', { now, enabledPayments: ['shopeepay', 'gopay'] })
    expect(r).toHaveProperty('gopay')
    expect(r).toHaveProperty('shopeepay')
  })

  it('enabled_payments hanya dikirim bila env terisi', () => {
    expect(buildSnapPayload(order, 'https://x.id', { now })).not.toHaveProperty('enabled_payments')
    expect(buildSnapPayload(order, 'https://x.id', { now, enabledPayments: ['gopay', 'other_qris'] }).enabled_payments).toEqual([
      'gopay',
      'other_qris',
    ])
  })

  it('kontak pembeli ikut; yang kosong tidak dikirim', () => {
    expect(buildSnapPayload(order, 'https://x.id', { now }).customer_details).toEqual({
      first_name: 'Pembeli Uji',
      email: 'uji@example.com',
      phone: '081234567890',
    })
    const tanpa = { ...order, customerEmail: undefined, customerPhone: undefined } as unknown as Order
    expect(buildSnapPayload(tanpa, 'https://x.id', { now }).customer_details).toEqual({ first_name: 'Pembeli Uji' })
  })
})

describe('notifikasi per transaksi untuk preview (X-Override-Notification)', () => {
  const PREVIEW = 'https://infarm-web-git-fitur-x-infarm.vercel.app'

  it('preview + kunci sandbox → webhook preview itu sendiri, membawa bypass proteksi', () => {
    const url = previewNotificationUrl(PREVIEW, { VERCEL_ENV: 'preview', VERCEL_AUTOMATION_BYPASS_SECRET: 'rahasia123' })
    expect(url).toBe(`${PREVIEW}/api/webhooks/midtrans?x-vercel-protection-bypass=rahasia123`)
  })

  it('preview tanpa secret bypass → URL tanpa parameter', () => {
    expect(previewNotificationUrl(`${PREVIEW}/`, { VERCEL_ENV: 'preview' })).toBe(`${PREVIEW}/api/webhooks/midtrans`)
  })

  it('production & lokal TIDAK pernah memakai override (tetap URL dashboard Midtrans)', () => {
    expect(previewNotificationUrl('https://shop.infarm.co.id', { VERCEL_ENV: 'production' })).toBeUndefined()
    expect(previewNotificationUrl('http://localhost:3000', {})).toBeUndefined()
    expect(previewNotificationUrl(PREVIEW, { VERCEL_ENV: 'development' })).toBeUndefined()
  })

  it('kunci production di preview → tidak di-override', () => {
    expect(previewNotificationUrl(PREVIEW, { VERCEL_ENV: 'preview' }, true)).toBeUndefined()
  })

  it('host selain *.vercel.app atau bukan https → ditolak (notifikasi tak bisa dibelokkan)', () => {
    expect(previewNotificationUrl('https://penipu.example.com', { VERCEL_ENV: 'preview' })).toBeUndefined()
    expect(previewNotificationUrl('https://vercel.app.penipu.com', { VERCEL_ENV: 'preview' })).toBeUndefined()
    expect(previewNotificationUrl('http://infarm-web.vercel.app', { VERCEL_ENV: 'preview' })).toBeUndefined()
    expect(previewNotificationUrl('bukan url', { VERCEL_ENV: 'preview' })).toBeUndefined()
  })
})

describe('pembantu', () => {
  it('formatMidtransTime menulis WIB dengan zona +0700', () => {
    expect(formatMidtransTime(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01-01 03:00:00 +0700')
  })

  it('enabledPaymentsFromEnv: kosong → undefined; dirapikan, huruf kecil, tanpa duplikat', () => {
    expect(enabledPaymentsFromEnv(undefined)).toBeUndefined()
    expect(enabledPaymentsFromEnv(' ')).toBeUndefined()
    expect(enabledPaymentsFromEnv('GoPay, other_qris,gopay')).toEqual(['gopay', 'other_qris'])
  })

  it('MIDTRANS_IS_PRODUCTION: hanya "true" yang memilih production; kosong/salah ketik → sandbox', () => {
    expect(parseIsProduction('true')).toBe(true)
    expect(parseIsProduction(' TRUE ')).toBe(true)
    expect(parseIsProduction(undefined)).toBe(false)
    expect(parseIsProduction('1')).toBe(false)
    expect(parseIsProduction('ya')).toBe(false)
  })

  it('jendela bayar Xendit & Midtrans satu angka (cron tak tahu gateway penerbit)', () => {
    expect(SESSION_DURATION_SECONDS).toBe(PAYMENT_DURATION_SECONDS)
  })
})

describe('host Midtrans (regresi 401 production 2026-10-21)', () => {
  const saved = { key: process.env.MIDTRANS_SERVER_KEY, prod: process.env.MIDTRANS_IS_PRODUCTION }
  const restore = () => {
    if (saved.key === undefined) delete process.env.MIDTRANS_SERVER_KEY
    else process.env.MIDTRANS_SERVER_KEY = saved.key
    if (saved.prod === undefined) delete process.env.MIDTRANS_IS_PRODUCTION
    else process.env.MIDTRANS_IS_PRODUCTION = saved.prod
  }

  it('kunci sandbox format baru TANPA "SB-" (Mid-server-…) tanpa flag → host SANDBOX, bukan production', () => {
    // Inilah yang terjadi di production: kunci sandbox akun baru dikirim ke app.midtrans.com → 401.
    process.env.MIDTRANS_SERVER_KEY = 'Mid-server-kunciSandboxAkunBaru'
    delete process.env.MIDTRANS_IS_PRODUCTION
    const c = midtransCredentials()
    restore()
    expect(c.ok).toBe(true)
    if (c.ok) {
      expect(c.production).toBe(false)
      expect(c.snapBase).toBe('https://app.sandbox.midtrans.com')
      expect(c.apiBase).toBe('https://api.sandbox.midtrans.com')
    }
  })

  it('flag production + kunci SB- → ditolak dengan pesan jelas, bukan 401 dari Midtrans', () => {
    process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-abc'
    process.env.MIDTRANS_IS_PRODUCTION = 'true'
    const c = midtransCredentials()
    restore()
    expect(c.ok).toBe(false)
    if (!c.ok) expect(c.detail).toContain('kunci sandbox')
  })

  it('flag production di luar deployment produksi (lokal/uji) → diblokir', () => {
    process.env.MIDTRANS_SERVER_KEY = 'Mid-server-abc'
    process.env.MIDTRANS_IS_PRODUCTION = 'true'
    const c = midtransCredentials()
    restore()
    expect(c).toMatchObject({ ok: false, reason: 'blocked-environment' })
  })
})

describe('pemilihan gateway', () => {
  it('PAYMENT_PROVIDER: hanya "midtrans" yang memilih Midtrans; kosong/salah ketik → xendit', () => {
    expect(parsePaymentProvider('midtrans')).toBe('midtrans')
    expect(parsePaymentProvider(' MidTrans ')).toBe('midtrans')
    expect(parsePaymentProvider(undefined)).toBe('xendit')
    expect(parsePaymentProvider('midtran')).toBe('xendit')
  })

  it('pesanan ditutup/di-refund lewat gateway PENERBIT tagihannya, apa pun env-nya', () => {
    expect(providerOfOrder({ invoiceUrl: 'https://app.sandbox.midtrans.com/snap/v4/redirection/abc' }, 'xendit')).toBe('midtrans')
    expect(providerOfOrder({ invoiceUrl: 'https://checkout-staging.xendit.co/web/ps-1' }, 'midtrans')).toBe('xendit')
    expect(providerOfOrder({ transactionId: 'ps-123' }, 'midtrans')).toBe('xendit')
    // Belum pernah ditagih → gateway yang aktif
    expect(providerOfOrder({}, 'midtrans')).toBe('midtrans')
  })
})
