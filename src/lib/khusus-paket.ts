// src/lib/khusus-paket.ts
// Aturan MURNI status produk "Khusus Isi Paket" (products.khusus_paket) — aman dari server & client.
//
// ── Kenapa bukan arsip ──
// Sebagian isi paket tidak dijual satuan (permintaan tim sales, disetujui pemilik 3 Nov 2026), tapi
// stok & beratnya tetap harus terhitung untuk paket yang memakainya. Arsip TIDAK cocok: isi yang
// diarsipkan dihitung stok 0 (applyEffectiveStock & RPC create_order_with_items) — arsip berarti
// "berhenti dijual", termasuk di dalam paket. Perilaku arsip sengaja tidak diubah.
//
//   archived     → hilang dari toko DAN paket yang memakainya berhenti (stok 0)
//   khusus_paket → hilang dari toko, TIDAK bisa dibeli satuan, tapi stok & berat tetap dihitung paket
//
// Produk khusus isi paket boleh tanpa harga/foto/deskripsi. Ia bisa ditayangkan satuan kapan saja
// cukup dengan melepas centangnya di OMS — asal syarat tayangnya terpenuhi (syaratTayangSatuan).

import { validateBerat, validateDescription, validateName, validatePrice } from '@/lib/product-validation'

type Visibilitas = { archived?: boolean; khususPaket?: boolean }

// Tampil di toko (katalog, pencarian, beranda, kategori, terlaris, halaman produk, sitemap, JSON-LD)
// & boleh dibeli satuan. SATU-SATUNYA aturan visibilitas storefront — jangan menulis ulang
// `!p.archived` di tempat baru.
export function tampilDiToko(p: Visibilitas): boolean {
  return !p.archived && !p.khususPaket
}

// Boleh dibeli SATUAN (keranjang/checkout/hadiah promo). Sama dengan tampilDiToko; dipisah namanya
// supaya maksud di jalur pembelian terbaca jelas.
export function bisaDibeliSatuan(p: Visibilitas): boolean {
  return tampilDiToko(p)
}

// Yang masih kurang sebelum produk khusus isi paket boleh ditayangkan satuan — aturan yang SAMA
// dengan form produk OMS (lib/product-validation.ts). Kosong = siap tayang. Foto TIDAK wajib:
// produk tanpa foto tampil dengan logo Infarm, sama seperti produk biasa.
export function syaratTayangSatuan(p: {
  name: string
  promoPrice: number
  description?: string
  berat?: number
}): string[] {
  const kurang: string[] = []
  const nameErr = validateName(p.name ?? '')
  if (nameErr) kurang.push(`Nama: ${nameErr}`)
  const priceErr = validatePrice(typeof p.promoPrice === 'number' && p.promoPrice > 0 ? p.promoPrice : '')
  if (priceErr) kurang.push(`Harga jual: ${priceErr}`)
  const descErr = validateDescription(p.description ?? '')
  if (descErr) kurang.push(`Deskripsi: ${descErr}`)
  const beratErr = validateBerat(typeof p.berat === 'number' ? p.berat : '')
  if (beratErr) kurang.push(`Berat: ${beratErr}`)
  return kurang
}
