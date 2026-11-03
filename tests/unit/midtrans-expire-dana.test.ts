// tests/unit/midtrans-expire-dana.test.ts
// expireTransaction untuk DANA: Get Status & expire lewat order_id menjawab 404, jadi tagihan yang
// masih pending harus dicari DAN ditutup lewat transaction_id yang disimpan webhook. Tanpa ini,
// penyapu mengira pembeli "tak pernah memilih metode" dan tagihan DANA-nya tetap bisa dibayar.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const INVOICE = 'INV-20261103-DANAUJI1'
const TX = 'A120261103-dana-tx'

type Panggilan = { url: string; method: string }
let panggilan: Panggilan[] = []

function jawab(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  panggilan = []
  process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-UJICOBA123'
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      panggilan.push({ url, method })
      // order_id kita tak dikenal untuk DANA.
      if (url.includes(`/v2/${INVOICE}/`)) return jawab({ status_code: '404', status_message: 'not found' }, 404)
      if (url.endsWith(`/v2/${TX}/status`)) {
        return jawab({
          status_code: '201',
          transaction_status: 'pending',
          order_id: 'A1202611030237543eCI0ou25vID', // order_id internal DANA
          transaction_id: TX,
          gross_amount: '79080.00',
          payment_type: 'dana',
        })
      }
      if (url.endsWith(`/v2/${TX}/expire`)) return jawab({ status_code: '407', transaction_status: 'expire' })
      return jawab({ status_code: '500' }, 500)
    }),
  )
})

afterEach(() => vi.unstubAllGlobals())

describe('expireTransaction — DANA lewat transaction_id', () => {
  it('order_id 404, transaction_id pending → ditutup lewat transaction_id', async () => {
    const { expireTransaction } = await import('@/lib/midtrans/transaction')

    const hasil = await expireTransaction(INVOICE, TX)

    expect(hasil).toEqual({ ok: true, status: 'EXPIRED' })
    expect(panggilan.some((p) => p.method === 'POST' && p.url.endsWith(`/v2/${TX}/expire`))).toBe(true)
  })

  it('Get Status lewat transaction_id menjawab order_id = invoice, expire lewat invoice 404 → tetap ditutup lewat transaction_id', async () => {
    // Perilaku sandbox nyata (INV-20261103-PBT6RJ9T): jawaban Get Status DANA berisi nomor invoice kita.
    const fetchAsli = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith(`/v2/${TX}/status`)) {
          panggilan.push({ url, method: init?.method ?? 'GET' })
          return jawab({ status_code: '201', transaction_status: 'pending', order_id: INVOICE, transaction_id: TX, gross_amount: '133380.00', payment_type: 'dana' })
        }
        return fetchAsli(url, init)
      }),
    )
    const { expireTransaction } = await import('@/lib/midtrans/transaction')

    const hasil = await expireTransaction(INVOICE, TX)

    expect(hasil).toEqual({ ok: true, status: 'EXPIRED' })
    expect(panggilan.filter((p) => p.method === 'POST').map((p) => p.url.split('/v2/')[1])).toEqual([
      `${INVOICE}/expire`,
      `${TX}/expire`,
    ])
  })

  it('expire lewat transaction_id juga 404 (DANA tak mendukung expire) → ditutup lewat cancel', async () => {
    // Perilaku sandbox nyata (INV-20261103-ZT00D90H): expire lewat invoice maupun transaction_id 404.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET'
        panggilan.push({ url, method })
        if (url.endsWith(`/v2/${TX}/status`)) {
          return jawab({ status_code: '201', transaction_status: 'pending', order_id: INVOICE, transaction_id: TX, gross_amount: '133380.00', payment_type: 'dana' })
        }
        if (url.endsWith(`/v2/${TX}/cancel`)) return jawab({ status_code: '200', transaction_status: 'cancel' })
        return jawab({ status_code: '404', status_message: "Transaction doesn't exist." }, 404)
      }),
    )
    const { expireTransaction } = await import('@/lib/midtrans/transaction')

    const hasil = await expireTransaction(INVOICE, TX)

    expect(hasil).toEqual({ ok: true, status: 'CANCELLED' })
    expect(panggilan.filter((p) => p.method === 'POST').map((p) => p.url.split('/v2/')[1])).toEqual([
      `${INVOICE}/expire`,
      `${TX}/expire`,
      `${TX}/cancel`,
    ])
  })

  it('tanpa transaction_id tersimpan → tetap dianggap belum ada transaksi (perilaku lama)', async () => {
    const { expireTransaction } = await import('@/lib/midtrans/transaction')

    const hasil = await expireTransaction(INVOICE)

    expect(hasil).toEqual({ ok: true, status: 'NO_TRANSACTION' })
  })
})
