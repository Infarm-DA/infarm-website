// tests/unit/order-fulfillment.test.ts
// Aturan pasangan (gudang, kurir, harga) ongkir saat pesanan dibuat — MGT-67.
// Angka diambil dari kasus nyata 22 Sep 2026: Gudang Jakarta Rp4.080, Gudang Utama Rp66.720.

import { describe, expect, it } from 'vitest'
import {
  assessShippingQuotes,
  fallbackWarehouseDecision,
  matchChosenQuote,
  otherWarehouseQuotes,
  replacementPriceDecision,
  replacementQuoteCandidates,
  warehouseHasEnoughStock,
  type QuoteOption,
} from '@/lib/order-fulfillment'

const JKT_JT: QuoteOption = { id: 'JT', warehouseId: 'wh-jkt', price: 4080 }
const UTAMA_JT: QuoteOption = { id: 'JT', warehouseId: 'wh-utama', price: 66720 }
const JKT_SPX: QuoteOption = { id: 'spx', warehouseId: 'wh-jkt', price: 4080 }
const SBY_JT: QuoteOption = { id: 'JT', warehouseId: 'wh-sby', price: 12000.4 }

describe('assessShippingQuotes', () => {
  it('ada tarif → OK, harga dibulatkan', () => {
    expect(assessShippingQuotes({ options: [SBY_JT], warehousesResponded: 1 })).toEqual({
      kind: 'OK',
      tarifSah: [12000],
    })
  })

  it('Mengantar menjawab tapi nol kurir → tujuan tak terlayani (422)', () => {
    expect(assessShippingQuotes({ options: [], warehousesResponded: 2 })).toEqual({ kind: 'UNSERVICEABLE' })
  })

  it('Mengantar tak menjawab / panggilan melempar → tak bisa diverifikasi (503)', () => {
    expect(assessShippingQuotes({ options: [], warehousesResponded: 0 })).toEqual({ kind: 'UNVERIFIED' })
    expect(assessShippingQuotes(null)).toEqual({ kind: 'UNVERIFIED' })
  })
})

describe('matchChosenQuote — MGT-67', () => {
  const daftar = [JKT_JT, UTAMA_JT]

  it('harga Jakarta TIDAK boleh lolos untuk Gudang Utama', () => {
    expect(matchChosenQuote(daftar, { clientShipping: 4080, warehouseId: 'wh-utama' })).toBeUndefined()
  })

  it('pasangan yang benar diterima', () => {
    expect(matchChosenQuote(daftar, { clientShipping: 66720, warehouseId: 'wh-utama' })).toBe(UTAMA_JT)
  })

  it('kurir ikut dicocokkan: dua kurir bertarif sama di gudang yang sama', () => {
    expect(
      matchChosenQuote([JKT_JT, JKT_SPX], { clientShipping: 4080, warehouseId: 'wh-jkt', courierId: 'spx' }),
    ).toBe(JKT_SPX)
  })

  it('klien lama tanpa gudang: jatuh ke pencocokan harga saja', () => {
    expect(matchChosenQuote(daftar, { clientShipping: 66720 })).toBe(UTAMA_JT)
  })

  it('harga dari klien dibandingkan dengan tarif yang dibulatkan', () => {
    expect(matchChosenQuote([SBY_JT], { clientShipping: 12000, warehouseId: 'wh-sby' })).toBe(SBY_JT)
  })
})

describe('replacementQuoteCandidates', () => {
  it('kurir sama, gudang lain, termurah dulu, satu tarif per gudang', () => {
    const tarif = [
      UTAMA_JT,
      JKT_SPX, // kurir lain → dilewati
      { id: 'JT', warehouseId: 'wh-sby', price: 15000 },
      { id: 'JT', warehouseId: 'wh-sby', price: 18000 }, // tarif kedua gudang sama → dilewati
      JKT_JT, // gudang pilihan → dilewati
    ]
    expect(replacementQuoteCandidates(tarif, JKT_JT).map((o) => [o.warehouseId, o.price])).toEqual([
      ['wh-sby', 15000],
      ['wh-utama', 66720],
    ])
  })
})

describe('otherWarehouseQuotes — kalah balapan stok di RPC', () => {
  it('semua kurir, gudang yang gagal dilewati, termurah dulu', () => {
    expect(otherWarehouseQuotes([UTAMA_JT, JKT_SPX, SBY_JT], 'wh-jkt').map((o) => o.warehouseId)).toEqual([
      'wh-sby',
      'wh-utama',
    ])
  })

  it('tanpa gudang yang dikecualikan', () => {
    expect(otherWarehouseQuotes([UTAMA_JT, JKT_JT]).map((o) => o.warehouseId)).toEqual(['wh-jkt', 'wh-utama'])
  })
})

describe('replacementPriceDecision', () => {
  it('pengganti lebih murah atau sama → diterima', () => {
    expect(replacementPriceDecision(4080, 4080)).toBe('ACCEPT')
    expect(replacementPriceDecision(4000, 4080)).toBe('ACCEPT')
  })

  it('pengganti lebih mahal → pembeli harus melihat angkanya dulu', () => {
    expect(replacementPriceDecision(66720, 4080)).toBe('SHIPPING_CHANGED')
  })
})

describe('fallbackWarehouseDecision', () => {
  it('gudang cadangan tanpa stok → tetap dipakai, RPC yang menolak per produk', () => {
    expect(fallbackWarehouseDecision({ fallbackHasStock: false })).toBe('USE_FALLBACK')
  })

  it('cadangan berstok dengan origin kutipan sama → tarif identik, diterima', () => {
    expect(
      fallbackWarehouseDecision({ fallbackHasStock: true, originFallback: 'kel-1', originChosen: 'kel-1' }),
    ).toBe('USE_FALLBACK')
  })

  it('cadangan berstok dengan origin beda atau tak diketahui → hitung ulang ongkir', () => {
    expect(
      fallbackWarehouseDecision({ fallbackHasStock: true, originFallback: 'kel-2', originChosen: 'kel-1' }),
    ).toBe('SHIPPING_CHANGED')
    expect(fallbackWarehouseDecision({ fallbackHasStock: true, originFallback: null, originChosen: null })).toBe(
      'SHIPPING_CHANGED',
    )
  })
})

describe('warehouseHasEnoughStock — audit U6', () => {
  it('stok cukup di semua kebutuhan → true', () => {
    expect(warehouseHasEnoughStock([5, 2], [{ quantity: 5 }, { quantity: 1 }])).toBe(true)
  })
  it('satu kebutuhan kurang → false', () => {
    expect(warehouseHasEnoughStock([5, 0], [{ quantity: 1 }, { quantity: 1 }])).toBe(false)
  })
  it('tanpa baris stok gudang (null) = stok 0, bukan diloloskan ke kolom stok lama', () => {
    expect(warehouseHasEnoughStock([null], [{ quantity: 1 }])).toBe(false)
    expect(warehouseHasEnoughStock([undefined], [{ quantity: 1 }])).toBe(false)
  })
})
