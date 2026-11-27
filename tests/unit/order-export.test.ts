// tests/unit/order-export.test.ts
// Nama berkas ekspor CSV halaman Pesanan: selalu bertanggal, dan tanggalnya tanggal WIB — bukan UTC,
// yang di pagi hari WIB masih menunjuk hari kemarin.

import { describe, expect, it } from 'vitest'
import { ORDER_ITEM_EXPORT_HEADERS, orderExportFileName, orderItemExportRows } from '@/lib/order-export'
import type { Order } from '@/types/order'

// 14 Okt 2026 pukul 06.30 WIB = 13 Okt 2026 23.30 UTC.
const PAGI_WIB_14_OKT = Date.UTC(2026, 9, 13, 23, 30)

describe('orderExportFileName', () => {
  it('tanpa filter tanggal → tanggal ekspor WIB', () => {
    expect(orderExportFileName('', '', PAGI_WIB_14_OKT)).toBe('pesanan_20261014.csv')
  })

  it('dengan rentang → rentang yang diekspor', () => {
    expect(orderExportFileName('2026-10-01', '2026-10-14', PAGI_WIB_14_OKT)).toBe('pesanan_20261001-20261014.csv')
  })

  it('satu hari yang sama → satu tanggal saja', () => {
    expect(orderExportFileName('2026-10-12', '2026-10-12', PAGI_WIB_14_OKT)).toBe('pesanan_20261012.csv')
  })

  it('batas yang kosong: dari → "awal", sampai → tanggal ekspor', () => {
    expect(orderExportFileName('2026-10-01', '', PAGI_WIB_14_OKT)).toBe('pesanan_20261001-20261014.csv')
    expect(orderExportFileName('', '2026-10-10', PAGI_WIB_14_OKT)).toBe('pesanan_awal-20261010.csv')
  })
})

// === Isi CSV per produk ===

function order(partial: Partial<Order>): Order {
  return {
    orderId: 'INV-20261026-AAAA1111',
    date: '2026-10-26T07:55:00Z',
    items: [],
    status: 'Diproses',
    logistics: { courier: 'J&T' },
    ...partial,
  } as Order
}

const fmt = (iso: string) => `tgl:${iso}`
const gudang = () => 'Gudang Utama'

describe('orderItemExportRows', () => {
  it('satu baris per produk, invoice & status diulang, subtotal = harga × jumlah', () => {
    const rows = orderItemExportRows(
      [
        order({
          items: [
            { productId: 'p1', name: 'Nutrisi Akar', variantName: '100 ml', sku: 'NT-AKAR-100', quantity: 2, price: 18000 },
            { productId: 'p2', name: 'Cocoblock', sku: 'MT-COCOBLOCK-1KG', quantity: 1, price: 25000 },
          ],
        }),
      ],
      fmt,
      gudang,
    )
    expect(rows).toEqual([
      ['tgl:2026-10-26T07:55:00Z', 'INV-20261026-AAAA1111', 'Diproses', 'NT-AKAR-100', 'Nutrisi Akar - 100 ml', 2, 18000, 36000, '', 'Gudang Utama', 'J&T', 0, 'Tidak', 0, 0, 36000],
      ['tgl:2026-10-26T07:55:00Z', 'INV-20261026-AAAA1111', 'Diproses', 'MT-COCOBLOCK-1KG', 'Cocoblock', 1, 25000, 25000, '', 'Gudang Utama', 'J&T', 0, 'Tidak', 0, 0, 25000],
    ])
    expect(rows[0]).toHaveLength(ORDER_ITEM_EXPORT_HEADERS.length)
  })

  it('pesanan Dibatalkan tidak ikut', () => {
    const item = { productId: 'p1', name: 'A', sku: 'A', quantity: 1, price: 1 }
    const rows = orderItemExportRows(
      [order({ status: 'Dibatalkan', items: [item] }), order({ status: 'Menunggu Pembayaran', items: [item] })],
      fmt,
      gudang,
    )
    expect(rows.map((r) => r[2])).toEqual(['Menunggu Pembayaran'])
  })

  it('produk paket menuliskan isi per paket; hadiah promo ditandai', () => {
    const [paket, hadiah] = orderItemExportRows(
      [
        order({
          items: [
            {
              productId: 'pk',
              name: 'Paket Vitamin Akar',
              sku: 'PKT-VITAMIN-AKAR',
              quantity: 1,
              price: 45000,
              komponenPaket: [
                { productId: 'p1', quantity: 1 },
                { productId: 'p3', variantId: 'v9', quantity: 2 },
              ],
              komponenLabels: { 'p1::': { name: 'Nutrisi Akar', sku: 'NT-AKAR-100' }, 'p3::v9': { name: 'Tanpa SKU' } },
            },
            { productId: 'p2', name: 'Suntik', sku: 'GT-SUNTIK-10', quantity: 1, price: 0, isPromoItem: true },
          ],
        }),
      ],
      fmt,
      gudang,
    )
    expect(paket[8]).toBe('NT-AKAR-100 x1, Tanpa SKU x2')
    expect(hadiah[4]).toBe('Suntik (hadiah promo)')
    expect(hadiah[7]).toBe(0)
  })
})

