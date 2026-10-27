// tests/unit/price-import.test.ts
// Template & impor CSV harga massal (src/lib/price-import.ts).
//
// Yang MAHAL kalau salah: harga menimpa produk yang salah (SKU keliru), coretan lama tertinggal di
// bawah harga jual baru (diskon "negatif" tampil di toko), atau baris kosong ikut mengubah harga.

import { describe, expect, it } from 'vitest'
import {
  buildPriceTemplateCsv,
  coretFromDb,
  planPriceImport,
  priceTemplateFileName,
  type PriceCatalog,
} from '@/lib/price-import'

const catalog: PriceCatalog = {
  items: [
    {
      productId: 'p1',
      variantId: null,
      sku: 'BCA-BYM-01',
      productName: 'Benih Bayam',
      variantName: null,
      category: 'benih-bca',
      archived: false,
      hargaJual: 15000,
      hargaCoret: 24000,
    },
    {
      productId: 'p2',
      variantId: null,
      sku: 'NT-POC-100',
      productName: 'Pupuk Cair',
      variantName: null,
      category: 'nutrisi',
      archived: true,
      hargaJual: 30000,
      hargaCoret: null,
    },
    {
      productId: 'p3',
      variantId: 'v1',
      sku: 'GT-POT-15',
      productName: 'Pot Plastik',
      variantName: '15 cm',
      category: 'alat',
      archived: false,
      hargaJual: 8000,
      hargaCoret: null,
    },
  ],
  parentSkus: new Map([['gt-pot', 'Pot Plastik']]),
}

const HEADER = 'sku;nama_produk;varian;kategori;harga_coret;harga_jual;harga_coret_baru;harga_jual_baru'
const csv = (...rows: string[]) => [HEADER, ...rows].join('\r\n')

describe('buildPriceTemplateCsv', () => {
  it('terisi dari database, aktif dulu lalu arsip, kolom baru kosong, SKU DUMMY- dilewati', () => {
    const out = buildPriceTemplateCsv([
      ...catalog.items,
      { ...catalog.items[0], productId: 'd', sku: 'DUMMY-INF-1', productName: 'Uji' },
    ])
    expect(out.startsWith('﻿')).toBe(true)
    expect(out.replace('﻿', '').trim().split('\r\n')).toEqual([
      HEADER,
      'BCA-BYM-01;Benih Bayam;;benih-bca;24000;15000;;',
      'GT-POT-15;Pot Plastik;15 cm;alat;;8000;;',
      'NT-POC-100;[arsip] Pupuk Cair;;nutrisi;;30000;;',
    ])
  })

  it('template yang dikirim apa adanya tak mengubah apa pun', () => {
    const plan = planPriceImport(buildPriceTemplateCsv(catalog.items), catalog)
    expect(plan).toMatchObject({ changes: [], errors: [], warnings: [], skipped: 3 })
  })

  it('nama berkas memuat tanggal WIB', () => {
    expect(priceTemplateFileName(Date.UTC(2026, 9, 25, 18, 0))).toBe('harga_masal_20261026.csv')
  })
})

describe('coretFromDb', () => {
  it('original_price hanya coretan bila di atas harga jual', () => {
    expect(coretFromDb(24000, 15000)).toBe(24000)
    expect(coretFromDb(15000, 15000)).toBeNull()
    expect(coretFromDb(null, 15000)).toBeNull()
  })
})

describe('planPriceImport', () => {
  it('harga jual saja → coretan lama tetap; 0 di coret → coretan dihapus', () => {
    const plan = planPriceImport(
      csv('BCA-BYM-01;;;;24000;15000;;13500', 'NT-POC-100;;;;;30000;0;'),
      catalog,
    )
    expect(plan.errors).toEqual([])
    expect(plan.changes.map((c) => [c.sku, c.jualAfter, c.coretAfter])).toEqual([['BCA-BYM-01', 13500, 24000]])
    // NT-POC-100 memang tanpa coretan → 0 tak mengubah apa pun
    expect(plan.unchanged).toBe(1)
  })

  it('coretan baru & hapus coretan', () => {
    const plan = planPriceImport(csv('BCA-BYM-01;;;;;;0;', 'NT-POC-100;;;;;;40000;'), catalog)
    expect(plan.errors).toEqual([])
    expect(plan.changes.map((c) => [c.sku, c.jualAfter, c.coretBefore, c.coretAfter])).toEqual([
      ['BCA-BYM-01', 15000, 24000, null],
      ['NT-POC-100', 30000, null, 40000],
    ])
  })

  it('coretan lama yang tak lagi di atas harga jual baru ditolak dengan petunjuk', () => {
    const plan = planPriceImport(csv('BCA-BYM-01;;;;;;;25000'), catalog)
    expect(plan.changes).toEqual([])
    expect(plan.errors[0].message).toContain('isi harga_coret_baru, atau 0')
  })

  it('varian: harga jual diubah, harga coret ditolak; SKU induk diberi petunjuk', () => {
    const plan = planPriceImport(
      csv('GT-POT-15;;;;;;;9000', 'GT-POT-15;;;;;;12000;', 'GT-POT;;;;;;;9000'),
      catalog,
    )
    expect(plan.changes.map((c) => [c.variantId, c.jualAfter, c.coretAfter])).toEqual([['v1', 9000, null]])
    expect(plan.errors.map((e) => e.line)).toEqual([3, 4])
    expect(plan.errors[1].message).toContain('punya varian')
  })

  it('galat per baris: SKU tak dikenal, titik ribuan, di bawah minimum, coret ≤ jual, SKU ganda', () => {
    const plan = planPriceImport(
      csv(
        'XXX;;;;;;;5000',
        'BCA-BYM-01;;;;;;;15.000',
        'NT-POC-100;;;;;;;50',
        'NT-POC-100;;;;;;20000;20000',
        'BCA-BYM-01;;;;;;;14000',
        ' bca-bym-01 ;;;;;;;14500',
      ),
      catalog,
    )
    expect(plan.errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 7])
    expect(plan.changes.map((c) => c.jualAfter)).toEqual([14000])
  })

  it('peringatan: harga berubah sejak unduh, lonjakan > 50%, jatuh di bawah Rp 5.000', () => {
    const plan = planPriceImport(
      csv('BCA-BYM-01;;;;24000;16000;;14000', 'NT-POC-100;;;;;30000;;4000'),
      catalog,
    )
    expect(plan.errors).toEqual([])
    expect(plan.changes).toHaveLength(2)
    expect(plan.warnings.map((w) => w.line)).toEqual([2, 3, 3])
  })

  it('header tanpa kolom wajib ditolak di baris 1', () => {
    const plan = planPriceImport('sku;harga\nBCA-BYM-01;1000', catalog)
    expect(plan.errors[0]).toMatchObject({ line: 1 })
    expect(plan.errors[0].message).toContain('harga_jual_baru')
  })
})
