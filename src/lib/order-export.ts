// src/lib/order-export.ts
// Nama berkas ekspor CSV halaman Pesanan OMS. Fungsi murni supaya bisa diuji tanpa browser.
//
// Selalu memuat tanggal (format ringkas YYYYMMDD, WIB) — keputusan pemilik 2026-10-14. Dulu nama
// berkas tanpa filter tanggal hanya "pesanan.csv", sehingga ekspor dari hari berbeda tertumpuk di
// folder Unduhan sebagai pesanan (1).csv, pesanan (2).csv, … dan tak bisa dibedakan.
//
//   tanpa filter tanggal  → pesanan_20261014.csv            (tanggal ekspor)
//   dengan filter tanggal → pesanan_20261001-20261014.csv   (rentang yang diekspor)
//
// Batas yang tak diisi: "dari" kosong → "awal", "sampai" kosong → tanggal ekspor.

import type { Order } from '@/types/order'
import { paketItemKey } from '@/lib/paket'
import { alokasikanDiskon, hitungPpn } from '@/lib/ppn'

// "2026-10-14" → "20261014"
function compact(isoDate: string): string {
  return isoDate.replace(/-/g, '')
}

// Tanggal hari ini di zona WIB, "YYYY-MM-DD" (sv-SE memang berformat ISO).
function todayWib(nowMs: number): string {
  return new Date(nowMs).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })
}

export function orderExportFileName(dari: string, sampai: string, nowMs: number = Date.now()): string {
  const today = compact(todayWib(nowMs))
  if (!dari && !sampai) return `pesanan_${today}.csv`
  const from = dari ? compact(dari) : 'awal'
  const to = sampai ? compact(sampai) : today
  return from === to ? `pesanan_${from}.csv` : `pesanan_${from}-${to}.csv`
}

// === Isi CSV: satu baris per produk dalam pesanan ===
//
// Keputusan pemilik 2026-10-27: format lama (satu baris per pesanan: total, kurir, resi, telepon)
// dibuang karena tak memuat isi pesanan. Sekarang satu baris = satu produk, supaya tim sales &
// gudang bisa langsung mem-pivot per SKU. Invoice & status tetap ada agar tiap baris bisa ditelusuri.
//
// Sengaja TANPA kolom tingkat pesanan (ongkir, diskon, total, resi): diulang di tiap baris item,
// angka itu terhitung dobel saat di-SUM. Pengecualian sejak 26 Nov 2026: diskon pesanan dibagi
// PROPORSIONAL ke baris produk (kolom Diskon Pesanan), jadi jumlahnya tetap persis = orders.diskon. Juga tanpa nama & telepon pembeli — tim tak butuh, dan
// berkas ekspor mudah berpindah tangan. Pesanan Dibatalkan tidak ikut sama sekali.

// Urutan kolom = template tim FAT (27 Nov 2026): keterangan di kiri, hitungan di kanan, disusun
// mengikuti rumusnya sehingga terbaca dari kiri ke kanan:
//   Qty × Harga Satuan − Diskon Barang = Subtotal → PPN dari Subtotal → Subtotal − Diskon Pesanan = Grand Total
// Aturan PPN di lib/ppn.ts.
export const ORDER_ITEM_EXPORT_HEADERS = [
  // === Keterangan ===
  'Tanggal',
  // No. Invoice = nomor pembukuan FAT (orders.nomor_invoice_fat, SI.WEB.…, berurutan, diberi saat
  // Lunas; kosong untuk pesanan yang belum dibayar). No. Pesanan = nomor pembeli (orders.nomor_invoice,
  // INV-…, acak) — tetap ikut karena laporan settlement Midtrans memakainya sebagai order_id, jadi FAT
  // butuh keduanya untuk mencocokkan uang masuk dengan invoice. Penamaan disepakati pemilik 29 Nov 2026.
  'No. Invoice',
  'No. Pesanan',
  'Status',
  'SKU',
  'Nama Produk',
  'Isi per Paket',
  'Gudang',
  'Kurir',
  // === Hitungan ===
  'Kena PPN',
  'Qty',
  'Harga Satuan', // harga SEBELUM potongan Paket & Combo (harga normal)
  'Diskon Barang',
  'Subtotal',
  'PPN',
  'Diskon Pesanan',
  'Grand Total',
] as const

