// tests/unit/product-import-paket.test.ts
// Impor produk PAKET (scripts/import-produk.ts + lib/product-import/paket.ts). Yang mahal kalau
// salah: paket berisi barang/jumlah keliru (stok komponen terpotong salah), paket bersarang, atau
// berat paket salah (ongkir kurang ditagih).

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPlan, IMPORT_COLUMNS } from '@/lib/product-import/plan'
import {
  buildIsiPaketPlan,
  formatBerat,
  paketBerat,
  parsePaketRows,
  planIsiPaket,
  resolvePaketItems,
  type IsiPaketTarget,
  type SkuInfo,
} from '@/lib/product-import/paket'
import { readSheet } from '@/lib/product-import/sheet-reader'

const HEADER = [...IMPORT_COLUMNS]
function row(v: Partial<Record<(typeof IMPORT_COLUMNS)[number], string>>): string[] {
  return HEADER.map((c) => v[c] ?? '')
}
const DESC = 'Paket lengkap untuk mulai menanam selada hidroponik di rumah.'

const paketHead = row({
  sku_produk: 'PKT-A',
  nama_produk: 'Paket Starter',
  kategori: 'Paket',
  deskripsi: DESC,
  berat_gram: '250',
  harga_coret: '50000',
  harga_jual: '40000',
  sku_isi: 'bnh-001',
  jumlah_isi: '2',
})

const normal = row({
  sku_produk: 'BNH-001',
  nama_produk: 'Benih Selada Keriting',
  kategori: 'Benih BCA',
  deskripsi: 'Benih selada keriting impor, daya tumbuh tinggi, cocok hidroponik.',
  berat_gram: '50',
  harga_jual: '15000',
})

describe('buildPlan — produk paket', () => {
  it('baris per isi dikelompokkan per sku_produk; jumlah_isi kosong = 1; berat = berat_gram paket', () => {
    const { products, issues, notes } = buildPlan([HEADER, paketHead, row({ sku_produk: 'PKT-A', sku_isi: 'PPK-010-250' })])
    expect(issues).toEqual([])
    expect(notes).toEqual([])
    expect(products).toHaveLength(1)
    expect(products[0]).toMatchObject({ sku: 'PKT-A', category: 'paket', berat: 250, price: 40000, originalPrice: 50000, variants: [], rows: [2, 3] })
    expect(products[0].paket).toEqual([
      { sku: 'BNH-001', quantity: 2, row: 2 },
      { sku: 'PPK-010-250', quantity: 1, row: 3 },
    ])
  })

  it('berkas campuran: produk biasa tetap seperti dulu, paket membawa isinya', () => {
    const { products, issues } = buildPlan([HEADER, normal, paketHead])
    expect(issues).toEqual([])
    expect(products.map((p) => [p.sku, p.paket?.length ?? 0, p.berat])).toEqual([
      ['BNH-001', 0, 50],
      ['PKT-A', 1, 250],
    ])
    expect(products[0].paket).toBeUndefined()
  })

  it('paket tanpa berat_gram ditolak — berat 1 paket wajib diisi, tidak dihitung dari isinya', () => {
    const r = [...paketHead]
    r[HEADER.indexOf('berat_gram')] = ''
    const { products, issues, notes } = buildPlan([HEADER, r])
    expect(products).toEqual([])
    expect(notes).toEqual([])
    expect(issues).toEqual([
      expect.objectContaining({ sku: 'PKT-A', message: expect.stringContaining('berat 1 paket utuh') }),
    ])
  })

  it('sku_isi ganda di satu paket → kesalahan, paket tidak masuk rencana', () => {
    const { products, issues } = buildPlan([HEADER, paketHead, row({ sku_produk: 'PKT-A', sku_isi: 'BNH-001', jumlah_isi: '1' })])
    expect(products).toEqual([])
    expect(issues[0]).toMatchObject({ row: 3, sku: 'PKT-A' })
    expect(issues[0].message).toContain('sudah ditulis di baris 2')
  })

  it('paket memakai kolom varian → kesalahan', () => {
    const { products, issues } = buildPlan([
      HEADER,
      paketHead,
      row({ sku_produk: 'PKT-A', sku_isi: 'PPK-010-250', nama_varian: 'Besar', sku_varian: 'PKT-A-B' }),
    ])
    expect(products).toEqual([])
    expect(issues.some((i) => i.message.includes('tidak boleh memakai kolom varian'))).toBe(true)
  })

  it('baris paket tanpa sku_isi, jumlah salah, harga beda, isi = dirinya sendiri → kesalahan', () => {
    const { products, issues } = buildPlan([
      HEADER,
      paketHead,
      row({ sku_produk: 'PKT-A', harga_jual: '40000' }),
      row({ sku_produk: 'PKT-A', sku_isi: 'X-1', jumlah_isi: '0' }),
      row({ sku_produk: 'PKT-A', sku_isi: 'X-2', jumlah_isi: '1,5' }),
      row({ sku_produk: 'PKT-A', sku_isi: 'X-3', harga_jual: '39000' }),
      row({ sku_produk: 'PKT-A', sku_isi: 'PKT-A' }),
    ])
    expect(products).toEqual([])
    const text = issues.map((i) => `${i.row}: ${i.message}`).join(' | ')
    expect(text).toContain('3: sku_isi kosong')
    expect(text).toContain('4: jumlah_isi "0"')
    expect(text).toContain('5: jumlah_isi "1,5"')
    expect(text).toContain('6: Kolom harga_jual berbeda')
    expect(text).toContain('7: Paket tidak boleh berisi dirinya sendiri')
  })

  it('aturan produk tetap berlaku untuk paket (kategori, deskripsi, harga)', () => {
    const r = row({ sku_produk: 'PKT-B', nama_produk: 'Paket B', kategori: 'Bibit', deskripsi: 'pendek', harga_jual: '', sku_isi: 'BNH-001' })
    const { products, issues } = buildPlan([HEADER, r])
    expect(products).toEqual([])
    const text = issues.map((i) => i.message).join(' | ')
    expect(text).toContain('Kategori "Bibit" tidak dikenal')
    expect(text).toContain('Deskripsi terlalu singkat')
    expect(text).toContain('Harga jual wajib diisi')
  })
})

