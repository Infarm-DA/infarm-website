// tests/unit/paket.test.ts
// Aturan murni produk paket (bundle) — src/lib/paket.ts. Angka-angka ini dipakai storefront, OMS,
// dan pemeriksaan stok checkout sekaligus; salah hitung = paket terjual melebihi stok isinya.

import { describe, expect, it } from 'vitest'
import {
  barisKemasPaket,
  bundleWeight,
  deriveBundleStock,
  deriveBundleStockPerWarehouse,
  expandPaketRequirements,
  hitungHematPaket,
  orderItemsToStockItems,
  paketItemKey,
  parseKomponenSnapshot,
  parsePaketItemsPayload,
  parsePaketSpec,
  susunIsiPaket,
  validatePaketComposition,
  type PaketComponentInfo,
  type PaketItem,
} from '@/lib/paket'

const A: PaketItem = { productId: 'A', quantity: 2 }
const B: PaketItem = { productId: 'B', quantity: 1 }
const BV: PaketItem = { productId: 'B', variantId: 'b50', quantity: 3 }

describe('deriveBundleStock', () => {
  it('min atas isi dari floor(stok / jumlah), beserta isi yang membatasi', () => {
    const stok: Record<string, number> = { 'A::': 9, 'B::': 7 }
    const hasil = deriveBundleStock([A, B], (i) => stok[paketItemKey(i)])
    // A: 9/2 = 4, B: 7/1 = 7 → 4, dibatasi A
    expect(hasil).toEqual({ stock: 4, limitingKey: 'A::' })
  })

  it('isi berstok 0 (mis. diarsipkan) membuat paket 0', () => {
    expect(deriveBundleStock([A, B], (i) => (i.productId === 'B' ? 0 : 100)).stock).toBe(0)
  })

  it('stok negatif/tak valid dianggap 0; paket kosong = 0 tanpa pembatas', () => {
    expect(deriveBundleStock([A], () => -5).stock).toBe(0)
    expect(deriveBundleStock([A], () => Number.NaN).stock).toBe(0)
    expect(deriveBundleStock([], () => 10)).toEqual({ stock: 0, limitingKey: null })
  })

  it('varian dibedakan dari produk induknya', () => {
    const stok: Record<string, number> = { 'B::b50': 10, 'B::': 1000 }
    expect(deriveBundleStock([BV], (i) => stok[paketItemKey(i)]).stock).toBe(3)
  })
})

describe('deriveBundleStockPerWarehouse', () => {
  it('dihitung terpisah per gudang', () => {
    const stok: Record<string, number> = { 'A@w1': 4, 'B@w1': 1, 'A@w2': 10, 'B@w2': 0 }
    const hasil = deriveBundleStockPerWarehouse([A, B], ['w1', 'w2', 'w3'], (i, w) => stok[`${i.productId}@${w}`] ?? 0)
    expect(hasil).toEqual({ w1: 1, w2: 0, w3: 0 })
  })
})

describe('bundleWeight', () => {
  it('Σ berat isi × jumlah', () => {
    expect(bundleWeight([A, B], (id) => ({ A: 250, B: 1000 })[id])).toBe(1500)
  })

  it('undefined bila ada isi tanpa berat, atau paket kosong', () => {
    expect(bundleWeight([A, B], (id) => (id === 'A' ? 250 : undefined))).toBeUndefined()
    expect(bundleWeight([], () => 100)).toBeUndefined()
  })
})

describe('expandPaketRequirements', () => {
  const komposisi = new Map([['P', [A, BV]]])

  it('baris paket diganti isinya dengan jumlah dikalikan; baris lain diteruskan', () => {
    const hasil = expandPaketRequirements(
      [
        { productId: 'P', quantity: 2 },
        { productId: 'X', quantity: 1 },
        { productId: 'Y', variantId: 'y1', quantity: 4 },
      ],
      komposisi,
    )
    expect(hasil).toEqual([
      { productId: 'A', quantity: 4 },
      { productId: 'B', variantId: 'b50', quantity: 6 },
      { productId: 'X', quantity: 1 },
      { productId: 'Y', variantId: 'y1', quantity: 4 },
    ])
  })

  it('baris bervarian tak pernah dianggap paket', () => {
    expect(expandPaketRequirements([{ productId: 'P', variantId: 'v', quantity: 1 }], komposisi)).toEqual([
      { productId: 'P', variantId: 'v', quantity: 1 },
    ])
  })
})

