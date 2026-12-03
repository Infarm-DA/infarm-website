// tests/unit/khusus-paket.test.ts
// Status produk "Khusus Isi Paket" (products.khusus_paket, 3 Nov 2026): tak tampil & tak dijual satuan
// di toko, tapi stok & berat tetap dihitung untuk paket — BEDA dengan arsip (arsip = stok 0 di paket).

import { describe, expect, it } from 'vitest'
import { bisaDibeliSatuan, syaratTayangSatuan, tampilDiToko } from '@/lib/khusus-paket'
import { toCatalogItems } from '@/lib/catalog-items'
import { deriveBundleStock, hitungHematPaket, susunIsiPaket } from '@/lib/paket'
import { IMPORT_COLUMNS, KATEGORI_KHUSUS_BAWAAN, buildPlan, categoryFromSku } from '@/lib/product-import/plan'
import type { StoredProduct } from '@/types/product'

function produk(over: Partial<StoredProduct> = {}): StoredProduct {
  return {
    id: 'p1',
    name: 'Baskom Abu Hidroponik',
    originalPrice: 0,
    promoPrice: 0,
    imageUrl: '/images/product-placeholder.png',
    images: [],
    category: 'hidroponik',
    sku: 'POT-BASKOM-ABU',
    stock: 12,
    createdAt: '2026-11-03T00:00:00.000Z',
    minOrderQty: 1,
    berat: 350,
    ...over,
  }
}

describe('visibilitas toko', () => {
  it('produk biasa tampil & bisa dibeli; arsip dan khusus isi paket tidak', () => {
    expect(tampilDiToko(produk())).toBe(true)
    expect(tampilDiToko(produk({ archived: true }))).toBe(false)
    expect(tampilDiToko(produk({ khususPaket: true }))).toBe(false)
    expect(bisaDibeliSatuan(produk({ khususPaket: true }))).toBe(false)
  })

  it('katalog tidak memuat produk khusus isi paket', () => {
    const items = toCatalogItems([produk({ id: 'a' }), produk({ id: 'b', khususPaket: true }), produk({ id: 'c', archived: true })])
    expect(items.map((p) => p.id)).toEqual(['a'])
  })
})

describe('stok paket — khusus isi paket tetap dihitung (bukan arsip)', () => {
  // Pemanggil (applyEffectiveStock) menolkan HANYA komponen arsip; status khusus tak dibaca di sana.
  const stokEfektif = (p: StoredProduct) => (p.archived ? 0 : p.stock)

  it('isi khusus berstok 12, jumlah 6 → paket bisa 2', () => {
    const isi = produk({ khususPaket: true, stock: 12 })
    expect(deriveBundleStock([{ productId: isi.id, quantity: 6 }], () => stokEfektif(isi)).stock).toBe(2)
  })

  it('isi yang DIARSIPKAN tetap menghentikan paket (perilaku arsip tak berubah)', () => {
    const isi = produk({ archived: true, stock: 12 })
    expect(deriveBundleStock([{ productId: isi.id, quantity: 6 }], () => stokEfektif(isi)).stock).toBe(0)
  })
})

describe('halaman paket — isi khusus tanpa tautan & tanpa label hemat menyesatkan', () => {
  const lookup = {
    biasa: { name: 'POC Sayur', imageUrl: '', price: 25_000, archived: false },
    khusus: { name: 'Baskom Abu', imageUrl: '', price: 0, archived: false, khususPaket: true },
    khususBerharga: { name: 'Netpot', imageUrl: '', price: 1_000, archived: false, khususPaket: true },
  } as const
  const susun = (ids: (keyof typeof lookup)[]) =>
    susunIsiPaket(
      ids.map((id) => ({ productId: id, quantity: 1 })),
      (id) => lookup[id as keyof typeof lookup],
      () => undefined,
    )

  it('nama isi khusus tetap tampil, tapi tidak bisa diklik', () => {
    const [biasa, khusus] = susun(['biasa', 'khusus'])
    expect(biasa.linkable).toBe(true)
    expect(khusus.linkable).toBe(false)
    expect(khusus.name).toBe('Baskom Abu')
  })

  it('ada isi tanpa harga → label Hemat disembunyikan', () => {
    expect(hitungHematPaket(susun(['biasa', 'khusus']), 20_000)).toBeNull()
  })

  it('isi khusus yang SUDAH berharga ikut dihitung hemat', () => {
    expect(hitungHematPaket(susun(['biasa', 'khususBerharga']), 20_000)).toEqual({ totalSatuan: 26_000, hemat: 6_000 })
  })
})

