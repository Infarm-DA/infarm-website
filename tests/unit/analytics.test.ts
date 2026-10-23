// tests/unit/analytics.test.ts
// Payload GA4 adalah KONTRAK dengan sistem di luar repo ini, dan kesalahannya tak pernah
// menampilkan galat: event tetap terkirim, laporan tetap terisi, angkanya saja yang salah diam-diam.
//
// Yang dijaga di sini terutama satu hal: `item_id` harus sama di SELURUH funnel. Kalau halaman
// detail produk mengirim SKU sementara checkout mengirim id produk, GA4 memperlakukan keduanya
// sebagai barang berbeda — funnel view_item → purchase terputus tepat di tengah, dan tak ada
// satu pun pesan galat yang muncul.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  trackAddShippingInfo,
  trackBeginCheckout,
  trackSearch,
  trackViewItem,
  type AnalyticsLineItem,
  type AnalyticsProduct,
} from '@/lib/analytics'

type GtagCall = { name: string; params: Record<string, unknown> }

// Vitest berjalan di environment 'node' → `window` tak ada sama sekali. Itu justru berguna:
// ketiadaannya menguji jalur no-op, dan kehadirannya dipalsukan hanya saat dibutuhkan.
function pasangGtag(): GtagCall[] {
  const calls: GtagCall[] = []
  ;(globalThis as { window?: unknown }).window = {
    gtag: (_command: 'event', name: string, params?: Record<string, unknown>) => {
      calls.push({ name, params: params ?? {} })
    },
  }
  return calls
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

const sprayer: AnalyticsProduct = {
  id: 'prod-1',
  sku: 'SPR-2L',
  name: 'Sprayer 2L',
  category: 'peralatan-berkebun',
  price: 46000,
}

const baris: AnalyticsLineItem[] = [{ ...sprayer, quantity: 2 }]

describe('tanpa gtag', () => {
  it('diam saja, tidak melempar', () => {
    // Terjadi setiap hari: halaman OMS tak memuat GA, dan dev lokal jalan tanpa NEXT_PUBLIC_GA_ID.
    // Event analytics tak boleh pernah menjatuhkan halaman yang sedang dipakai orang berbelanja.
    expect(() => trackBeginCheckout(92000, baris)).not.toThrow()
  })
})

describe('trackBeginCheckout', () => {
  it('mengirim currency, value, dan item dengan kuantitasnya', () => {
    const calls = pasangGtag()
    trackBeginCheckout(92000, baris)

    expect(calls).toHaveLength(1)
    expect(calls[0].name).toBe('begin_checkout')
    expect(calls[0].params).toMatchObject({ currency: 'IDR', value: 92000 })
    expect(calls[0].params.items).toEqual([
      {
        item_id: 'SPR-2L',
        item_name: 'Sprayer 2L',
        item_category: 'peralatan-berkebun',
        price: 46000,
        quantity: 2,
      },
    ])
  })

  it('value adalah subtotal yang dioper, bukan hasil hitung ulang dari item', () => {
    // Diskon & subsidi ongkir dihitung di halaman checkout, bukan di sini. Kalau helper ini
    // diam-diam menjumlah sendiri price × quantity, nilai begin_checkout akan mengabaikan promo
    // dan selalu lebih tinggi dari purchase — selisih yang terbaca seperti pembeli membatalkan
    // sebagian belanjaannya.
    const calls = pasangGtag()
    trackBeginCheckout(75000, baris) // 75.000, bukan 2 × 46.000
    expect(calls[0].params.value).toBe(75000)
  })
})

describe('trackAddShippingInfo', () => {
  it('membawa shipping_tier dan shipping_cost', () => {
    const calls = pasangGtag()
    trackAddShippingInfo(92000, 'J&T Reguler', 66720, baris)

    expect(calls[0].name).toBe('add_shipping_info')
    expect(calls[0].params).toMatchObject({
      currency: 'IDR',
      value: 92000,
      shipping_tier: 'J&T Reguler',
      shipping_cost: 66720,
    })
  })

  it('shipping_cost terpisah dari value — ongkir tidak ikut dijumlahkan ke nilai keranjang', () => {
    // Kalau ongkir ikut masuk `value`, membandingkan begin_checkout dengan add_shipping_info
    // menghasilkan kenaikan semu yang besarnya persis ongkir, dan pertanyaan "berapa banyak yang
    // mundur setelah melihat ongkir" jadi mustahil dijawab.
    const calls = pasangGtag()
    trackAddShippingInfo(92000, 'J&T Reguler', 66720, baris)
    expect(calls[0].params.value).toBe(92000)
  })
})

describe('penyebaran ke Meta Pixel', () => {
  it('satu panggilan helper → GA4 DAN Meta menerima event yang setara', () => {
    const calls = pasangGtag()
    const fbqCalls: unknown[][] = []
    ;(globalThis as { window?: { fbq?: unknown } }).window!.fbq = (...args: unknown[]) => fbqCalls.push(args)

    trackBeginCheckout(92000, baris)

    expect(calls[0].name).toBe('begin_checkout')
    expect(fbqCalls).toHaveLength(1)
    expect(fbqCalls[0][1]).toBe('InitiateCheckout')
    expect(fbqCalls[0][2]).toMatchObject({ content_ids: ['SPR-2L'], value: 92000 })
  })

  it('GA4 tetap terkirim walau fbq tidak ada (pemblokir iklan sering menahan Meta saja)', () => {
    const calls = pasangGtag()
    expect(() => trackViewItem(sprayer)).not.toThrow()
    expect(calls).toHaveLength(1)
  })

  it('Meta tetap terkirim walau gtag tidak ada', () => {
    const fbqCalls: unknown[][] = []
    ;(globalThis as { window?: unknown }).window = { fbq: (...args: unknown[]) => fbqCalls.push(args) }
    trackViewItem(sprayer)
    expect(fbqCalls).toHaveLength(1)
    expect(fbqCalls[0][1]).toBe('ViewContent')
  })
})

describe('trackSearch', () => {
  it('mengirim search_term, results_count, dan item hasilnya', () => {
    const calls = pasangGtag()
    trackSearch('bayam', [{ id: 'prod-1', name: 'Benih Bayam', category: 'benih-premium', price: 15000 }])

    expect(calls[0].name).toBe('search')
    expect(calls[0].params).toMatchObject({ search_term: 'bayam', results_count: 1 })
    expect(calls[0].params.items).toEqual([
      { item_id: 'prod-1', item_name: 'Benih Bayam', item_category: 'benih-premium', price: 15000, quantity: 1 },
    ])
  })

  it('tanpa hasil: results_count 0 dan items kosong — bukan dilewati', () => {
    // Pencarian tanpa hasil adalah data yang paling dicari dari event ini (produk yang diminta tapi
    // tak dijual). Kalau helper diam saat kosong, laporan itu tak pernah bisa dibuat.
    const calls = pasangGtag()
    trackSearch('durian', [])
    expect(calls).toHaveLength(1)
    expect(calls[0].params).toMatchObject({ search_term: 'durian', results_count: 0, items: [] })
  })
})

describe('event yang tiba SEBELUM skrip GA/Meta siap', () => {
  // Kasus production 19 Okt 2026: halaman produk mengirim view_item saat hidrasi, sedangkan GA &
  // Meta dimuat afterInteractive — sesudahnya. Event itu dulu dibuang, sehingga pengunjung yang
  // mendarat langsung di halaman produk (pengunjung dari iklan) tak pernah tercatat melihat produk.
  afterEach(() => {
    vi.useRealTimers()
  })

  it('ditunda lalu terkirim ke KEDUA tujuan begitu skripnya muncul', () => {
    vi.useFakeTimers()
    const w: { gtag?: unknown; fbq?: unknown } = {}
    ;(globalThis as { window?: unknown }).window = w

    trackViewItem(sprayer) // gtag & fbq belum ada

    const gaCalls: unknown[][] = []
    const fbqCalls: unknown[][] = []
    vi.advanceTimersByTime(600) // skrip selesai dimuat setelah hidrasi
    w.gtag = (...args: unknown[]) => gaCalls.push(args)
    w.fbq = (...args: unknown[]) => fbqCalls.push(args)
    vi.advanceTimersByTime(400)

    expect(gaCalls).toHaveLength(1)
    expect(gaCalls[0][1]).toBe('view_item')
    expect(fbqCalls).toHaveLength(1)
    expect(fbqCalls[0][1]).toBe('ViewContent')
  })

  it('tiap tujuan menunggu sendiri: Meta yang diblokir tak menahan GA4', () => {
    vi.useFakeTimers()
    const gaCalls: unknown[][] = []
    ;(globalThis as { window?: unknown }).window = { gtag: (...args: unknown[]) => gaCalls.push(args) }

    trackViewItem(sprayer)
    expect(gaCalls).toHaveLength(1) // langsung, tanpa menunggu fbq
  })

  it('skrip yang tak pernah datang (OMS, pemblokir): berhenti mencoba, tidak mengirim, tidak melempar', () => {
    vi.useFakeTimers()
    const w: { gtag?: unknown } = {}
    ;(globalThis as { window?: unknown }).window = w
    trackViewItem(sprayer)

    vi.advanceTimersByTime(10_000) // batas tunggu habis
    const gaCalls: unknown[][] = []
    w.gtag = (...args: unknown[]) => gaCalls.push(args)
    vi.advanceTimersByTime(5_000)

    expect(gaCalls).toHaveLength(0) // terlambat → dibuang, bukan dikirim belakangan tanpa batas
    expect(vi.getTimerCount()).toBe(0) // tak ada timer yang tertinggal berputar
  })
})

describe('konsistensi item_id lintas event', () => {
  it('view_item dan begin_checkout memakai item_id yang sama', () => {
    const calls = pasangGtag()
    trackViewItem(sprayer)
    trackBeginCheckout(92000, baris)

    const idDari = (c: GtagCall) =>
      (c.params.items as Array<{ item_id: string }>)[0].item_id

    expect(idDari(calls[0])).toBe(idDari(calls[1]))
  })

  it('produk tanpa SKU jatuh ke id, dan tetap konsisten', () => {
    // Produk dummy/lama belum tentu punya SKU. Yang penting bukan nilainya, melainkan bahwa
    // KEDUA event jatuh ke nilai cadangan yang sama.
    const tanpaSku: AnalyticsProduct = { ...sprayer, sku: undefined }
    const calls = pasangGtag()
    trackViewItem(tanpaSku)
    trackBeginCheckout(46000, [{ ...tanpaSku, quantity: 1 }])

    const idDari = (c: GtagCall) =>
      (c.params.items as Array<{ item_id: string }>)[0].item_id

    expect(idDari(calls[0])).toBe('prod-1')
    expect(idDari(calls[1])).toBe('prod-1')
  })
})