describe('orderItemsToStockItems', () => {
  it('memakai potret isi paket, dikalikan jumlah paket', () => {
    expect(
      orderItemsToStockItems([
        { productId: 'P', quantity: 3, komponenPaket: [A, BV] },
        { productId: 'X', quantity: 1, variantId: null },
      ]),
    ).toEqual([
      { productId: 'A', quantity: 6 },
      { productId: 'B', variantId: 'b50', quantity: 9 },
      { productId: 'X', quantity: 1 },
    ])
  })

  it('tanpa potret → baris diperlakukan produk biasa (tak menebak dari isi paket saat ini)', () => {
    expect(orderItemsToStockItems([{ productId: 'P', quantity: 2, komponenPaket: null }])).toEqual([
      { productId: 'P', quantity: 2 },
    ])
  })
})

describe('parseKomponenSnapshot', () => {
  it('membaca jsonb RPC', () => {
    expect(
      parseKomponenSnapshot([
        { product_id: 'A', variant_id: null, quantity: 2 },
        { product_id: 'B', variant_id: 'b50', quantity: 3 },
      ]),
    ).toEqual([A, BV])
  })

  it('null untuk kosong / rusak', () => {
    expect(parseKomponenSnapshot(null)).toBeNull()
    expect(parseKomponenSnapshot([])).toBeNull()
    expect(parseKomponenSnapshot([{ product_id: 'A', quantity: 0 }])).toBeNull()
    expect(parseKomponenSnapshot('x')).toBeNull()
  })
})

describe('parsePaketItemsPayload', () => {
  it('bentuk sah → daftar bersih', () => {
    expect(parsePaketItemsPayload([{ productId: ' A ', quantity: 2 }, { productId: 'B', variantId: 'b50', quantity: 3 }])).toEqual({
      items: [A, BV],
    })
  })

  it('bentuk rusak ditolak', () => {
    expect(parsePaketItemsPayload('x')).toHaveProperty('error')
    expect(parsePaketItemsPayload([{ quantity: 1 }])).toHaveProperty('error')
    expect(parsePaketItemsPayload([{ productId: 'A', quantity: '2' }])).toHaveProperty('error')
  })
})

describe('validatePaketComposition', () => {
  const katalog: Record<string, PaketComponentInfo> = {
    A: { isPaket: false, variantIds: [] },
    B: { isPaket: false, variantIds: ['b50', 'b100'] },
    P2: { isPaket: true, variantIds: [] },
  }
  const ctx = { paketId: 'P', productOf: (id: string) => katalog[id] }

  it('isi sah lolos', () => {
    expect(validatePaketComposition([A, BV], ctx)).toBeNull()
  })

  it('menolak isi kosong, jumlah tak bulat / < 1, dan isi ganda', () => {
    expect(validatePaketComposition([], ctx)).toMatch(/minimal 1/)
    expect(validatePaketComposition([{ productId: 'A', quantity: 0 }], ctx)).toMatch(/bilangan bulat/)
    expect(validatePaketComposition([{ productId: 'A', quantity: 1.5 }], ctx)).toMatch(/bilangan bulat/)
    expect(validatePaketComposition([A, { productId: 'A', quantity: 1 }], ctx)).toMatch(/dua kali/)
  })

  it('menolak paket berisi dirinya sendiri, paket bersarang, dan produk tak dikenal', () => {
    expect(validatePaketComposition([{ productId: 'P', quantity: 1 }], ctx)).toMatch(/dirinya sendiri/)
    expect(validatePaketComposition([{ productId: 'P2', quantity: 1 }], ctx)).toMatch(/paket lain/)
    expect(validatePaketComposition([{ productId: 'Z', quantity: 1 }], ctx)).toMatch(/tidak ditemukan/)
  })

  it('produk bervarian wajib menyebut variannya, dan variannya harus miliknya', () => {
    expect(validatePaketComposition([{ productId: 'B', quantity: 1 }], ctx)).toMatch(/pilih variannya/)
    expect(validatePaketComposition([{ productId: 'B', variantId: 'x', quantity: 1 }], ctx)).toMatch(/tidak cocok/)
    expect(validatePaketComposition([{ productId: 'A', variantId: 'b50', quantity: 1 }], ctx)).toMatch(/tidak cocok/)
  })

  it('varian berbeda dari produk yang sama boleh berdampingan', () => {
    expect(
      validatePaketComposition([BV, { productId: 'B', variantId: 'b100', quantity: 1 }], ctx),
    ).toBeNull()
  })
})

