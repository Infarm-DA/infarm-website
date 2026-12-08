// tests/unit/product-import.test.ts
// Impor produk massal (scripts/import-produk.ts). Yang mahal kalau salah: produk masuk toko dengan
// harga/berat/kategori keliru, varian tertempel ke produk yang salah, SKU ganda, atau foto produk A
// tampil di produk B — semuanya langsung dilihat pembeli.

import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  buildPlan,
  hasRealPhoto,
  IMPORT_COLUMNS,
  matchPhotos,
  parsePhotoName,
  parseWholeNumber,
  PLACEHOLDER_IMAGE,
  planPhotoUpdates,
  skuMatchesAny,
  resolveCategory,
} from '@/lib/product-import/plan'
import { parseCsv, parseXlsx, readSheet } from '@/lib/product-import/sheet-reader'

const HEADER = [...IMPORT_COLUMNS]
const DESC = 'Benih selada keriting impor, daya tumbuh tinggi, cocok hidroponik.'

// Satu baris data mengikuti urutan IMPORT_COLUMNS.
function row(v: Partial<Record<(typeof IMPORT_COLUMNS)[number], string>>): string[] {
  return HEADER.map((c) => v[c] ?? '')
}

const simple = row({
  sku_produk: 'BNH-001',
  nama_produk: 'Benih Selada Keriting',
  kategori: 'Benih BCA',
  deskripsi: DESC,
  berat_gram: '50',
  harga_jual: 'Rp 15.000',
})

describe('parseWholeNumber', () => {
  it('menerima format rupiah umum', () => {
    expect(parseWholeNumber('Rp 25.000')).toBe(25000)
    expect(parseWholeNumber('25,000')).toBe(25000)
    expect(parseWholeNumber('25000')).toBe(25000)
    expect(parseWholeNumber('Rp1.250.000')).toBe(1250000)
  })
  it('menolak pecahan dan teks', () => {
    expect(parseWholeNumber('25,5')).toBeNull()
    expect(parseWholeNumber('dua puluh')).toBeNull()
    expect(parseWholeNumber('')).toBeNull()
  })
})

describe('resolveCategory', () => {
  it('menerima slug maupun label, tanpa peduli huruf besar', () => {
    expect(resolveCategory('benih-bca')).toBe('benih-bca')
    expect(resolveCategory('GARDENTOOLS')).toBe('garden-tools')
    expect(resolveCategory('Garden Tools')).toBe('garden-tools')
    expect(resolveCategory('BENIH BCA')).toBe('benih-bca')
    // Label lama dari spreadsheet sebelum PR #111 dipetakan seperti migration-nya.
    expect(resolveCategory('Benih Premium')).toBe('benih-bca')
    expect(resolveCategory('Pupuk Nutrisi')).toBe('fertilizer')
    expect(resolveCategory('Pot Polybag')).toBe('pot')
    expect(resolveCategory('Media Tanam')).toBe('media-tanam')
    expect(resolveCategory('POT')).toBe('pot')
    expect(resolveCategory('Bibit')).toBeNull()
  })

  it('menerima nama tampilan baru (3 Des 2026) DAN nama sebelumnya dari spreadsheet lama', () => {
    expect(resolveCategory('Paket Berkebun')).toBe('paket')
    expect(resolveCategory('Nutrisi')).toBe('fertilizer')
    expect(resolveCategory('Alat Berkebun')).toBe('garden-tools')
    expect(resolveCategory('Planter Bag')).toBe('bag')
    expect(resolveCategory('Pot Tanaman')).toBe('pot')
    // Nama sebelum 3 Des tetap dikenali lewat slug-nya
    expect(resolveCategory('Fertilizer')).toBe('fertilizer')
    expect(resolveCategory('Bag')).toBe('bag')
    expect(resolveCategory('Paket')).toBe('paket')
    expect(resolveCategory('Benih BCA')).toBe('benih-bca')
  })
})

