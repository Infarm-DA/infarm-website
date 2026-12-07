// tests/unit/product-url.test.ts
// Alamat halaman produk ber-nama (lib/product-url.ts).

import { describe, expect, it } from 'vitest'
import { PRODUCT_SLUG_MAX, productIdFromSegment, productPath, productSlug } from '@/lib/product-url'

const ID = '475abac2-0000-4000-8000-000000000001'

describe('productSlug', () => {
  it('simbol, koma, kurung, dan huruf non-ASCII dinormalisasi', () => {
    expect(productSlug('Benih Seledri Unggul, Daun Hijau (50 Biji)')).toBe('benih-seledri-unggul-daun-hijau-50-biji')
    expect(productSlug('  Café & Kébun!  ')).toBe('cafe-kebun')
    expect(productSlug('🌱 POC + NPK / 1:1')).toBe('poc-npk-1-1')
  })

  it('nama panjang dipotong di batas kata, tanpa tanda hubung di ujung', () => {
    const slug = productSlug('Bronsong Buah XXL 45 x 50 cm Infarm - Pembungkus Non Woven Pelindung Hama Melon')
    expect(slug).toBe('bronsong-buah-xxl-45-x-50-cm-infarm-pembungkus-non-woven')
    expect(slug.length).toBeLessThanOrEqual(PRODUCT_SLUG_MAX)
    expect(productSlug('a'.repeat(100))).toHaveLength(PRODUCT_SLUG_MAX)
    // Kata yang pas berakhir di batas tetap utuh
    expect(productSlug(`${'a'.repeat(30)} ${'b'.repeat(29)} ccc`)).toHaveLength(60)
  })

  it('awalan Infarm dibuang, Infarm di tengah dibiarkan', () => {
    expect(productSlug('INFARM - Benih Melon')).toBe('benih-melon')
    expect(productSlug('Infarm Infarm Pot')).toBe('pot')
    expect(productSlug('Pot Infarm Hitam')).toBe('pot-infarm-hitam')
    expect(productSlug('Infarmku Pot')).toBe('infarmku-pot')
    expect(productSlug('Infarm')).toBe('infarm')
  })

  it('kata berulang dibuang, ukuran tetap utuh', () => {
    expect(productSlug('INFARM - Benih Sayur Bayam Merah, Bibit Super Sayur Bayam Merah Manis')).toBe(
      'benih-sayur-bayam-merah-bibit-super-manis',
    )
    expect(productSlug('Pupuk Pupuk Cair')).toBe('pupuk-cair')
    expect(productSlug('Polybag 20 x 20 cm')).toBe('polybag-20-x-20-cm')
    expect(productSlug('Humat 100 gram 300 gram 500 gram')).toBe('humat-100-gram-300-gram-500-gram')
  })
})

describe('productPath', () => {
  it('nama + id', () => {
    expect(productPath(ID, 'Benih Melon')).toBe(`/produk/benih-melon-${ID}`)
  })

  it('nama tanpa huruf/angka atau id bukan UUID → id saja', () => {
    expect(productPath(ID, '***')).toBe(`/produk/${ID}`)
    expect(productPath('abc', 'Benih Melon')).toBe('/produk/abc')
  })
})

describe('productIdFromSegment', () => {
  it('mengambil UUID di ujung, apa pun namanya', () => {
    expect(productIdFromSegment(`benih-melon-${ID}`)).toBe(ID)
    expect(productIdFromSegment(`asal-ketik-${ID.toUpperCase()}`)).toBe(ID)
    expect(productIdFromSegment(ID)).toBe(ID)
  })

  it('tanpa UUID utuh di ujung → segmen apa adanya', () => {
    expect(productIdFromSegment('ngawur')).toBe('ngawur')
    expect(productIdFromSegment(`${ID}-ekor`)).toBe(`${ID}-ekor`)
    expect(productIdFromSegment(`x${ID}`)).toBe(`x${ID}`)
  })
})
