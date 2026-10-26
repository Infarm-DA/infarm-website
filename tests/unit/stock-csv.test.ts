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
  it('terisi: semua SKU × gudang aktif dengan stok database di stok_sekarang, arsip di akhir', () => {
    const out = buildStockTemplateCsv(catalog)
    expect(out.startsWith('﻿')).toBe(true)
    const lines = out.replace('﻿', '').trim().split('\r\n')
    expect(lines).toEqual([
      'sku;nama_produk;varian;gudang;stok_sekarang;jumlah_masuk',
      'INF-BN-050;Benih Selada;50 Biji;Gudang Utama;20;',
      'INF-BN-050;Benih Selada;50 Biji;Gudang Jakarta;0;',
      'INF-HD-001;Hidroton 1 liter;;Gudang Utama;8;',
      'INF-HD-001;Hidroton 1 liter;;Gudang Jakarta;3;',
      'INF-OLD-1;[arsip] Produk Lama;;Gudang Utama;0;',
      'INF-OLD-1;[arsip] Produk Lama;;Gudang Jakarta;0;',
    ])
  })

  it('template yang diunggah apa adanya tak mengubah apa pun', () => {
    const plan = planStockImport(buildStockTemplateCsv(catalog), catalog)
    expect(plan.errors).toEqual([])
    expect(plan.warnings).toEqual([])
    expect(plan.changes).toEqual([])
    expect(plan.skipped).toBe(6)
  })

  it('cukup isi jumlah_masuk di baris template → stok ditambah, baris lain dilewati', () => {
    const text = buildStockTemplateCsv(catalog).replace(
      'INF-HD-001;Hidroton 1 liter;;Gudang Utama;8;',
      'INF-HD-001;Hidroton 1 liter;;Gudang Utama;8;12',
    )
    const plan = planStockImport(text, catalog)
    expect(plan.errors).toEqual([])
    expect(plan.changes.map((c) => [c.sku, c.warehouseName, c.mode, c.stokBefore, c.stokAfter])).toEqual([
      ['INF-HD-001', 'Gudang Utama', 'masuk', 8, 20],
    ])
    expect(plan.skipped).toBe(5)
  })

  it('stok berubah sejak diunduh (ada pesanan) → jumlah_masuk ditambahkan ke stok TERKINI, tanpa peringatan', () => {
    const text = buildStockTemplateCsv(catalog).replace(
      'INF-HD-001;Hidroton 1 liter;;Gudang Utama;8;',
      'INF-HD-001;Hidroton 1 liter;;Gudang Utama;8;12',
    )
    const now: StockCatalog = {
      ...catalog,
      items: catalog.items.map((i) => (i.sku === 'INF-HD-001' ? { ...i, cells: { ...i.cells, w1: 5 } } : i)),
    }
    const plan = planStockImport(text, now)
    expect(plan.warnings).toEqual([])
    expect(plan.changes.map((c) => [c.stokBefore, c.stokAfter])).toEqual([[5, 17]])
  })

  it('produk pensiun (SKU DUMMY-…) tidak dimuat, produk arsip biasa tetap dimuat', () => {
    const withDummy: StockCatalog = {
      ...catalog,
      items: [
        ...catalog.items,
        {
          productId: 'p9',
          variantId: null,
          sku: 'DUMMY-INF-SM-030',
          productName: 'INFARM - Benih Melon (uji)',
          variantName: null,
          archived: true,
          cells: { w1: 109 },
        },
        {
          productId: 'p9b',
          variantId: 'v9',
          sku: 'dummy-inf-150',
          productName: 'INFARM - Polybag (uji)',
          variantName: '10x15',
          archived: true,
          cells: { w1: 100 },
        },
      ],
    }
    const out = buildStockTemplateCsv(withDummy)
    expect(out).not.toMatch(/dummy-/i)
    expect(out).toContain('INF-OLD-1;[arsip] Produk Lama;;Gudang Utama;0;')
  })

  it('katalog tanpa produk → satu baris contoh yang selalu dilewati', () => {
    const empty: StockCatalog = { ...catalog, items: [] }
    const out = buildStockTemplateCsv(empty)
    expect(out).toContain('CONTOH-001;Contoh produk;;Gudang Utama;0;50')
    const plan = planStockImport(out, empty)
    expect(plan.errors).toEqual([])
    expect(plan.changes).toEqual([])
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

  it('SKU produk paket ditolak dengan petunjuk (stoknya turunan dari isinya)', () => {
    const plan = planStockImport(csv('INF-PKT-01;;;Gudang Utama;;7;'), {
      ...catalog,
      paketSkus: new Map([['inf-pkt-01', 'Paket Starter']]),
    })
    expect(plan.changes).toEqual([])
    expect(plan.errors[0].message).toContain('produk paket')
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

  it('kolom stok_akhir yang ditambahkan sendiri tetap diterima (stock opname)', () => {
    const plan = planStockImport(['sku;gudang;stok_akhir', 'INF-HD-001;Gudang Utama;6'].join('\r\n'), catalog)
    expect(plan.errors).toEqual([])
    expect(plan.changes.map((c) => [c.mode, c.stokBefore, c.stokAfter])).toEqual([['akhir', 8, 6]])
  })

  it('tanpa jumlah_masuk maupun stok_akhir ditolak dengan menyebut jumlah_masuk', () => {
    const plan = planStockImport(['sku;gudang;stok_sekarang', 'INF-HD-001;Gudang Utama;8'].join('\r\n'), catalog)
    expect(plan.errors[0].message).toContain('jumlah_masuk')
    expect(plan.errors[0].message).not.toContain('stok_akhir')
  })

  it('header tanpa kolom wajib ditolak di baris 1', () => {
    const plan = planStockImport('sku,stok\nINF-HD-001,5', catalog)
    expect(plan.errors[0]).toMatchObject({ line: 1 })
    expect(plan.changes).toEqual([])
  })
})