describe('buildPlan', () => {
  it('produk tanpa varian', () => {
    const { products, issues } = buildPlan([HEADER, simple])
    expect(issues).toEqual([])
    expect(products).toHaveLength(1)
    expect(products[0]).toMatchObject({
      sku: 'BNH-001',
      category: 'benih-bca',
      price: 15000,
      berat: 50,
      minOrderQty: 1,
      variants: [],
    })
  })

  it('produk bervarian: baris dikelompokkan per sku_produk, harga = varian utama', () => {
    const rows = [
      HEADER,
      row({
        sku_produk: 'PPK-010',
        nama_produk: 'Pupuk NPK Mutiara',
        kategori: 'fertilizer',
        deskripsi: 'Pupuk NPK 16-16-16 untuk pertumbuhan daun dan buah yang seimbang.',
        berat_gram: '250',
        harga_coret: '30000',
        nama_varian: '250 gram',
        sku_varian: 'PPK-010-250',
        harga_jual: '12000',
      }),
      row({ sku_produk: 'PPK-010', nama_varian: '500 gram', sku_varian: 'ppk-010-500', harga_jual: '20000', varian_utama: 'ya' }),
    ]
    const { products, issues } = buildPlan(rows)
    expect(issues).toEqual([])
    expect(products[0].variants).toEqual([
      { name: '250 gram', sku: 'PPK-010-250', price: 12000, isDefault: false },
      { name: '500 gram', sku: 'PPK-010-500', price: 20000, isDefault: true },
    ])
    expect(products[0].price).toBe(20000)
    expect(products[0].originalPrice).toBe(30000)
    expect(products[0].rows).toEqual([2, 3])
  })

  it('tanpa varian_utama → varian pertama jadi utama', () => {
    const rows = [
      HEADER,
      row({ ...Object.fromEntries(HEADER.map((c, i) => [c, simple[i]])), nama_varian: 'Kecil', sku_varian: 'BNH-001-K', harga_jual: '10000' }),
      row({ sku_produk: 'BNH-001', nama_varian: 'Besar', sku_varian: 'BNH-001-B', harga_jual: '18000' }),
    ]
    const { products } = buildPlan(rows)
    expect(products[0].variants.map((v) => v.isDefault)).toEqual([true, false])
    expect(products[0].price).toBe(10000)
  })

  it('data produk yang berbeda antar baris varian → kesalahan, produk tidak masuk rencana', () => {
    const rows = [
      HEADER,
      row({ ...Object.fromEntries(HEADER.map((c, i) => [c, simple[i]])), nama_varian: 'A', sku_varian: 'BNH-001-A' }),
      row({ sku_produk: 'BNH-001', berat_gram: '500', nama_varian: 'B', sku_varian: 'BNH-001-B', harga_jual: '9000' }),
    ]
    const { products, issues } = buildPlan(rows)
    expect(products).toHaveLength(0)
    expect(issues[0]).toMatchObject({ row: 3, sku: 'BNH-001' })
    expect(issues[0].message).toContain('berat_gram')
  })

  it('SKU ganda (produk vs varian) di dalam berkas → kesalahan', () => {
    const rows = [
      HEADER,
      simple,
      row({ ...Object.fromEntries(HEADER.map((c, i) => [c, simple[i]])), sku_produk: 'BNH-002', nama_varian: 'X', sku_varian: 'BNH-001' }),
    ]
    const { issues } = buildPlan(rows)
    expect(issues.some((i) => i.message.includes('SKU BNH-001 sudah dipakai di baris 2'))).toBe(true)
  })

  it('aturan OMS ikut berlaku: kategori, berat, deskripsi, harga coret', () => {
    const bad = row({
      sku_produk: 'BNH-003',
      nama_produk: 'Benih Tomat',
      kategori: 'Bibit',
      deskripsi: 'pendek',
      berat_gram: '',
      harga_jual: '20000',
      harga_coret: '15000',
    })
    const { products, issues } = buildPlan([HEADER, bad])
    expect(products).toHaveLength(0)
    const text = issues.map((i) => i.message).join(' | ')
    expect(text).toContain('Kategori "Bibit" tidak dikenal')
    expect(text).toContain('Deskripsi terlalu singkat')
    expect(text).toContain('Berat (gram) wajib diisi')
    expect(text).toContain('Harga asli harus lebih besar dari harga jual')
  })

  it('kolom wajib hilang dari baris judul → berhenti di judul', () => {
    const { products, issues } = buildPlan([['sku_produk', 'nama_produk'], ['A', 'B']])
    expect(products).toEqual([])
    expect(issues.map((i) => i.message)).toContain('Kolom wajib "kategori" tidak ada di baris judul.')
  })

  it('judul boleh berspasi / huruf besar, baris kosong dilewati', () => {
    const header = HEADER.map((h) => h.replace('_', ' ').toUpperCase())
    const { products, issues } = buildPlan([header, HEADER.map(() => ''), simple])
    expect(issues).toEqual([])
    expect(products[0].rows).toEqual([3])
  })
})