// === Kolom PPN untuk tim FAT (26 Nov 2026) ===
// Harga di toko SUDAH termasuk PPN 11%. Lima kolom terakhir: Diskon Barang, Kena PPN, PPN,
// Diskon Pesanan, Grand Total. PPN = (subtotal ÷ 1,11) × 11%, per produk.
// Harga Satuan (kolom 7) = harga SEBELUM potongan paket, jadi Harga Satuan × Jumlah − Diskon Barang
// = Subtotal (kolom 8) — permintaan tim FAT 27 Nov 2026.
describe('orderItemExportRows — kolom PPN', () => {
  const ppnCols = (row: (string | number)[]) => row.slice(-5)

  it('diskon per produk (paket 10.000 dipotong 3.000) → PPN dari 7.000 = 694', () => {
    const [row] = orderItemExportRows(
      [
        order({
          items: [
            { productId: 'a', name: 'SKU A', sku: 'A', quantity: 1, price: 7000, hargaNormal: 10000, comboId: 'c1', kenaPpn: true },
          ],
        }),
      ],
      fmt,
      gudang,
    )
    expect(row.slice(5, 8)).toEqual([1, 10000, 7000]) // Jumlah, Harga Satuan (normal), Subtotal
    expect(ppnCols(row)).toEqual([3000, 'Ya', 694, 0, 7000])
  })

  it('diskon per pesanan: PPN tetap per produk dari harganya; diskon dibagi proporsional; tak kena PPN → 0', () => {
    const rows = orderItemExportRows(
      [
        order({
          discount: 5000,
          items: [
            { productId: 'a', name: 'A', sku: 'A', quantity: 1, price: 11000, kenaPpn: true },
            { productId: 'b', name: 'B', sku: 'B', quantity: 1, price: 11000 },
          ],
        }),
      ],
      fmt,
      gudang,
    )
    expect(ppnCols(rows[0])).toEqual([0, 'Ya', 1090, 2500, 8500])
    expect(ppnCols(rows[1])).toEqual([0, 'Tidak', 0, 2500, 8500])
  })

  it('harga coret biasa (bukan paket) bukan Diskon Barang; baris lama tanpa harga normal memakai harga dibayar', () => {
    const rows = orderItemExportRows(
      [
        order({
          items: [
            { productId: 'a', name: 'A', sku: 'A', quantity: 2, price: 5000, hargaNormal: 6000 },
            { productId: 'b', name: 'B', sku: 'B', quantity: 1, price: 4000 },
          ],
        }),
      ],
      fmt,
      gudang,
    )
    // Harga Satuan = harga dibayar (bukan 6.000), karena potongannya tak dicatat sebagai Diskon Barang.
    expect([rows[0][6], rows[0][7], ppnCols(rows[0])[0]]).toEqual([5000, 10000, 0])
    expect([rows[1][6], rows[1][7], ppnCols(rows[1])[0]]).toEqual([4000, 4000, 0])
  })

  it('combo lebih dari satu unit: Harga Satuan × Jumlah − Diskon Barang = Subtotal', () => {
    const [row] = orderItemExportRows(
      [
        order({
          items: [
            { productId: 'a', name: 'A', sku: 'A', quantity: 3, price: 8000, hargaNormal: 10000, comboId: 'c1', kenaPpn: true },
          ],
        }),
      ],
      fmt,
      gudang,
    )
    const [jumlah, hargaSatuan, subtotal] = row.slice(5, 8) as number[]
    const diskonBarang = ppnCols(row)[0] as number
    expect([hargaSatuan, subtotal, diskonBarang]).toEqual([10000, 24000, 6000])
    expect(hargaSatuan * jumlah - diskonBarang).toBe(subtotal)
  })
})

// Keputusan pemilik 27 Nov 2026: produk paket ber-SKU sendiri = produk satuan, bukan potongan paket.
describe('orderItemExportRows — produk paket ber-SKU sendiri', () => {
  it('Diskon Barang 0 walau isinya lebih mahal bila dibeli satuan', () => {
    const [row] = orderItemExportRows(
      [
        order({
          items: [
            {
              productId: 'pk',
              name: 'Paket 5 Benih',
              sku: 'INF-SM-010',
              quantity: 2,
              price: 9000,
              hargaNormal: 9000,
              komponenPaket: [
                { productId: 'b1', quantity: 3 },
                { productId: 'b2', quantity: 2 },
              ],
            },
          ],
        }),
      ],
      fmt,
      gudang,
    )
    expect(row.slice(6, 8)).toEqual([9000, 18000])
    expect(row.slice(-5)).toEqual([0, 'Tidak', 0, 0, 18000])
  })
})
