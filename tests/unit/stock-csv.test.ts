// tests/unit/stock-csv.test.ts
// Template & impor CSV stok gudang (src/lib/stock-csv.ts).
//
// Yang MAHAL kalau salah: stok menimpa sel yang salah (SKU/gudang keliru), jumlah masuk dihitung
// dua kali, atau file setengah benar tetap tersimpan sebagian tanpa admin sadar.

import { describe, expect, it } from 'vitest'
import {
  buildStockTemplateCsv,
  parseCsv,
  planStockImport,
  stockTemplateFileName,
  type StockCatalog,
} from '@/lib/stock-csv'

const catalog: StockCatalog = {
  warehouses: [
    { id: 'w1', nama: 'Gudang Utama' },
    { id: 'w2', nama: 'Gudang Jakarta' },
  ],
  items: [
    {
      productId: 'p1',
      variantId: null,
      sku: 'INF-HD-001',
      productName: 'Hidroton 1 liter',
      variantName: null,
      archived: false,
      cells: { w1: 8, w2: 3 },
    },
    {
      productId: 'p2',
      variantId: 'v1',
      sku: 'INF-BN-050',
      productName: 'Benih Selada',
      variantName: '50 Biji',
      archived: false,
      cells: { w1: 20 },
    },
    {
      productId: 'p3',
      variantId: null,
      sku: 'INF-OLD-1',
      productName: 'Produk Lama',
      variantName: null,
      archived: true,
      cells: {},
    },
  ],
  parentSkus: new Map([['inf-bn', 'Benih Selada']]),
}

const HEADER = 'sku;nama_produk;varian;gudang;stok_sekarang;stok_akhir;jumlah_masuk'
const csv = (...rows: string[]) => [HEADER, ...rows].join('\r\n')

describe('buildStockTemplateCsv', () => {
  it('kosong: BOM + header + satu baris contoh dengan gudang aktif pertama', () => {
    const out = buildStockTemplateCsv(catalog)
    expect(out.startsWith('﻿')).toBe(true)
    const lines = out.replace('﻿', '').trim().split('\r\n')
    expect(lines).toEqual([
      'sku;nama_produk;varian;gudang;stok_akhir;jumlah_masuk',
      'CONTOH-001;Baris contoh - boleh dihapus (tidak ikut disimpan);;Gudang Utama;50;',
    ])
    expect(out).not.toContain('INF-HD-001')
  })

  it('template yang diunggah apa adanya tak mengubah apa pun (baris contoh dilewati)', () => {
    const plan = planStockImport(buildStockTemplateCsv(catalog), catalog)
    expect(plan.errors).toEqual([])
    expect(plan.changes).toEqual([])
    expect(plan.skipped).toBe(1)
  })

  it('baris contoh tetap dilewati di samping baris isian sungguhan', () => {
    const text = `${buildStockTemplateCsv(catalog)}INF-HD-001;;;Gudang Utama;20;\r\n`
    const plan = planStockImport(text, catalog)
    expect(plan.errors).toEqual([])
    expect(plan.changes.map((c) => [c.sku, c.stokAfter])).toEqual([['INF-HD-001', 20]])
  })

  it('nama berkas memuat tanggal WIB', () => {
    expect(stockTemplateFileName(Date.UTC(2026, 9, 18, 18, 0))).toBe('stok_gudang_20261019.csv')
  })
})

describe('parseCsv', () => {
  it('mengenali pemisah koma, sel ber-kutip, dan kutip ganda di dalamnya', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ])
  })

  it('mengenali pemisah titik koma dan BOM', () => {
    expect(parseCsv('﻿sku;gudang\r\nA;B')).toEqual([
      ['sku', 'gudang'],
      ['A', 'B'],
    ])
  })
})

describe('planStockImport', () => {
  it('stok_akhir menyetel, jumlah_masuk menambah', () => {
    const plan = planStockImport(
      csv('INF-HD-001;;;Gudang Utama;8;50;', 'INF-HD-001;;;Gudang Jakarta;3;;10'),
      catalog,
    )
    expect(plan.errors).toEqual([])
    expect(plan.changes.map((c) => [c.warehouseId, c.mode, c.stokBefore, c.stokAfter])).toEqual([
      ['w1', 'akhir', 8, 50],
      ['w2', 'masuk', 3, 13],
    ])
  })

  it('SKU & nama gudang tak peka huruf besar/kecil dan spasi', () => {
    const plan = planStockImport(csv(' inf-hd-001 ;;; gudang  utama ;;;5'), catalog)
    expect(plan.changes[0]?.stokAfter).toBe(13)
  })

  it('varian disasar lewat SKU varian; SKU induk diberi petunjuk', () => {
    const plan = planStockImport(csv('INF-BN-050;;;Gudang Jakarta;;7;', 'INF-BN;;;Gudang Utama;;7;'), catalog)
    expect(plan.changes[0]).toMatchObject({ variantId: 'v1', warehouseId: 'w2', stokBefore: 0, stokAfter: 7 })
    expect(plan.errors[0]).toMatchObject({ line: 3 })
    expect(plan.errors[0].message).toContain('punya varian')
  })

  it('galat per baris: SKU/gudang tak dikenal, dua isian, angka tak valid, sel ganda', () => {
    const plan = planStockImport(
      csv(
        'XXX;;;Gudang Utama;;5;',
        'INF-HD-001;;;Gudang Bogor;;5;',
        'INF-HD-001;;;Gudang Utama;;5;2',
        'INF-HD-001;;;Gudang Utama;;1.000;',
        'INF-HD-001;;;Gudang Jakarta;;9;',
        'INF-HD-001;;;Gudang Jakarta;;10;',
      ),
      catalog,
    )
    expect(plan.errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 7])
    expect(plan.changes).toHaveLength(1)
  })

  it('peringatan bila stok berubah sejak template diunduh (hanya untuk stok_akhir)', () => {
    const plan = planStockImport(csv('INF-HD-001;;;Gudang Utama;10;12;', 'INF-HD-001;;;Gudang Jakarta;9;;1'), catalog)
    expect(plan.warnings).toHaveLength(1)
    expect(plan.warnings[0].line).toBe(2)
    expect(plan.changes).toHaveLength(2)
  })

  it('stok_akhir sama dengan sekarang & jumlah_masuk 0 tidak dihitung perubahan', () => {
    const plan = planStockImport(csv('INF-HD-001;;;Gudang Utama;8;8;', 'INF-HD-001;;;Gudang Jakarta;3;;0'), catalog)
    expect(plan.changes).toEqual([])
    expect(plan.unchanged).toBe(1)
    expect(plan.skipped).toBe(1)
  })

  it('header tanpa kolom wajib ditolak di baris 1', () => {
    const plan = planStockImport('sku,stok\nINF-HD-001,5', catalog)
    expect(plan.errors[0]).toMatchObject({ line: 1 })
    expect(plan.changes).toEqual([])
  })
})