describe('matchPhotos', () => {
  it('SKU.jpg = utama, SKU_n = galeri berurutan, huruf besar/kecil diabaikan', () => {
    const files = ['bnh-001_3.png', 'BNH-001.JPG', 'BNH-001_2.webp', 'desktop.ini', 'produk.xlsx'].map((name) => ({ name }))
    const m = matchPhotos(files, ['BNH-001'])
    expect(m.issues).toEqual([])
    expect(m.bySku.get('BNH-001')).toEqual(['BNH-001.JPG', 'BNH-001_2.webp', 'bnh-001_3.png'])
  })

  it('SKU bertanda hubung tidak rancu dengan nomor galeri', () => {
    const m = matchPhotos([{ name: 'BNH-001-2.jpg' }, { name: 'BNH-001.jpg' }], ['BNH-001', 'BNH-001-2'])
    expect(m.bySku.get('BNH-001')).toEqual(['BNH-001.jpg'])
    expect(m.bySku.get('BNH-001-2')).toEqual(['BNH-001-2.jpg'])
  })

  it('tanpa foto → catatan (bukan kesalahan, produk tetap masuk); foto yatim → dilaporkan; tanpa foto utama → catatan', () => {
    const m = matchPhotos([{ name: 'PPK-010_2.jpg' }, { name: 'LAIN.jpg' }], ['BNH-001', 'PPK-010'])
    expect(m.issues).toEqual([])
    expect(m.unmatched).toEqual(['LAIN.jpg'])
    expect(m.warnings.find((w) => w.sku === 'BNH-001')?.message).toContain('logo Infarm')
    expect(m.warnings.find((w) => w.sku === 'PPK-010')?.message).toContain('PPK-010_2.jpg dipakai sebagai foto utama')
    expect(m.bySku.has('BNH-001')).toBe(false)
    expect(m.bySku.get('PPK-010')).toEqual(['PPK-010_2.jpg'])
  })

  it('reportMissing: false (mode --foto-saja) → SKU tanpa foto tidak dicatat', () => {
    const m = matchPhotos([{ name: 'BNH-001.jpg' }], ['BNH-001', 'PPK-010', 'LAIN-1'], { reportMissing: false })
    expect(m.warnings).toEqual([])
    expect([...m.bySku.keys()]).toEqual(['BNH-001'])
  })

  it('dua foto berurutan sama (jpg & png) → kesalahan', () => {
    const m = matchPhotos([{ name: 'BNH-001.jpg' }, { name: 'BNH-001.png' }], ['BNH-001'])
    expect(m.issues[0].message).toContain('Dua foto untuk urutan 1')
  })

  it('folder per SKU (struktur Drive tim sales): "SKU - Slide N" & "SKU SN", angka diurutkan sebagai angka', () => {
    const files = [
      { name: 'BCA-BNCS-SLIMBEEN - Slide 2.png', folder: 'BCA-BNCS-SLIMBEEN', id: 'z/BCA-BNCS-SLIMBEEN/2' },
      { name: 'BCA-BNCS-SLIMBEEN - Slide 1.png', folder: 'BCA-BNCS-SLIMBEEN', id: 'z/BCA-BNCS-SLIMBEEN/1' },
      { name: 'BNH-TRG-RINGBRINJAL S10.png', folder: 'BNH-TRG-RINGBRINJAL', id: 'b10' },
      { name: 'BNH-TRG-RINGBRINJAL S2.png', folder: 'BNH-TRG-RINGBRINJAL', id: 'b2' },
      { name: 'BNH-TRG-RINGBRINJAL S1.png', folder: 'BNH-TRG-RINGBRINJAL', id: 'b1' },
    ]
    const m = matchPhotos(files, ['BCA-BNCS-SLIMBEEN', 'BNH-TRG-RINGBRINJAL'])
    expect(m.issues).toEqual([])
    expect(m.bySku.get('BCA-BNCS-SLIMBEEN')).toEqual(['z/BCA-BNCS-SLIMBEEN/1', 'z/BCA-BNCS-SLIMBEEN/2'])
    expect(m.bySku.get('BNH-TRG-RINGBRINJAL')).toEqual(['b1', 'b2', 'b10'])
  })

  it('berkas langsung di folder induk (bukan folder SKU) → SKU dari nama berkas', () => {
    const m = matchPhotos([{ name: 'BNH-TRG-RINGBRINJAL S1.png', folder: '[BENIH BCA INFARM]' }], ['BNH-TRG-RINGBRINJAL'])
    expect(m.bySku.get('BNH-TRG-RINGBRINJAL')).toEqual(['BNH-TRG-RINGBRINJAL S1.png'])
  })

  it('nama berkas tanpa SKU ("Slide 3.png") ikut folder SKU-nya', () => {
    const m = matchPhotos([{ name: 'Slide 3.png', folder: 'BCA-MLN-SUNMELO' }, { name: 'S1.png', folder: 'BCA-MLN-SUNMELO' }], ['BCA-MLN-SUNMELO'])
    expect(m.bySku.get('BCA-MLN-SUNMELO')).toEqual(['S1.png', 'Slide 3.png'])
  })

  it('foto ber-SKU lain di folder SKU → kesalahan, tidak dipasang ke produk mana pun', () => {
    const m = matchPhotos(
      [{ name: 'BCA-MLN-RINGMELO S1.png', folder: 'BCA-MLN-SUNMELO' }],
      ['BCA-MLN-SUNMELO', 'BCA-MLN-RINGMELO'],
    )
    expect(m.issues[0]).toMatchObject({ sku: 'BCA-MLN-SUNMELO' })
    expect(m.issues[0].message).toContain('Pindahkan ke folder yang benar')
    expect(m.bySku.size).toBe(0)
  })

  it('lebih dari 12 slide → 12 pertama dipasang, sisanya dicatat (bukan kesalahan)', () => {
    const files = Array.from({ length: 14 }, (_, i) => ({ name: `BNH-TRG-RINGBRINJAL S${i + 1}.png`, folder: 'BNH-TRG-RINGBRINJAL' }))
    const m = matchPhotos(files, ['BNH-TRG-RINGBRINJAL'])
    expect(m.issues).toEqual([])
    expect(m.bySku.get('BNH-TRG-RINGBRINJAL')).toHaveLength(12)
    expect(m.overflow).toEqual([
      {
        sku: 'BNH-TRG-RINGBRINJAL',
        kept: Array.from({ length: 12 }, (_, i) => `BNH-TRG-RINGBRINJAL/BNH-TRG-RINGBRINJAL S${i + 1}.png`),
        dropped: ['BNH-TRG-RINGBRINJAL/BNH-TRG-RINGBRINJAL S13.png', 'BNH-TRG-RINGBRINJAL/BNH-TRG-RINGBRINJAL S14.png'],
      },
    ])
  })
})

