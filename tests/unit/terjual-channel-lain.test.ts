// tests/unit/terjual-channel-lain.test.ts
// Angka "N terjual" gabungan website + channel lain (data di src/data/terjual-channel-lain.json).
// Yang mahal kalau salah: saklar mati tapi angka tetap naik, angka masuk ke produk yang salah
// (SKU tertukar), atau CSV yang salah ketik (SKU ganda, "12,5") lolos ke file data.

import { describe, expect, it } from 'vitest'
import { mergeSoldCounts, type TerjualChannelLain } from '@/lib/sold-display'
import { parseTerjualCsv, buildTerjualData } from '../../scripts/impor-terjual.mjs'
import dataRepo from '@/data/terjual-channel-lain.json'

const products = [
  { id: 'id-a', sku: 'A' },
  { id: 'id-b', sku: 'B' },
  { id: 'id-c', sku: 'C' },
  { id: 'id-tanpa-sku' },
]
const data = (tampilkan: boolean): TerjualChannelLain => ({
  tampilkan,
  diperbarui: '2026-10-22',
  terjual: { A: 117, C: 20, X: 50 },
})

describe('mergeSoldCounts', () => {
  const web = { 'id-a': 3, 'id-b': 0 }

  it('saklar mati → angka website apa adanya', () => {
    expect(mergeSoldCounts(web, data(false), products)).toBe(web)
  })

  it('saklar nyala → dijumlahkan per SKU; SKU tak dikenal diabaikan', () => {
    expect(mergeSoldCounts(web, data(true), products)).toEqual({ 'id-a': 120, 'id-b': 0, 'id-c': 20 })
  })

  it('tidak mengubah objek website (dipakai juga untuk urutan)', () => {
    const w = { 'id-a': 1 }
    mergeSoldCounts(w, data(true), products)
    expect(w).toEqual({ 'id-a': 1 })
  })

  it('SKU varian dijumlahkan ke produk induk (satu kartu = satu angka)', () => {
    const d: TerjualChannelLain = {
      tampilkan: true,
      diperbarui: '2026-12-03',
      terjual: { B: 5, 'B-150': 10, 'B-225': 20, 'Z-1': 99 },
    }
    const variants = [
      { productId: 'id-b', sku: 'B-150' },
      { productId: 'id-b', sku: 'B-225' },
      { productId: 'id-tak-dikenal', sku: 'Z-1' }, // induk tak ada di daftar → diabaikan
    ]
    expect(mergeSoldCounts({ 'id-b': 1 }, d, products, variants)).toEqual({ 'id-b': 36 })
  })

  it('SKU yang tercantum sebagai produk sekaligus varian dihitung sekali', () => {
    const d: TerjualChannelLain = { tampilkan: true, diperbarui: null, terjual: { A: 7 } }
    expect(mergeSoldCounts({}, d, products, [{ productId: 'id-a', sku: 'A' }])).toEqual({ 'id-a': 7 })
  })
})

describe('file data di repo', () => {
  it('bentuknya sah', () => {
    expect(typeof dataRepo.tampilkan).toBe('boolean')
    for (const n of Object.values(dataRepo.terjual as Record<string, number>)) {
      expect(Number.isInteger(n) && n > 0).toBe(true)
    }
  })
})

describe('parseTerjualCsv', () => {
  it('membaca ; atau , dan ribuan bertitik', () => {
    expect(parseTerjualCsv('sku;terjual\nA;10\nB;1.200\n').baris).toEqual([
      { sku: 'A', terjual: 10 },
      { sku: 'B', terjual: 1200 },
    ])
    expect(parseTerjualCsv('﻿SKU,Terjual\r\nA,5\r\n').baris).toEqual([{ sku: 'A', terjual: 5 }])
  })

  it('menolak SKU kosong/ganda dan angka bukan bulat', () => {
    expect(parseTerjualCsv('sku;terjual\nA;10\nA;3\n;4\nB;12,5\nC;-1\n').galat).toHaveLength(4)
  })

  it('menolak header tanpa kolom wajib', () => {
    expect(parseTerjualCsv('kode;jumlah\nA;1\n').galat[0]).toMatch(/sku/)
  })
})

describe('buildTerjualData', () => {
  it('menimpa daftar, membuang angka 0, mempertahankan saklar', () => {
    const baru = buildTerjualData(
      [
        { sku: 'B', terjual: 4 },
        { sku: 'A', terjual: 0 },
      ],
      { tampilkan: true, terjual: { Z: 9 } },
      '2026-10-22',
    )
    expect(baru).toEqual({ tampilkan: true, diperbarui: '2026-10-22', terjual: { B: 4 } })
    expect(buildTerjualData([], null, 'x').tampilkan).toBe(false)
  })
})