describe('syarat tayang saat centang khusus isi paket dilepas', () => {
  it('produk hasil impor (SKU + berat saja) belum boleh tayang — semua yang kurang disebutkan', () => {
    const kurang = syaratTayangSatuan({ name: 'POT-BASKOM-ABU', promoPrice: 0, berat: 350 })
    expect(kurang.some((k) => k.startsWith('Harga jual'))).toBe(true)
    expect(kurang.some((k) => k.startsWith('Deskripsi'))).toBe(true)
    expect(kurang.some((k) => k.startsWith('Berat'))).toBe(false)
  })

  it('lengkap → boleh tayang', () => {
    expect(
      syaratTayangSatuan({
        name: 'Baskom Abu Hidroponik',
        promoPrice: 15_000,
        description: 'Baskom plastik abu-abu untuk wadah nutrisi hidroponik rakit apung.',
        berat: 350,
      }),
    ).toEqual([])
  })
})

describe('impor massal — kolom khusus_paket', () => {
  const header = ['sku_produk', 'berat_gram', 'khusus_paket', 'nama_produk', 'kategori', 'harga_jual', 'deskripsi']

  it('cukup SKU + berat: nama = SKU, kategori dari awalan, harga 0', () => {
    const { products, issues } = buildPlan([header, ['POT-BASKOM-ABU', '350', 'ya', '', '', '', '']])
    expect(issues).toEqual([])
    expect(products[0]).toMatchObject({
      sku: 'POT-BASKOM-ABU',
      name: 'POT-BASKOM-ABU',
      category: 'pot',
      price: 0,
      berat: 350,
      khususPaket: true,
    })
  })

  it('berat tetap wajib', () => {
    const { products, issues } = buildPlan([header, ['GT-SUNTIK-5', '', 'ya', '', '', '', '']])
    expect(products).toEqual([])
    expect(issues[0].message).toMatch(/Berat/)
  })

  it('awalan SKU tak dikenal & kategori kosong → kategori bawaan + catatan (bukan kesalahan)', () => {
    const { products, issues, notes } = buildPlan([header, ['TAKAR-500', '80', 'ya', '', '', '', '']])
    expect(issues).toEqual([])
    expect(products[0].category).toBe(KATEGORI_KHUSUS_BAWAAN)
    expect(notes[0].message).toMatch(/Kategori tak bisa ditebak/)
    // Kategori yang DIISI selalu menang atas tebakan/bawaan.
    expect(buildPlan([header, ['TAKAR-500', '80', 'ya', '', 'Hidroponik', '', '']]).products[0].category).toBe('hidroponik')
  })

  it('harga yang DIISI tetap divalidasi', () => {
    const { issues } = buildPlan([header, ['GT-SUNTIK-5', '15', 'ya', '', '', '50', '']])
    expect(issues[0].message).toMatch(/Harga minimal/)
  })

  it('baris biasa di berkas yang sama tetap butuh nama/harga/deskripsi', () => {
    const { products, issues } = buildPlan([header, ['GT-SUNTIK-5', '15', '', '', 'Garden Tools', '', '']])
    expect(products).toEqual([])
    expect(issues.length).toBeGreaterThan(0)
  })

  it('template lengkap (IMPORT_COLUMNS) tetap memuat khusus_paket sebagai kolom opsional', () => {
    expect(IMPORT_COLUMNS).toContain('khusus_paket')
  })

  it('kategori dari awalan SKU, angka jumlah di depan diabaikan', () => {
    expect(categoryFromSku('20POT-NETP-5CM')).toBe('pot')
    expect(categoryFromSku('ABMC-SAYUR-100')).toBe('hidroponik')
    expect(categoryFromSku('NT-MOLASE-500')).toBe('fertilizer')
    expect(categoryFromSku('TAKAR-500')).toBeNull()
  })
})