describe('skuMatchesAny (--kecuali)', () => {
  it('pola * dan SKU persis, tanpa peduli huruf besar', () => {
    const pola = ['NT-POC-*', 'pkt-poc*', 'BNH-001']
    expect(skuMatchesAny('NT-POC-BUAH1L', pola)).toBe(true)
    expect(skuMatchesAny('PKT-POCCABAI100-EXPERT100', pola)).toBe(true)
    expect(skuMatchesAny('BNH-001', pola)).toBe(true)
    expect(skuMatchesAny('BNH-0012', pola)).toBe(false)
    expect(skuMatchesAny('BCA-TMT-ROSMATO', pola)).toBe(false)
    expect(skuMatchesAny('NT-POC-X', [])).toBe(false)
  })
})

describe('salinan "(1)" dari Drive', () => {
  it('parsePhotoName membuang akhiran (n) dan menandainya salinan', () => {
    expect(parsePhotoName('BCA-TMN-BABYCUKE S8(1).png')).toEqual({ sku: 'BCA-TMN-BABYCUKE', order: 8, copy: true })
    expect(parsePhotoName('BCA-X - Slide 2 (3).png')).toEqual({ sku: 'BCA-X', order: 2, copy: true })
  })

  it('salinan dilewati bila aslinya ada (urutan berkas apa pun); salinan tanpa asli tetap dipakai', () => {
    const f = (name: string) => ({ name, folder: 'BCA-TMN-BABYCUKE' })
    const a = matchPhotos([f('BCA-TMN-BABYCUKE S8(1).png'), f('BCA-TMN-BABYCUKE S8.png'), f('BCA-TMN-BABYCUKE S1.png')], ['BCA-TMN-BABYCUKE'])
    const b = matchPhotos([f('BCA-TMN-BABYCUKE S8.png'), f('BCA-TMN-BABYCUKE S8(1).png'), f('BCA-TMN-BABYCUKE S1.png')], ['BCA-TMN-BABYCUKE'])
    for (const m of [a, b]) {
      expect(m.issues).toEqual([])
      expect(m.bySku.get('BCA-TMN-BABYCUKE')).toEqual(['BCA-TMN-BABYCUKE S1.png', 'BCA-TMN-BABYCUKE S8.png'])
      expect(m.warnings[0].message).toContain('S8(1).png dilewati')
    }
    const c = matchPhotos([f('BCA-TMN-BABYCUKE S3(1).png')], ['BCA-TMN-BABYCUKE'])
    expect(c.bySku.get('BCA-TMN-BABYCUKE')).toEqual(['BCA-TMN-BABYCUKE S3(1).png'])
  })
})

