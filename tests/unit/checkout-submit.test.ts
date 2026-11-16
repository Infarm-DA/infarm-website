// tests/unit/checkout-submit.test.ts
// Aturan murni tombol "Bayar" di checkout: isi permintaan pesanan, tafsir jawaban server, dan
// pembaruan harga setelah 409 PRICE_CHANGED. Dulu tertanam di app/checkout/page.tsx.

import { describe, expect, it } from 'vitest'
import {
  applyChangedPrices,
  buildOrderPayload,
  interpretOrderCreateResponse,
  type OrderPayloadInput,
} from '@/lib/checkout-submit'

const input: OrderPayloadInput = {
  address: {
    recipientName: '  Budi  ',
    phone: '081234567890',
    email: 'budi@contoh.id',
    destination_id: 'd'.repeat(24),
    provinceName: 'Jawa Timur',
    cityName: 'Gresik',
    districtName: 'Driyorejo',
    subdistrictName: 'Driyorejo',
    postalCode: '61177',
    street: 'Jl. Mawar 1',
  },
  orderItems: [
    { id: 'a', name: 'A', quantity: 2, price: 10_000, imageUrl: '/a.png' },
    { id: 'b', name: 'B', quantity: 1, price: 8_000, imageUrl: '/b.png', comboId: 'c1' },
  ],
  expectedPromoIds: ['p1'],
  total: 43_000,
  acceptedTotal: null,
  courier: { id: 'JT', name: 'J&T', price: 15_000, warehouseId: 'w1' },
  shippingWeight: 1,
  analytics: { gaClientId: '1.2', gaSessionId: undefined, metaFbp: undefined, metaFbc: undefined },
}

describe('buildOrderPayload', () => {
  it('urutan field tetap — kunci idempotensi diturunkan dari JSON isi ini', () => {
    expect(Object.keys(buildOrderPayload(input))).toEqual([
      'customerName',
      'customerPhone',
      'customerEmail',
      'items',
      'expectedPromoIds',
      'totalAmount',
      'shippingCost',
      'logistics',
      'warehouseId',
      'courierId',
      'weight',
      'gaClientId',
      'gaSessionId',
      'metaFbp',
      'metaFbc',
      'address',
    ])
  })

  it('memetakan form & kurir ke bentuk yang dibaca server', () => {
    const p = buildOrderPayload(input)
    expect(p.customerName).toBe('Budi')
    expect(p.items[1]).toEqual({ productId: 'b', name: 'B', quantity: 1, price: 8_000, variantId: undefined, comboId: 'c1' })
    expect(p.logistics).toEqual({ courier: 'J&T', service: 'Reguler' })
    expect(p.address).toEqual({
      shippingAddress: 'Jl. Mawar 1',
      provinsi: 'Jawa Timur',
      kota: 'Gresik',
      kecamatan: 'Driyorejo',
      kelurahan: 'Driyorejo',
      kodepos: '61177',
      destinationId: 'd'.repeat(24),
    })
    // Penanda analitik yang kosong hilang dari JSON
    expect(JSON.parse(JSON.stringify(p))).not.toHaveProperty('gaSessionId')
  })

  it('acceptedTotal hanya ikut bila pembeli sudah melihat total baru, tepat setelah totalAmount', () => {
    const keys = Object.keys(buildOrderPayload({ ...input, acceptedTotal: 44_000 }))
    expect(keys.slice(5, 7)).toEqual(['totalAmount', 'acceptedTotal'])
  })
})

describe('interpretOrderCreateResponse', () => {
  it('memetakan tiap kode penolakan ke tindakan halaman', () => {
    expect(interpretOrderCreateResponse(409, false, { code: 'ORDER_IN_PROGRESS' }).kind).toBe('in-progress')
    expect(interpretOrderCreateResponse(409, false, { code: 'SHIPPING_MISMATCH' })).toEqual({
      kind: 'shipping-changed',
      reason: 'SHIPPING_MISMATCH',
    })
    expect(interpretOrderCreateResponse(409, false, { code: 'PROMO_QUOTA_EXHAUSTED' }).kind).toBe('promo-quota')
    expect(interpretOrderCreateResponse(422, false, { code: 'EMAIL_DOMAIN_NOT_FOUND' }).kind).toBe('email-domain')
    expect(interpretOrderCreateResponse(409, false, { error: 'Stok habis' })).toEqual({
      kind: 'failed',
      message: 'Stok habis',
    })
  })

  it('PRICE_CHANGED membawa item & total baru; pesan bawaan bergantung ada tidaknya item', () => {
    const items = [{ productId: 'a', name: 'A', oldPrice: 10_000, newPrice: 11_000 }]
    const r = interpretOrderCreateResponse(409, false, { code: 'PRICE_CHANGED', items, newTotal: 45_000 })
    expect(r).toMatchObject({ kind: 'price-changed', items, newTotal: 45_000 })
    expect(interpretOrderCreateResponse(409, false, { code: 'PRICE_CHANGED' })).toMatchObject({
      items: [],
      newTotal: null,
      message: expect.stringContaining('Total pembayaran berubah'),
    })
  })

  it('kode yang sama dengan status lain tidak ditafsirkan sebagai kode itu', () => {
    expect(interpretOrderCreateResponse(422, false, { code: 'PRICE_CHANGED' }).kind).toBe('failed')
  })

  it('berhasil hanya bila status ok DAN invoice ada', () => {
    expect(interpretOrderCreateResponse(200, true, { invoice: 'INV-1', replayed: true })).toEqual({
      kind: 'created',
      invoice: 'INV-1',
      replayed: true,
    })
    expect(interpretOrderCreateResponse(200, true, {}).kind).toBe('failed')
  })
})

describe('applyChangedPrices', () => {
  it('hanya baris yang cocok produk + varian + paket yang berganti harga', () => {
    const lines = [
      { productId: 'a', price: 10_000, quantity: 1 },
      { productId: 'a', comboId: 'c1', price: 8_000, quantity: 1 },
    ]
    const hasil = applyChangedPrices(lines, [{ productId: 'a', name: 'A', oldPrice: 10_000, newPrice: 12_000 }])
    expect(hasil.map((l) => l.price)).toEqual([12_000, 8_000])
    expect(hasil[1]).toBe(lines[1]) // baris yang tak berubah tetap objek yang sama
  })
})
