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
// angka itu terhitung dobel saat di-SUM. Juga tanpa nama & telepon pembeli — tim tak butuh, dan
// berkas ekspor mudah berpindah tangan. Pesanan Dibatalkan tidak ikut sama sekali.

export const ORDER_ITEM_EXPORT_HEADERS = [
  'Tanggal',
  'No. Invoice',
  'Status',
  'SKU',
  'Nama Produk',
  'Jumlah',
  'Harga Satuan',
  'Subtotal',
  'Isi per Paket',
  'Gudang',
  'Kurir',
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
    for (const it of o.items) {
      const name = it.variantName ? `${it.name} - ${it.variantName}` : it.name
      // Isi paket per SATU paket, mis. "NT-AKAR-100 x1, NT-NPK10-500 x2"; kosong untuk produk biasa.
      const isiPaket = (it.komponenPaket ?? [])
        .map((k) => {
          const label = it.komponenLabels?.[paketItemKey(k)]
          return `${label?.sku ?? label?.name ?? 'Produk'} x${k.quantity}`
        })
        .join(', ')
      rows.push([
        formatDate(o.date),
        o.orderId,
        o.status ?? '',
        it.sku ?? '',
        it.isPromoItem ? `${name} (hadiah promo)` : name,
        it.quantity,
        it.price,
        it.price * it.quantity,
        isiPaket,
        warehouseLabel(o),
        o.logistics?.courier ?? '',
      ])
    }
  }
  return rows
}