describe('parsePhotoName', () => {
  it.each([
    ['BCA-BNCS-SLIMBEEN - Slide 1.png', 'BCA-BNCS-SLIMBEEN', 1],
    ['bca-bncs-slimbeen - slide 12.PNG', 'BCA-BNCS-SLIMBEEN', 12],
    ['BCA-BNCS-SLIMBEEN Slide3.png', 'BCA-BNCS-SLIMBEEN', 3],
    ['BNH-TRG-RINGBRINJAL S10.png', 'BNH-TRG-RINGBRINJAL', 10],
    ['BNH-TRG-RINGBRINJAL  s 2.png', 'BNH-TRG-RINGBRINJAL', 2],
    ['BNH-001_2.jpg', 'BNH-001', 2],
    ['BNH-001.jpg', 'BNH-001', 1],
    ['ABC-S1.jpg', 'ABC-S1', 1], // SKU berakhiran -S1, bukan slide 1
    ['Slide 4.png', '', 4],
    ['S5.png', '', 5],
    ['6.png', '', 6],
  ])('%s → %s urutan %i', (name, sku, order) => {
    expect(parsePhotoName(name)).toEqual({ sku, order, copy: false })
  })
})

describe('planPhotoUpdates (mode --foto-saja)', () => {
  const db = [
    { id: 'a', sku: 'BNH-001', image_url: PLACEHOLDER_IMAGE, images: [] },
    { id: 'b', sku: 'PPK-010', image_url: 'https://x.supabase.co/storage/v1/object/public/product-images/products/1.webp', images: ['https://x/1.webp'] },
    { id: 'c', sku: 'LAMA-1', image_url: 'https://x/lama.webp', images: null },
  ]
  const bySku = new Map([
    ['BNH-001', ['BNH-001.jpg', 'BNH-001_2.jpg']],
    ['PPK-010', ['PPK-010.jpg']],
    ['LAMA-1', ['LAMA-1.jpg']],
  ])

  it('produk berlogo Infarm diberi foto; yang sudah berfoto dilewati', () => {
    const { updates, skipped } = planPhotoUpdates(bySku, db, false)
    expect(updates).toEqual([{ id: 'a', sku: 'BNH-001', files: ['BNH-001.jpg', 'BNH-001_2.jpg'], replacing: false }])
    expect(skipped.map((s) => s.sku)).toEqual(['PPK-010', 'LAMA-1'])
    expect(skipped[0].message).toContain('--timpa')
  })

  it('--timpa → foto lama ikut diganti', () => {
    const { updates, skipped } = planPhotoUpdates(bySku, db, true)
    expect(updates.map((u) => [u.sku, u.replacing])).toEqual([
      ['BNH-001', false],
      ['PPK-010', true],
      ['LAMA-1', true],
    ])
    expect(skipped).toEqual([])
  })

  it('--timpa=SKU → hanya SKU itu yang diganti', () => {
    const { updates, skipped } = planPhotoUpdates(bySku, db, new Set(['PPK-010']))
    expect(updates.map((u) => u.sku)).toEqual(['BNH-001', 'PPK-010'])
    expect(skipped.map((s) => s.sku)).toEqual(['LAMA-1'])
    expect(skipped[0].message).toContain('--timpa=LAMA-1')
  })

  it('hasRealPhoto: logo Infarm / kosong = belum berfoto', () => {
    expect(hasRealPhoto({ image_url: PLACEHOLDER_IMAGE, images: [] })).toBe(false)
    expect(hasRealPhoto({ image_url: null, images: null })).toBe(false)
    expect(hasRealPhoto({ image_url: '  ', images: [] })).toBe(false)
    expect(hasRealPhoto({ image_url: 'https://x/a.webp', images: [] })).toBe(true)
    expect(hasRealPhoto({ image_url: PLACEHOLDER_IMAGE, images: ['https://x/a.webp'] })).toBe(true)
  })
})