describe('parsePaketRows', () => {
  it('SKU dinormalkan huruf besar, jumlah kosong = 1', () => {
    const r = parsePaketRows('PKT-A', [
      { row: 2, skuIsi: ' bnh-001 ', jumlah: '' },
      { row: 3, skuIsi: 'NT-NPK10-1KG+NT-MIRACLE-130', jumlah: '3' },
    ])
    expect(r.issues).toEqual([])
    expect(r.items).toEqual([
      { sku: 'BNH-001', quantity: 1, row: 2 },
      { sku: 'NT-NPK10-1KG+NT-MIRACLE-130', quantity: 3, row: 3 },
    ])
  })
  it('jumlah di atas batas ditolak', () => {
    expect(parsePaketRows('PKT-A', [{ row: 2, skuIsi: 'A', jumlah: '1000' }]).issues[0].message).toContain('maksimal 999')
  })
})

// === Pencocokan isi ===

const db: Record<string, SkuInfo> = {
  'BNH-001': { productSku: 'BNH-001', berat: 50, variantSkus: [], isPaket: false, source: 'database' },
  'PPK-010': { productSku: 'PPK-010', berat: 780, variantSkus: ['PPK-010-250', 'PPK-010-500'], isPaket: false, source: 'database' },
  'PPK-010-250': { productSku: 'PPK-010', variantSku: 'PPK-010-250', berat: 780, variantSkus: ['PPK-010-250', 'PPK-010-500'], isPaket: false, source: 'database' },
  'PKT-LAMA': { productSku: 'PKT-LAMA', berat: 500, variantSkus: [], isPaket: true, source: 'database' },
  'TANPA-BERAT': { productSku: 'TANPA-BERAT', berat: null, variantSkus: [], isPaket: false, source: 'database' },
  'BARU-RUSAK': { productSku: 'BARU-RUSAK', berat: 10, variantSkus: [], isPaket: false, source: 'spreadsheet', unavailable: 'bermasalah di spreadsheet ini (lihat Kesalahan)' },
}
const lookup = (sku: string) => db[sku]
const it1 = (sku: string, quantity = 1, r = 2) => ({ sku, quantity, row: r })

