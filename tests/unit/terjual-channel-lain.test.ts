// tests/unit/terjual-channel-lain.test.ts
// Angka "N terjual" gabungan website + channel lain. Yang mahal kalau salah: saklar mati tapi angka
// tetap naik, gangguan baca setting diam-diam menyalakan angka gabungan, atau CSV yang salah ketik
// (SKU ganda, angka "1.200" vs "12,00") lolos menjadi SQL.

import { describe, expect, it } from 'vitest'
import { mergeSoldCounts, saklarNyala } from '@/lib/sold-display'
import { parseTerjualCsv, buildTerjualSql } from '../../scripts/impor-terjual.mjs'

describe('saklarNyala', () => {
  it('hanya "true" yang menyalakan', () => {
    expect(saklarNyala('true')).toBe(true)
    expect(saklarNyala(' TRUE ')).toBe(true)
    for (const v of ['false', '', '1', 'ya', null, undefined]) expect(saklarNyala(v)).toBe(false)
  })
})

describe('mergeSoldCounts', () => {
  const web = { a: 3, b: 0 }
  const lain = { a: 117, c: 20, d: 0 }

  it('saklar mati → angka website apa adanya', () => {
    expect(mergeSoldCounts(web, lain, false)).toEqual(web)
  })

  it('saklar nyala → dijumlahkan; produk tanpa penjualan website ikut tampil', () => {
    expect(mergeSoldCounts(web, lain, true)).toEqual({ a: 120, b: 0, c: 20 })
  })

  it('tidak mengubah objek website (dipakai juga untuk urutan)', () => {
    const w = { a: 1 }
    mergeSoldCounts(w, { a: 5 }, true)
    expect(w).toEqual({ a: 1 })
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
    const { galat } = parseTerjualCsv('sku;terjual\nA;10\nA;3\n;4\nB;12,5\nC;-1\n')
    expect(galat).toHaveLength(4)
  })

  it('menolak header tanpa kolom wajib', () => {
    expect(parseTerjualCsv('kode;jumlah\nA;1\n').galat[0]).toMatch(/sku/)
  })
})

describe('buildTerjualSql', () => {
  it('upsert per SKU dan meng-escape tanda kutip', () => {
    const sql = buildTerjualSql([{ sku: "A'1", terjual: 7 }])
    expect(sql).toContain("('A''1', 7)")
    expect(sql).toContain('on conflict (product_id) do update')
    expect(sql).toContain('sku_tidak_ditemukan')
  })
})
