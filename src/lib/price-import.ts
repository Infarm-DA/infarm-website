// src/lib/price-import.ts
// Template & impor CSV HARGA massal (skrip `npm run impor-harga`) — fungsi MURNI, teruji unit.
// Permintaan tim sales 26 Okt 2026: harga ratusan produk diganti sekali jalan, bukan diketik satu per satu.
//
// === Bentuk file ===
//   sku;nama_produk;varian;kategori;harga_coret;harga_jual;harga_coret_baru;harga_jual_baru
// Template TERISI dari database; tim sales hanya mengisi dua kolom terakhir.
//   harga_coret      → products.original_price (label "Harga Asli" di OMS). Kosong = tanpa coretan.
//   harga_jual       → products.promo_price — yang dibayar pembeli. Varian: product_variants.harga.
//   harga_coret_baru → kosong = coretan TETAP; 0 = coretan DIHAPUS; angka = coretan baru.
//   harga_jual_baru  → kosong = harga jual tetap; angka = harga jual baru.
// Sasaran ditentukan sku saja; nama_produk, varian, kategori hanya bacaan. harga_coret & harga_jual di
// file dipakai untuk peringatan "harga berubah sejak template diunduh", bukan sebagai angka sebelum —
// angka sebelum selalu dibaca dari database saat skrip berjalan.
//
// Aturan harga SAMA dengan form OMS (product-validation.ts): bulat, Rp 100 – PRICE_MAX, coretan wajib
// di atas harga jual. Tanpa coretan, original_price disimpan = promo_price (pola /api/products/update).
// Varian hanya punya satu harga, jadi harga_coret_baru di baris varian harus kosong (atau 0).

import { ARCHIVED_LABEL, isRetiredSku, parseCsv } from '@/lib/stock-csv'
import { LOW_PRICE_THRESHOLD, validateOriginalPrice, validatePrice } from '@/lib/product-validation'

export const PRICE_CSV_COLUMNS = [
  'sku',
  'nama_produk',
  'varian',
  'kategori',
  'harga_coret',
  'harga_jual',
  'harga_coret_baru',
  'harga_jual_baru',
] as const

type PriceColumn = (typeof PRICE_CSV_COLUMNS)[number]

// Perubahan di atas rasio ini diberi peringatan — paling sering salah ketik satu nol.
export const BIG_CHANGE_RATIO = 0.5

// === Katalog (dibaca skrip dari database) ===

// Satu harga yang bisa diubah: produk tanpa varian (variantId null) atau satu varian.
export type PriceItem = {
  productId: string
  variantId: string | null
  sku: string
  productName: string
  variantName: string | null
  category: string
  archived: boolean
  hargaJual: number
  hargaCoret: number | null // null = tanpa coretan (original_price kosong atau ≤ harga jual)
}

export type PriceCatalog = {
  items: PriceItem[]
  // SKU produk induk yang harganya diatur per varian — untuk pesan galat yang menunjuk jalan keluar.
  parentSkus: Map<string, string> // sku (huruf kecil) → nama produk
}

// original_price hanya berarti coretan bila di atas harga jual (kolom ini = promo_price saat tanpa diskon).
export function coretFromDb(originalPrice: number | null, promoPrice: number): number | null {
  return originalPrice !== null && originalPrice > promoPrice ? originalPrice : null
}

// === Tulis template ===

function csvCell(value: string | number): string {
  const text = String(value)
  return /[;",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

// Urut produk aktif dulu lalu arsip, masing-masing menurut nama & varian; produk pensiun (SKU
// DUMMY-…) dilewati. Kolom *_baru kosong — file yang dikirim tanpa diubah tidak mengubah apa pun.
export function buildPriceTemplateCsv(items: PriceItem[]): string {
  const rows = items
    .filter((i) => !isRetiredSku(i.sku))
    .sort(
      (a, b) =>
        Number(a.archived) - Number(b.archived) ||
        a.productName.localeCompare(b.productName, 'id') ||
        (a.variantName ?? '').localeCompare(b.variantName ?? '', 'id'),
    )
    .map((i) => [
      i.sku,
      i.archived ? `${ARCHIVED_LABEL} ${i.productName}` : i.productName,
      i.variantName ?? '',
      i.category,
      i.hargaCoret ?? '',
      i.hargaJual,
      '',
      '',
    ])

  const lines = [PRICE_CSV_COLUMNS.join(';'), ...rows.map((r) => r.map(csvCell).join(';'))]
  return `﻿${lines.join('\r\n')}\r\n`
}

// "harga_masal_20261026.csv" — tanggal WIB, pola sama dengan template stok.
export function priceTemplateFileName(nowMs: number = Date.now()): string {
  const day = new Date(nowMs).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }).replace(/-/g, '')
  return `harga_masal_${day}.csv`
}

// === Baca isian ===

export type PlannedPriceChange = {
  line: number // nomor baris di file (header = baris 1)
  productId: string
  variantId: string | null
  sku: string
  productName: string
  variantName: string | null
  jualBefore: number
  jualAfter: number
  coretBefore: number | null
  coretAfter: number | null
}

export type PriceIssue = { line: number; message: string }

export type PricePlan = {
  changes: PlannedPriceChange[]
  errors: PriceIssue[] // harus nol sebelum boleh disimpan (kecuali --lewati-salah)
  warnings: PriceIssue[] // boleh disimpan, tapi perlu dibaca
  unchanged: number // diisi, tapi sama dengan harga sekarang
  skipped: number // kedua kolom baru kosong
}

// Angka bulat ≥ 0 tanpa pemisah ribuan. "" → null (tak diisi). Selain itu → NaN (galat).
function parseWhole(raw: string | undefined): number | null {
  const text = (raw ?? '').trim()
  if (text === '') return null
  return /^\d+$/.test(text) ? Number(text) : Number.NaN
}

