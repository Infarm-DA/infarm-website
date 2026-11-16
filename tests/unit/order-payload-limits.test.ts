// tests/unit/order-payload-limits.test.ts
// Audit U8: jumlah barang pecahan/raksasa dan teks raksasa ditolak dengan pesan jelas, bukan 500.

import { describe, expect, it } from 'vitest'
import { ORDER_LIMITS, orderPayloadLimitError } from '@/lib/order-payload-limits'

const sah = {
  customerName: 'Budi Santoso',
  items: [{ quantity: 2 }, { quantity: 100 }],
  address: {
    shippingAddress: 'Jl. Merdeka No. 1',
    provinsi: 'Jawa Timur',
    kota: 'Surabaya',
    kecamatan: 'Sukolilo',
    kelurahan: 'Keputih',
    kodepos: '60111',
  },
}

describe('orderPayloadLimitError', () => {
  it('pesanan wajar → lolos', () => {
    expect(orderPayloadLimitError(sah)).toBeNull()
  })

  it('jumlah pecahan atau 0 → ditolak', () => {
    expect(orderPayloadLimitError({ ...sah, items: [{ quantity: 1.5 }] })).toMatch(/bilangan bulat/)
    expect(orderPayloadLimitError({ ...sah, items: [{ quantity: 0 }] })).toMatch(/bilangan bulat/)
  })

  it('jumlah melebihi batas per barang → ditolak; tepat di batas → lolos', () => {
    const max = ORDER_LIMITS.maxQuantityPerLine
    expect(orderPayloadLimitError({ ...sah, items: [{ quantity: max }] })).toBeNull()
    expect(orderPayloadLimitError({ ...sah, items: [{ quantity: max + 1 }] })).toMatch(/maksimal/)
  })

  it('terlalu banyak jenis barang → ditolak', () => {
    const items = Array.from({ length: ORDER_LIMITS.maxItemLines + 1 }, () => ({ quantity: 1 }))
    expect(orderPayloadLimitError({ ...sah, items })).toMatch(/jenis barang/)
  })

  it('nama, alamat, wilayah, kode pos terlalu panjang → ditolak', () => {
    expect(orderPayloadLimitError({ ...sah, customerName: 'a'.repeat(101) })).toMatch(/Nama/)
    expect(
      orderPayloadLimitError({ ...sah, address: { ...sah.address, shippingAddress: 'x'.repeat(501) } }),
    ).toMatch(/Alamat/)
    expect(orderPayloadLimitError({ ...sah, address: { ...sah.address, kota: 'k'.repeat(101) } })).toMatch(
      /wilayah/,
    )
    expect(orderPayloadLimitError({ ...sah, address: { ...sah.address, kodepos: '1'.repeat(11) } })).toMatch(
      /Kode pos/,
    )
  })
})