describe('resolvePaketItems', () => {
  it('produk tanpa varian + SKU varian → isi lengkap, jumlah berat isi = Σ berat × jumlah (pembanding)', () => {
    const r = resolvePaketItems('PKT-A', [it1('BNH-001', 2), it1('PPK-010-250', 2, 3)], lookup)
    expect(r.issues).toEqual([])
    expect(r.items).toEqual([
      { sku: 'BNH-001', productSku: 'BNH-001', quantity: 2, berat: 50, source: 'database' },
      { sku: 'PPK-010-250', productSku: 'PPK-010', variantSku: 'PPK-010-250', quantity: 2, berat: 780, source: 'database' },
    ])
    expect(r.beratIsi).toBe(1660)
    expect(formatBerat(r.beratIsi!)).toBe('1,66 kg')
  })

  it('isi tak dikenal / paket / produk bervarian lewat SKU produk / bermasalah → kesalahan', () => {
    const cases: [string, string][] = [
      ['TIDAK-ADA', 'tidak ditemukan'],
      ['PKT-LAMA', 'paket tidak boleh berisi paket lain'],
      ['PPK-010', 'pilih SKU varian (PPK-010-250, PPK-010-500)'],
      ['BARU-RUSAK', 'bermasalah di spreadsheet ini'],
    ]
    for (const [sku, msg] of cases) {
      const r = resolvePaketItems('PKT-A', [it1('BNH-001'), it1(sku, 1, 3)], lookup)
      expect(r.items).toEqual([])
      expect(r.beratIsi).toBeNull()
      expect(r.issues).toEqual([expect.objectContaining({ row: 3, sku: 'PKT-A', message: expect.stringContaining(msg) })])
    }
  })

  it('isi tanpa berat TIDAK menggagalkan paket (berat paket diisi sendiri) — pembandingnya kosong', () => {
    const r = resolvePaketItems('PKT-A', [it1('BNH-001'), it1('TANPA-BERAT', 1, 3)], lookup)
    expect(r.issues).toEqual([])
    expect(r.items).toHaveLength(2)
    expect(r.beratIsi).toBeNull()
  })

  it('produk baru dari spreadsheet yang sama boleh menjadi isi', () => {
    const file: SkuInfo = { productSku: 'BNH-099', berat: 25, variantSkus: [], isPaket: false, source: 'spreadsheet' }
    const r = resolvePaketItems('PKT-A', [it1('BNH-099', 4)], (s) => (s === 'BNH-099' ? file : undefined))
    expect(r.beratIsi).toBe(100)
    expect(r.items[0].source).toBe('spreadsheet')
  })
})

describe('paketBerat & formatBerat', () => {
  it('menjumlahkan berat × jumlah; ada isi tanpa berat → null', () => {
    expect(paketBerat([{ berat: 250, quantity: 3 }, { berat: 50, quantity: 1 }])).toBe(800)
    expect(paketBerat([{ berat: 250, quantity: 3 }, { berat: null, quantity: 1 }])).toBeNull()
    expect(formatBerat(800)).toBe('800 g')
    expect(formatBerat(1500)).toBe('1,5 kg')
  })
})

// === --isi-paket-saja ===

describe('buildIsiPaketPlan', () => {
  it('hanya membaca sku_produk, sku_isi, jumlah_isi; kolom lain diabaikan', () => {
    const { groups, issues } = buildIsiPaketPlan([
      ['SKU Produk', 'nama_produk', 'sku_isi', 'jumlah_isi'],
      ['pkt-x', 'apa saja', 'BNH-001', '2'],
      ['PKT-X', '', 'PPK-010-250', ''],
      ['PKT-Y', '', 'BNH-001', '1'],
      ['PKT-Y', '', 'BNH-001', '3'],
    ])
    expect(groups).toEqual([
      { sku: 'PKT-X', items: [it1('BNH-001', 2, 2), it1('PPK-010-250', 1, 3)], rows: [2, 3] },
    ])
    expect(issues).toEqual([expect.objectContaining({ row: 5, sku: 'PKT-Y', message: expect.stringContaining('sudah ditulis di baris 4') })])
  })
  it('kolom sku_isi wajib ada', () => {
    expect(buildIsiPaketPlan([['sku_produk', 'jumlah_isi']]).issues[0].message).toContain('"sku_isi"')
  })
})