describe('parsePaketSpec', () => {
  it('"SKU*2 + SKU2" → jumlah default 1, spasi dirapikan, huruf besar', () => {
    expect(parsePaketSpec(' inf-a * 2  +  INF-B ')).toEqual({
      items: [
        { sku: 'INF-A', quantity: 2 },
        { sku: 'INF-B', quantity: 1 },
      ],
    })
  })

  it('"+" tanpa spasi tetap bagian SKU; koma & titik koma juga pemisah; SKU ganda dijumlahkan', () => {
    expect(parsePaketSpec('NPK+MG*3, INF-B; inf-b*2')).toEqual({
      items: [
        { sku: 'NPK+MG', quantity: 3 },
        { sku: 'INF-B', quantity: 3 },
      ],
    })
  })

  it('menolak spesifikasi kosong, jumlah 0, dan bagian yang tak terbaca', () => {
    expect(parsePaketSpec('  ')).toHaveProperty('error')
    expect(parsePaketSpec('INF-A*0')).toHaveProperty('error')
    expect(parsePaketSpec('INF A*2')).toHaveProperty('error')
  })
})

describe('susunIsiPaket', () => {
  const products: Record<string, { name: string; imageUrl: string; price: number; archived: boolean }> = {
    A: { name: 'Pupuk A', imageUrl: '/a.jpg', price: 10_000, archived: false },
    B: { name: 'Benih B', imageUrl: '/b.jpg', price: 5_000, archived: true },
  }
  const variants: Record<string, { name: string; price: number }> = { b50: { name: '50 Biji', price: 7_500 } }
  const susun = (items: PaketItem[]) =>
    susunIsiPaket(items, (id) => products[id], (id) => variants[id])

  it('produk biasa memakai harga jual produk, varian memakai harga varian', () => {
    const [a, bv] = susun([A, BV])
    expect(a).toMatchObject({ key: 'A::', name: 'Pupuk A', quantity: 2, unitPrice: 10_000, linkable: true })
    expect(a.variantName).toBeUndefined()
    expect(bv).toMatchObject({ key: 'B::b50', name: 'Benih B', variantName: '50 Biji', unitPrice: 7_500 })
  })

  it('produk isi diarsipkan → tetap tampil tapi tidak ditautkan', () => {
    expect(susun([B])[0]).toMatchObject({ name: 'Benih B', linkable: false, unitPrice: 5_000 })
  })

  it('produk/varian tak terbaca → nama cadangan, harga null, tanpa tautan', () => {
    expect(susun([{ productId: 'X', quantity: 1 }])[0]).toMatchObject({ name: 'Produk', unitPrice: null, linkable: false })
    expect(susun([{ productId: 'A', variantId: 'hilang', quantity: 1 }])[0].unitPrice).toBeNull()
  })
})

describe('hitungHematPaket', () => {
  it('menjumlahkan harga satuan × jumlah lalu membandingkan dengan harga paket', () => {
    expect(
      hitungHematPaket([{ unitPrice: 10_000, quantity: 2 }, { unitPrice: 7_500, quantity: 3 }], 35_000),
    ).toEqual({ totalSatuan: 42_500, hemat: 7_500 })
  })

  it('tak lebih murah (sama/lebih mahal) → null', () => {
    expect(hitungHematPaket([{ unitPrice: 10_000, quantity: 2 }], 20_000)).toBeNull()
    expect(hitungHematPaket([{ unitPrice: 10_000, quantity: 2 }], 25_000)).toBeNull()
  })

  it('isi kosong atau ada harga tak diketahui → null', () => {
    expect(hitungHematPaket([], 10_000)).toBeNull()
    expect(hitungHematPaket([{ unitPrice: 10_000, quantity: 2 }, { unitPrice: null, quantity: 1 }], 1)).toBeNull()
  })
})

describe('barisKemasPaket', () => {
  it('jumlah per paket dikalikan jumlah baris pesanan, label dari peta', () => {
    const lines = barisKemasPaket([A, BV], 3, {
      'A::': { name: 'Pupuk A', sku: 'INF-A' },
      'B::b50': { name: 'Benih B', variantName: '50 Biji', sku: 'INF-B-50' },
    })
    expect(lines).toEqual([
      { key: 'A::', name: 'Pupuk A', sku: 'INF-A', quantity: 6 },
      { key: 'B::b50', name: 'Benih B', variantName: '50 Biji', sku: 'INF-B-50', quantity: 9 },
    ])
  })

  it('tanpa label → "Produk" tanpa SKU, jumlah tetap benar', () => {
    expect(barisKemasPaket([B], 2)).toEqual([{ key: 'B::', name: 'Produk', quantity: 2 }])
  })
})