function norm(text: string | undefined): string {
  return (text ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

export function rupiah(n: number | null): string {
  return n === null ? 'tanpa coretan' : `Rp ${n.toLocaleString('id-ID')}`
}

// Menyusun rencana impor dari teks CSV terhadap harga TERKINI di katalog.
export function planPriceImport(text: string, catalog: PriceCatalog): PricePlan {
  const plan: PricePlan = { changes: [], errors: [], warnings: [], unchanged: 0, skipped: 0 }
  const rows = parseCsv(text)
  if (rows.length === 0) {
    plan.errors.push({ line: 1, message: 'File kosong.' })
    return plan
  }

  const header = rows[0].map(norm)
  const col = (name: PriceColumn) => header.indexOf(name)
  const missing = (['sku', 'harga_coret_baru', 'harga_jual_baru'] as const).filter((c) => col(c) < 0)
  if (missing.length > 0) {
    plan.errors.push({
      line: 1,
      message: `Kolom ${missing.join(', ')} tidak ditemukan. Gunakan template harga_masal_….csv.`,
    })
    return plan
  }

  const itemBySku = new Map(catalog.items.map((i) => [norm(i.sku), i]))
  const seen = new Map<string, number>() // sku → baris pertama yang mengisinya

  for (let r = 1; r < rows.length; r++) {
    const line = r + 1
    const cells = rows[r]
    const get = (name: PriceColumn) => (col(name) >= 0 ? cells[col(name)] : undefined)

    if (cells.every((c) => c.trim() === '')) continue // baris kosong di akhir file

    const coretBaru = parseWhole(get('harga_coret_baru'))
    const jualBaru = parseWhole(get('harga_jual_baru'))
    if (coretBaru === null && jualBaru === null) {
      plan.skipped++
      continue
    }

    const rawSku = get('sku')?.trim() ?? ''
    const item = itemBySku.get(norm(rawSku))
    if (!item) {
      const parent = catalog.parentSkus.get(norm(rawSku))
      plan.errors.push({
        line,
        message: parent
          ? `SKU ${rawSku} (${parent}) punya varian — isi harga per SKU varian.`
          : `SKU "${rawSku}" tidak ditemukan.`,
      })
      continue
    }

    if (Number.isNaN(coretBaru) || Number.isNaN(jualBaru)) {
      plan.errors.push({ line, message: 'Harga baru harus angka bulat tanpa titik/koma (mis. 15000).' })
      continue
    }

    const firstLine = seen.get(item.sku.toLowerCase())
    if (firstLine !== undefined) {
      plan.errors.push({ line, message: `SKU ini sudah diisi di baris ${firstLine} — satu SKU cukup satu baris.` })
      continue
    }
    seen.set(item.sku.toLowerCase(), line)

    if (item.variantId !== null && coretBaru !== null && coretBaru !== 0) {
      plan.errors.push({ line, message: 'Varian tidak punya harga coret — kosongkan harga_coret_baru.' })
      continue
    }

    const jualAfter = jualBaru ?? item.hargaJual
    const jualErr = validatePrice(jualAfter)
    if (jualErr) {
      plan.errors.push({ line, message: `harga_jual_baru: ${jualErr}.` })
      continue
    }

    // Kosong = coretan lama tetap; 0 = dihapus. Varian selalu tanpa coretan.
    const coretAfter = item.variantId !== null || coretBaru === 0 ? null : (coretBaru ?? item.hargaCoret)
    if (coretAfter !== null) {
      const coretErr = validateOriginalPrice(coretAfter, jualAfter)
      if (coretErr) {
        plan.errors.push({
          line,
          message:
            coretBaru === null
              ? `Harga coret sekarang ${rupiah(coretAfter)} tidak di atas harga jual baru ${rupiah(jualAfter)} — isi harga_coret_baru, atau 0 untuk menghapus coretan.`
              : `harga_coret_baru: ${coretErr}.`,
        })
        continue
      }
    }

    if (jualAfter === item.hargaJual && coretAfter === item.hargaCoret) {
      plan.unchanged++
      continue
    }

    // Harga sudah bergerak sejak template diunduh (diubah di OMS) — beri tahu, jangan tolak.
    const fileJual = parseWhole(get('harga_jual'))
    if (fileJual !== null && !Number.isNaN(fileJual) && fileJual !== item.hargaJual) {
      plan.warnings.push({
        line,
        message: `${item.sku}: harga jual di database sekarang ${rupiah(item.hargaJual)}, bukan ${rupiah(fileJual)} seperti di file — mungkin diubah di OMS setelah template diunduh.`,
      })
    }
    if (Math.abs(jualAfter - item.hargaJual) / item.hargaJual > BIG_CHANGE_RATIO) {
      plan.warnings.push({
        line,
        message: `${item.sku}: harga jual berubah lebih dari ${BIG_CHANGE_RATIO * 100}% (${rupiah(item.hargaJual)} → ${rupiah(jualAfter)}) — pastikan bukan salah ketik.`,
      })
    }
    if (jualAfter < LOW_PRICE_THRESHOLD && item.hargaJual >= LOW_PRICE_THRESHOLD) {
      plan.warnings.push({
        line,
        message: `${item.sku}: harga jual baru di bawah ${rupiah(LOW_PRICE_THRESHOLD)} — pertimbangkan minimum pembelian di OMS.`,
      })
    }

    plan.changes.push({
      line,
      productId: item.productId,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.productName,
      variantName: item.variantName,
      jualBefore: item.hargaJual,
      jualAfter,
      coretBefore: item.hargaCoret,
      coretAfter,
    })
  }

  return plan
}
