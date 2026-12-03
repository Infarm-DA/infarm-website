// tests/unit/order-idempotency.test.ts
// Kunci idempotensi pembuatan pesanan (audit U3): aturan murni, penjaga server dengan tabel tiruan
// dalam memori (primary key menolak klaim kedua seperti Postgres), dan aturan kunci di sisi klien.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ORDER_IDEMPOTENCY_STALE_MS,
  canonicalOrderRequest,
  decideExistingOrderKey,
  parseOrderIdempotencyKey,
} from '@/lib/order-idempotency'

const KUNCI = '3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b'

describe('parseOrderIdempotencyKey', () => {
  it('UUID diterima; tak dikirim → undefined; bentuk salah → null', () => {
    expect(parseOrderIdempotencyKey(KUNCI)).toBe(KUNCI)
    expect(parseOrderIdempotencyKey(undefined)).toBeUndefined()
    expect(parseOrderIdempotencyKey('')).toBeUndefined()
    expect(parseOrderIdempotencyKey('pendek')).toBeNull()
    expect(parseOrderIdempotencyKey('x'.repeat(65))).toBeNull()
    expect(parseOrderIdempotencyKey("abc'; drop table orders;--xxxx")).toBeNull()
    expect(parseOrderIdempotencyKey(12345678901234567)).toBeNull()
  })
})

describe('canonicalOrderRequest', () => {
  it('urutan field tak mengubah sidik; kuncinya sendiri tak ikut', () => {
    const a = canonicalOrderRequest({ items: [{ productId: 'P1', quantity: 1 }], totalAmount: 10, idempotencyKey: 'a' })
    const b = canonicalOrderRequest({ totalAmount: 10, idempotencyKey: 'b', items: [{ quantity: 1, productId: 'P1' }] })
    expect(a).toBe(b)
  })

  it('isi berbeda → sidik berbeda (termasuk urutan item)', () => {
    const satu = canonicalOrderRequest({ items: [{ productId: 'P1' }, { productId: 'P2' }] })
    const dua = canonicalOrderRequest({ items: [{ productId: 'P2' }, { productId: 'P1' }] })
    expect(satu).not.toBe(dua)
    expect(canonicalOrderRequest({ totalAmount: 10 })).not.toBe(canonicalOrderRequest({ totalAmount: 11 }))
  })
})

describe('decideExistingOrderKey', () => {
  const now = new Date('2026-11-11T05:00:00Z').getTime()
  const baru = new Date(now - 5_000).toISOString()
  const basi = new Date(now - ORDER_IDEMPOTENCY_STALE_MS - 1).toISOString()

  it('sudah berinvoice & isi sama → REPLAY', () => {
    expect(decideExistingOrderKey({ requestHash: 'h', invoice: 'INV-1', claimedAt: baru }, 'h', now)).toEqual({
      kind: 'REPLAY',
      invoice: 'INV-1',
    })
  })

  it('isi beda → MISMATCH, walau sudah berinvoice', () => {
    expect(decideExistingOrderKey({ requestHash: 'h', invoice: 'INV-1', claimedAt: baru }, 'lain', now).kind).toBe(
      'MISMATCH',
    )
  })

  it('belum berinvoice: baru → IN_PROGRESS, basi → TAKE_OVER', () => {
    expect(decideExistingOrderKey({ requestHash: 'h', invoice: null, claimedAt: baru }, 'h', now).kind).toBe(
      'IN_PROGRESS',
    )
    expect(decideExistingOrderKey({ requestHash: 'h', invoice: null, claimedAt: basi }, 'h', now).kind).toBe(
      'TAKE_OVER',
    )
  })
})

// === Penjaga server dengan tabel tiruan ===

type Baris = { request_hash: string; invoice: string | null; claimed_at: string }
const { tabel } = vi.hoisted(() => ({ tabel: new Map<string, Baris>() }))
const giliran = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

vi.mock('@/lib/mock-db/order-idempotency', () => ({
  hashOrderRequest: (s: string) => `hash:${s}`,
  readOrderIdempotencyKey: async (key: string) => {
    await giliran()
    const b = tabel.get(key)
    return b ? { requestHash: b.request_hash, invoice: b.invoice, claimedAt: b.claimed_at } : null
  },
  claimOrderIdempotencyKey: async (key: string, requestHash: string) => {
    await giliran()
    if (tabel.has(key)) return 'EXISTS'
    tabel.set(key, { request_hash: requestHash, invoice: null, claimed_at: new Date().toISOString() })
    return 'CLAIMED'
  },
  takeOverOrderIdempotencyKey: async (key: string, stale: string) => {
    await giliran()
    const b = tabel.get(key)
    if (!b || b.invoice || b.claimed_at !== stale) return false
    b.claimed_at = new Date().toISOString()
    return true
  },
}))