describe('planIsiPaket', () => {
  const target = (sku: string, extra: Partial<IsiPaketTarget> = {}): IsiPaketTarget => ({
    id: `id-${sku}`,
    sku,
    name: sku,
    berat: 1000,
    variantCount: 0,
    usedInPaket: [],
    currentItems: 0,
    ...extra,
  })
  const targets = new Map([
    ['PKT-X', target('PKT-X')],
    ['PKT-V', target('PKT-V', { variantCount: 2 })],
    ['PKT-ISI', target('PKT-ISI', { usedInPaket: ['PKT-BESAR'] })],
    ['BNH-001', target('BNH-001')],
    ['PKT-NOBERAT', target('PKT-NOBERAT', { berat: null })],
  ])

  it('produk ada & bersih → isi diganti, berat paket tetap (pembanding saja); target bermasalah ditolak', () => {
    const { updates, issues } = planIsiPaket(
      [
        { sku: 'PKT-X', items: [it1('BNH-001', 2), it1('PPK-010-250', 1, 3)], rows: [2, 3] },
        { sku: 'PKT-V', items: [it1('BNH-001')], rows: [4] },
        { sku: 'PKT-ISI', items: [it1('BNH-001')], rows: [5] },
        { sku: 'PKT-NONE', items: [it1('BNH-001')], rows: [6] },
        { sku: 'PKT-NOBERAT', items: [it1('BNH-001')], rows: [7] },
      ],
      targets,
      lookup,
    )
    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({ target: { sku: 'PKT-X', berat: 1000 }, beratIsi: 880 })
    expect(updates[0]).not.toHaveProperty('berat')
    const text = issues.map((i) => `${i.sku}: ${i.message}`).join(' | ')
    expect(text).toContain('PKT-V: Produk PKT-V punya 2 varian')
    expect(text).toContain('PKT-ISI: Produk PKT-ISI dipakai sebagai isi paket PKT-BESAR')
    expect(text).toContain('PKT-NONE: Produk PKT-NONE tidak ada di database')
    expect(text).toContain('PKT-NOBERAT: Berat produk PKT-NOBERAT belum diisi')
  })

  it('produk yang dijadikan paket di berkas yang sama tak boleh menjadi isi paket lain', () => {
    const { updates, issues } = planIsiPaket(
      [
        { sku: 'PKT-X', items: [it1('BNH-001')], rows: [2] },
        { sku: 'BNH-001', items: [it1('PPK-010-250')], rows: [3] },
      ],
      targets,
      lookup,
    )
    expect(updates.map((u) => u.target.sku)).toEqual(['BNH-001'])
    expect(issues[0]).toMatchObject({ sku: 'PKT-X', message: expect.stringContaining('paket tidak boleh berisi paket lain') })
  })
})

describe('template paket', () => {
  const dir = join(__dirname, '..', '..', 'scripts', 'templates')
  it('template-impor-paket.csv terbaca bersih', () => {
    const { products, issues } = buildPlan(readSheet('t.csv', new Uint8Array(readFileSync(join(dir, 'template-impor-paket.csv')))))
    expect(issues).toEqual([])
    expect(products.map((p) => [p.sku, p.paket?.map((i) => `${i.sku}×${i.quantity}`).join(' + ')])).toEqual([
      ['PKT-SELADA-STARTER', 'BNH-001×2 + PPK-010-250×1'],
      ['PKT-NPK-HEMAT', 'PPK-010-500×3'],
      ['PKT-KEBUN-LENGKAP', 'BNH-001×1 + PPK-010-1000×1 + PPK-010-250×2'],
    ])
  })
  it('template-isi-paket-saja.csv terbaca bersih', () => {
    const { groups, issues } = buildIsiPaketPlan(readSheet('t.csv', new Uint8Array(readFileSync(join(dir, 'template-isi-paket-saja.csv')))))
    expect(issues).toEqual([])
    expect(groups.map((g) => g.sku)).toEqual(['NT-NPK10-1KG+NT-MIRACLE-130', 'PKT-NPK-HEMAT'])
  })
})

describe('buildIsiPaketPlan — baris contoh & belum diisi', () => {
  it('melewati CONTOH-… dan SKU paket tanpa isi, memproses yang terisi', () => {
    const plan = buildIsiPaketPlan([
      ['sku_produk', 'nama_produk', 'sku_isi', 'jumlah_isi'],
      ['CONTOH-PKT-A', 'Contoh', 'NT-GUANO-100', '2'],
      ['CONTOH-PKT-A', '', 'NT-MIRACLE-130', '1'],
      ['PKT-KOSONG', 'Belum diisi', '', ''],
      ['PKT-ISI', 'Terisi', 'NT-GUANO-100', '3'],
    ])
    expect(plan.issues).toEqual([])
    expect(plan.skipped).toEqual({ contoh: 2, belumDiisi: ['PKT-KOSONG'] })
    expect(plan.groups.map((g) => g.sku)).toEqual(['PKT-ISI'])
  })
})