describe('parseCsv', () => {
  it('koma, kutip, koma & baris baru di dalam kutip, BOM', () => {
    const rows = parseCsv('﻿a,b\r\n"x, y","baris1\nbaris2"\r\n"kutip ""ganda""",z')
    expect(rows).toEqual([
      ['a', 'b'],
      ['x, y', 'baris1\nbaris2'],
      ['kutip "ganda"', 'z'],
    ])
  })

  it('titik koma (Excel berlokal Indonesia)', () => {
    expect(parseCsv('a;b\n"Rp 15.000";2')).toEqual([
      ['a', 'b'],
      ['Rp 15.000', '2'],
    ])
  })
})

describe('parseXlsx', () => {
  // .xlsx minimal seperti hasil unduhan Google Drive: shared strings + inline string + angka.
  function makeXlsx(sheetXml: string, shared: string[]): Uint8Array {
    return zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Produk" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
      'xl/sharedStrings.xml': strToU8(`<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`),
      'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheetXml}</sheetData></worksheet>`),
    })
  }

  it('membaca teks bersama, teks inline, angka, entitas XML, dan sel yang dilewati', () => {
    const xml =
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>Pot &amp; Polybag</t></is></c><c r="B3"><v>15000</v></c></row>'
    const rows = parseXlsx(makeXlsx(xml, ['sku_produk', 'harga_jual']))
    expect(rows).toEqual([['sku_produk', '', 'harga_jual'], [], ['Pot & Polybag', '15000']])
  })

  it('readSheet memilih parser dari ekstensi', () => {
    expect(readSheet('produk.CSV', strToU8('a,b'))).toEqual([['a', 'b']])
    expect(() => readSheet('produk.ods', new Uint8Array())).toThrow('tidak didukung')
  })
})

// Kolom opsional kena_ppn (masukan tim FAT 26 Nov 2026) — hanya untuk ekspor, harga tak berubah.
describe('buildPlan — kolom kena_ppn', () => {
  it('"ya" → kenaPpn; kosong atau "tidak" → tidak kena', () => {
    const { products, issues } = buildPlan([
      HEADER,
      row({ ...Object.fromEntries(HEADER.map((c, i) => [c, simple[i]])), kena_ppn: 'Ya' }),
      row({ ...Object.fromEntries(HEADER.map((c, i) => [c, simple[i]])), sku_produk: 'BNH-002', kena_ppn: 'tidak' }),
      row({ ...Object.fromEntries(HEADER.map((c, i) => [c, simple[i]])), sku_produk: 'BNH-003' }),
    ])
    expect(issues).toEqual([])
    expect(products.map((p) => [p.sku, p.kenaPpn ?? false])).toEqual([
      ['BNH-001', true],
      ['BNH-002', false],
      ['BNH-003', false],
    ])
  })

  it('isi selain ya/tidak DITOLAK, bukan dianggap tidak', () => {
    const { products, issues } = buildPlan([
      HEADER,
      row({ ...Object.fromEntries(HEADER.map((c, i) => [c, simple[i]])), kena_ppn: '11%' }),
    ])
    expect(products).toHaveLength(0)
    expect(issues[0]?.message).toContain('kena_ppn')
  })
})