describe('penjaga server orders/create', () => {
  const body = { items: [{ productId: 'P1', quantity: 1 }], totalAmount: 10, idempotencyKey: KUNCI }

  beforeEach(() => tabel.clear())

  async function konteks(b: Record<string, unknown> = body) {
    const { orderKeyContext } = await import('@/lib/order-create-idempotency')
    const k = orderKeyContext(b)
    if ('response' in k) throw new Error('kunci ditolak')
    return k.context
  }

  it('kunci rusak → 422 IDEMPOTENCY_KEY_INVALID', async () => {
    const { orderKeyContext } = await import('@/lib/order-create-idempotency')
    const k = orderKeyContext({ ...body, idempotencyKey: 'rusak' })
    expect('response' in k && k.response.status).toBe(422)
  })

  it('klien lama tanpa kunci → tanpa perlindungan, tak menyentuh tabel', async () => {
    const { claimOrderKey } = await import('@/lib/order-create-idempotency')
    const ctx = await konteks({ items: [] })
    expect(ctx).toBeNull()
    expect(await claimOrderKey(ctx)).toEqual({ claimed: false })
    expect(tabel.size).toBe(0)
  })

  it('dua permintaan kembar serentak → hanya SATU yang boleh membuat pesanan', async () => {
    const { claimOrderKey } = await import('@/lib/order-create-idempotency')
    const ctx = await konteks()
    const [a, b] = await Promise.all([claimOrderKey(ctx), claimOrderKey(ctx)])
    const menang = [a, b].filter((r) => 'claimed' in r && r.claimed)
    const ditolak = [a, b].filter((r) => 'response' in r)
    expect(menang).toHaveLength(1)
    expect(ditolak).toHaveLength(1)
    const res = (ditolak[0] as { response: Response }).response
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'ORDER_IN_PROGRESS' })
  })

  it('respons hilang lalu ditekan lagi → invoice yang sama, bukan pesanan kedua', async () => {
    const { replayIfKnown } = await import('@/lib/order-create-idempotency')
    const ctx = await konteks()
    tabel.set(KUNCI, { request_hash: ctx!.requestHash, invoice: 'INV-20261111-ABCD1234', claimed_at: new Date().toISOString() })

    const res = await replayIfKnown(ctx)

    expect(res?.status).toBe(200)
    expect(await res!.json()).toEqual({ success: true, invoice: 'INV-20261111-ABCD1234', replayed: true })
  })

  it('kunci sama dengan isi berbeda → 422, tak menjawab invoice keranjang lain', async () => {
    const { replayIfKnown } = await import('@/lib/order-create-idempotency')
    tabel.set(KUNCI, { request_hash: 'isi-lain', invoice: 'INV-LAIN', claimed_at: new Date().toISOString() })

    const res = await replayIfKnown(await konteks())

    expect(res?.status).toBe(422)
    expect(await res!.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' })
  })

  it('klaim basi milik permintaan yang mati → diambil alih', async () => {
    const { claimOrderKey } = await import('@/lib/order-create-idempotency')
    const ctx = await konteks()
    const basi = new Date(Date.now() - ORDER_IDEMPOTENCY_STALE_MS - 1000).toISOString()
    tabel.set(KUNCI, { request_hash: ctx!.requestHash, invoice: null, claimed_at: basi })

    expect(await claimOrderKey(ctx)).toEqual({ claimed: true })
    expect(tabel.get(KUNCI)!.claimed_at).not.toBe(basi)
  })
})

// === Kunci di sisi klien ===

describe('checkout-attempt (klien)', () => {
  beforeEach(() => {
    const isi = new Map<string, string>()
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (k: string) => isi.get(k) ?? null,
        setItem: (k: string, v: string) => void isi.set(k, v),
        removeItem: (k: string) => void isi.delete(k),
      },
    })
  })

  it('isi sama → kunci sama (percobaan ulang setelah koneksi putus)', async () => {
    const { checkoutAttemptKeyFor } = await import('@/lib/checkout-attempt')
    const k1 = checkoutAttemptKeyFor('{"a":1}')
    expect(checkoutAttemptKeyFor('{"a":1}')).toBe(k1)
    expect(parseOrderIdempotencyKey(k1)).toBe(k1) // bentuknya lolos pemeriksaan server
  })

  it('isi berubah → kunci baru; jawaban pasti membuang kunci', async () => {
    const { checkoutAttemptKeyFor, clearCheckoutAttemptKey } = await import('@/lib/checkout-attempt')
    const k1 = checkoutAttemptKeyFor('{"a":1}')
    expect(checkoutAttemptKeyFor('{"a":2}')).not.toBe(k1)
    const k3 = checkoutAttemptKeyFor('{"a":2}')
    clearCheckoutAttemptKey()
    expect(checkoutAttemptKeyFor('{"a":2}')).not.toBe(k3)
  })

  it('jawaban pasti vs tak pasti', async () => {
    const { isDefinitiveOrderResponse } = await import('@/lib/checkout-attempt')
    expect(isDefinitiveOrderResponse(201)).toBe(true)
    expect(isDefinitiveOrderResponse(200)).toBe(true)
    expect(isDefinitiveOrderResponse(409, 'PRICE_CHANGED')).toBe(true)
    expect(isDefinitiveOrderResponse(422)).toBe(true)
    expect(isDefinitiveOrderResponse(409, 'ORDER_IN_PROGRESS')).toBe(false)
    expect(isDefinitiveOrderResponse(500)).toBe(false)
    expect(isDefinitiveOrderResponse(504)).toBe(false)
  })
})