// Baris CSV untuk daftar pesanan. `formatDate` & `warehouseLabel` dari halaman supaya formatnya
// sama persis dengan tabel. Angka dibiarkan angka (bukan "Rp…") agar bisa dijumlah di spreadsheet.
export function orderItemExportRows(
  orders: readonly Order[],
  formatDate: (iso: string) => string,
  warehouseLabel: (o: Order) => string,
): (string | number)[][] {
  const rows: (string | number)[][] = []
  for (const o of orders) {
    if (o.status === 'Dibatalkan') continue
    // Diskon pesanan (orders.diskon) dibagi ke baris produk sebanding subtotalnya, supaya kolom
    // Diskon Pesanan & Grand Total bisa dijumlah di spreadsheet tanpa terhitung dobel.
    const diskonPerBaris = alokasikanDiskon(
      o.items.map((it) => it.price * it.quantity),
      o.discount ?? 0,
    )
    o.items.forEach((it, idx) => {
      const name = it.variantName ? `${it.name} - ${it.variantName}` : it.name
      // Isi paket per SATU paket, mis. "NT-AKAR-100 x1, NT-NPK10-500 x2"; kosong untuk produk biasa.
      const isiPaket = (it.komponenPaket ?? [])
        .map((k) => {
          const label = it.komponenLabels?.[paketItemKey(k)]
          return `${label?.sku ?? label?.name ?? 'Produk'} x${k.quantity}`
        })
        .join(', ')
      const harga = rincianHarga(it)
      const diskonPesanan = diskonPerBaris[idx] ?? 0
      rows.push([
        formatDate(o.date),
        o.nomorInvoiceFat ?? '',
        o.orderId,
        o.status ?? '',
        it.sku ?? '',
        it.isPromoItem ? `${name} (hadiah promo)` : name,
        isiPaket,
        warehouseLabel(o),
        o.logistics?.courier ?? '',
        it.kenaPpn ? 'Ya' : 'Tidak',
        it.quantity,
        harga.hargaSatuan,
        harga.diskonBarang,
        harga.subtotal,
        // PPN dari Subtotal SETELAH potongan paket, SEBELUM diskon pesanan; tak kena PPN → 0.
        it.kenaPpn ? hitungPpn(harga.subtotal) : 0,
        diskonPesanan,
        // Ongkir tidak termasuk: tak kena PPN dan merupakan angka tingkat pesanan.
        harga.subtotal - diskonPesanan,
      ])
    })
  }
  return rows
}

// Harga satu baris produk.
//   hargaSatuan  harga per unit SEBELUM potongan Paket & Combo (harga normal, potret saat beli).
//                Baris tanpa potongan: harga yang dibayar — baris lama tanpa potret, harga coret biasa,
//                dan produk paket ber-SKU sendiri (mis. Paket 5 Benih) yang dihitung produk satuan
//                (keputusan pemilik 27 Nov 2026).
//   diskonBarang potongan harga Paket & Combo = (harga normal − harga dibayar) × jumlah; HANYA baris
//                combo (comboId).
//   subtotal     yang dibayar untuk baris ini = hargaSatuan × jumlah − diskonBarang = harga dibayar × jumlah.
type RincianHarga = { hargaSatuan: number; diskonBarang: number; subtotal: number }

function rincianHarga(it: Order['items'][number]): RincianHarga {
  const subtotal = it.price * it.quantity
  const hargaNormal = it.hargaNormal ?? it.price
  // Hanya baris paket/combo yang punya "potongan harga paket"; harga coret biasa bukan diskon barang.
  if (it.comboId && hargaNormal > it.price) {
    return { hargaSatuan: hargaNormal, diskonBarang: (hargaNormal - it.price) * it.quantity, subtotal }
  }
  return { hargaSatuan: it.price, diskonBarang: 0, subtotal }
}
