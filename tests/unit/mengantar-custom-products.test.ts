// tests/unit/mengantar-custom-products.test.ts
// customProducts (tabel produk di label resi) wajib cocok dengan quantity & weight pesanan, atau
// Mengantar menolak SELURUH booking — setelah uang pembeli masuk. Berat juga tak boleh melebihi
// berat yang dikutip ke pembeli, karena kilogram lebih ditagih ke saldo toko.

import { describe, expect, it } from 'vitest'
import {
  CUSTOM_PRODUCT_TEXT_MAX,
  PARCEL_CONTENT_MAX,
  buildCustomProducts,
  buildParcelDescription,
  sumCustomProductWeight,
} from '@/lib/mengantar-custom-products'
import { shippingWeightKg, type WeighableItem } from '@/lib/shipping-weight'

type Line = { name: string; sku?: string; variantName?: string; quantity: number; berat?: number | null }

// Membangun seperti buildParcel: target = berat yang dikutip ke pembeli.
function build(lines: Line[]) {
  return buildCustomProducts(lines, shippingWeightKg(lines as WeighableItem[]))
}

describe('buildCustomProducts', () => {
  it('satu baris per produk, quantity = Σ qty, berat apa adanya bila tak ada selisih', () => {
    const r = build([
      { name: 'Benih Cabai', variantName: '50 Biji', quantity: 2, berat: 500 },
      { name: 'Pupuk Organik', quantity: 1, berat: 1000 },
    ])
    expect(r).not.toBeNull()
    expect(r!.customProducts).toEqual([
      { name: 'Benih Cabai', variant: '50 Biji', qty: 2, weight: 0.5 },
      { name: 'Pupuk Organik', qty: 1, weight: 1 },
    ])
    expect(r!.quantity).toBe(3)
    expect(r!.weight).toBe(2)
    expect(r!.adjustedIndex).toBeNull()
  })

  it('label mencetak SKU bila ada (tanpa kolom varian); tanpa SKU jatuh ke nama + varian', () => {
    const r = build([
      { name: 'Benih Cabai', sku: 'BN-CABAI-50', variantName: '50 Biji', quantity: 2, berat: 500 },
      { name: 'Pupuk Organik', sku: '  ', quantity: 1, berat: 1000 },
      { name: 'Pot Hitam', variantName: '20 cm', quantity: 1, berat: 1000 },
    ])
    expect(r!.customProducts).toEqual([
      { name: 'BN-CABAI-50', qty: 2, weight: 0.5 },
      { name: 'Pupuk Organik', qty: 1, weight: 1 },
      { name: 'Pot Hitam', variant: '20 cm', qty: 1, weight: 1 },
    ])
  })

  it('weight yang dikirim = Σ qty × weight persis (syarat Mengantar)', () => {
    const cases: Line[][] = [
      [{ name: 'A', quantity: 3, berat: 100 }, { name: 'B', quantity: 7, berat: 133 }],
      [{ name: 'A', quantity: 10, berat: 333 }],
      [{ name: 'A', quantity: 3, berat: 434 }, { name: 'B', quantity: 1, berat: 1 }],
      [{ name: 'A', quantity: 13, berat: 100 }],
    ]
    for (const lines of cases) {
      const r = build(lines)
      expect(r).not.toBeNull()
      expect(r!.weight).toBe(sumCustomProductWeight(r!.customProducts))
    }
  })

  it('berat pesanan tak pernah melebihi berat yang dikutip, dan selisihnya < 1 g', () => {
    for (let gram = 1; gram <= 3000; gram += 7) {
      for (const qty of [1, 2, 3, 7]) {
        const lines: Line[] = [
          { name: 'A', quantity: qty, berat: gram },
          { name: 'B', quantity: 3, berat: 133 },
        ]
        const target = shippingWeightKg(lines as WeighableItem[])
        const r = buildCustomProducts(lines, target)
        expect(r, `gram=${gram} qty=${qty}`).not.toBeNull()
        expect(r!.weight).toBeLessThanOrEqual(target)
        expect(target - r!.weight).toBeLessThan(0.001)
        // Tarif Mengantar: kg ditagih = ceil(kg − 0,3), minimal 1 — harus sama dengan yang dikutip.
        const tagih = (kg: number) => Math.max(1, Math.ceil(kg - 0.3))
        expect(tagih(r!.weight)).toBe(tagih(target))
      }
    }
  })

  it('minimal 1 kg: selisihnya dititipkan ke baris ber-qty 1', () => {
    // 3 × 50 g = 0,15 kg; yang dikutip ke pembeli 1 kg.
    const r = build([
      { name: 'Benih', quantity: 3, berat: 50 },
      { name: 'Label', quantity: 1, berat: 10 },
    ])
    expect(r).not.toBeNull()
    expect(r!.adjustedIndex).toBe(1)
    expect(r!.customProducts[0].weight).toBe(0.05)
    expect(r!.weight).toBeCloseTo(1, 6)
    expect(r!.weight).toBeLessThanOrEqual(1)
  })

  it('tanpa baris ber-qty 1, selisih dibagi ke baris terberat', () => {
    const r = build([
      { name: 'Ringan', quantity: 2, berat: 10 },
      { name: 'Berat', quantity: 4, berat: 100 },
    ])
    expect(r).not.toBeNull()
    expect(r!.adjustedIndex).toBe(1)
    expect(r!.customProducts[0].weight).toBe(0.01)
  })

  it('selisih negatif yang tak muat di baris ber-qty 1 pindah ke baris lain', () => {
    // 3 × 434 g + 1 g = 1.303 g, dikutip 1,30 kg: selisih −3 g tak muat di baris 1 g.
    const r = build([
      { name: 'Pot', quantity: 3, berat: 434 },
      { name: 'Label', quantity: 1, berat: 1 },
    ])
    expect(r).not.toBeNull()
    expect(r!.adjustedIndex).toBe(0)
    expect(r!.customProducts[1].weight).toBe(0.001)
    expect(r!.weight).toBeLessThanOrEqual(1.3)
  })

  it('berat kosong memakai berat cadangan, sama dengan perhitungan ongkir', () => {
    const r = build([{ name: 'Lama', quantity: 2, berat: null }])
    expect(r!.customProducts[0].weight).toBe(1)
    expect(r!.weight).toBe(2)
  })

  it('melewati baris berjumlah tak valid, sama seperti totalWeightGram', () => {
    const r = build([
      { name: 'Sah', quantity: 2, berat: 600 },
      { name: 'Nol', quantity: 0, berat: 600 },
      { name: 'Minus', quantity: -1, berat: 600 },
    ])
    expect(r!.customProducts.map((p) => p.name)).toEqual(['Sah'])
    expect(r!.quantity).toBe(2)
  })

  it('memotong nama & varian yang terlalu panjang, dan memberi nama cadangan', () => {
    const r = build([
      { name: 'x'.repeat(250), variantName: 'y'.repeat(250), quantity: 1, berat: 1000 },
      { name: '   ', quantity: 1, berat: 1000 },
    ])
    expect(r!.customProducts[0].name).toHaveLength(CUSTOM_PRODUCT_TEXT_MAX)
    expect(r!.customProducts[0].variant).toHaveLength(CUSTOM_PRODUCT_TEXT_MAX)
    expect(r!.customProducts[1].name).toBe('Produk')
    expect(r!.customProducts[1]).not.toHaveProperty('variant')
  })

  it('tak pernah mengirim price (dokumentasi Mengantar bertentangan soal field itu)', () => {
    const r = build([{ name: 'A', quantity: 1, berat: 1000 }])
    expect(r!.customProducts[0]).not.toHaveProperty('price')
  })

  it('null bila tak ada baris sah atau target tak valid → booking jatuh ke bentuk lama', () => {
    expect(build([])).toBeNull()
    expect(build([{ name: 'A', quantity: 0, berat: 100 }])).toBeNull()
    expect(buildCustomProducts([{ name: 'A', quantity: 1, berat: 100 }], 0)).toBeNull()
    expect(buildCustomProducts([{ name: 'A', quantity: 1, berat: 100 }], Number.NaN)).toBeNull()
  })

  it('null bila target lebih kecil dari berat isi sampai baris penampung jadi ≤ 0', () => {
    expect(buildCustomProducts([{ name: 'A', quantity: 1, berat: 2000 }], 1)).not.toBeNull()
    // Target jauh di bawah berat sebenarnya untuk baris ber-qty 2 → berat per satuan negatif.
    expect(buildCustomProducts([{ name: 'A', quantity: 2, berat: 2000 }], 0.000001)).toBeNull()
  })
})

describe('buildParcelDescription (Deskripsi Paket di label)', () => {
  it('JumlahX SKU dipisah koma; tanpa SKU memakai nama', () => {
    expect(
      buildParcelDescription([
        { name: 'Pupuk Organik Cair Buah', sku: 'NT-POC-BUAH500', quantity: 1 },
        { name: 'Paket Perawatan Cabe', sku: 'NT-PKT-CABE', quantity: 2 },
        { name: 'Pot Hitam', sku: ' ', quantity: 3 },
      ]),
    ).toBe('1x NT-POC-BUAH500, 2x NT-PKT-CABE, 3x Pot Hitam')
  })

  it('kosong → Produk pertanian; panjang dipotong di batas', () => {
    expect(buildParcelDescription([])).toBe('Produk pertanian')
    const panjang = buildParcelDescription(
      Array.from({ length: 20 }, (_, i) => ({ name: 'x', sku: `SKU-PANJANG-${i}`, quantity: 1 })),
    )
    expect(panjang.length).toBe(PARCEL_CONTENT_MAX)
    expect(panjang.endsWith('…')).toBe(true)
  })
})
