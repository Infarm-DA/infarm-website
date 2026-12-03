// src/lib/product-import/paket.ts
// Impor produk PAKET (bundle) lewat spreadsheet — fungsi MURNI (tanpa jaringan/berkas), dipakai
// scripts/import-produk.ts dan diuji unit.
//
// ── Bentuk spreadsheet: satu baris per ISI paket (sama seperti varian) ──
//   sku_produk | nama_produk | kategori | deskripsi | min_beli | harga_coret | harga_jual |
//   sku_isi | jumlah_isi
//
// - Kelompok baris ber-sku_produk sama yang mengisi `sku_isi` = satu produk paket. Data produk cukup
//   di baris pertama (aturan yang sama dengan varian).
// - `sku_isi` = SKU produk tanpa varian ATAU SKU varian; `jumlah_isi` bilangan bulat ≥ 1 (kosong = 1).
// - Berat paket WAJIB diisi di `berat_gram` (berat 1 paket utuh, termasuk kemasan & barang tanpa
//   SKU) — sejak 4 Nov 2026 tidak lagi dihitung dari isinya. Σ berat isi × jumlah hanya dilaporkan
//   sebagai pembanding.
// Pemilik sengaja TIDAK memakai satu sel "SKU*2 + SKU" (parsePaketSpec di src/lib/paket.ts): satu
// baris per isi lebih mudah diisi & diperiksa tim sales.
//
// Mode --isi-paket-saja (produk yang SUDAH ada dijadikan paket) memakai kolom sku_produk, sku_isi,
// jumlah_isi saja — buildIsiPaketPlan & planIsiPaket di bawah.
//
// Tabel & aturan paket berasal dari PR #117 (src/lib/paket.ts, migration 20261027120000_produk_paket).
// Konstanta/fungsi kecil yang ditandai "DUPLIKAT" disalin dari sana karena cabang itu belum
// di-merge — satukan setelah keduanya masuk master.

import { validateSkuFormat } from '@/lib/product-validation'
import type { ImportIssue } from '@/lib/product-import/plan'

// DUPLIKAT dari src/lib/paket.ts (PR #117) — PAKET_MAX_ITEMS / PAKET_MAX_QTY.
export const PAKET_MAX_ITEMS = 30
export const PAKET_MAX_QTY = 999

// Satu isi paket sebagaimana tertulis di spreadsheet (belum dicocokkan ke database).
export type PlannedPaketItem = { sku: string; quantity: number; row: number }

// === Baris isi paket ===

function parseQty(raw: string): number | null {
  const s = raw.trim()
  if (s === '') return 1
  return /^\d+$/.test(s) ? Number(s) : null
}

// Baris-baris satu paket → daftar isi. Dipakai impor paket baru maupun --isi-paket-saja.
export function parsePaketRows(
  paketSku: string,
  rows: { row: number; skuIsi: string; jumlah: string }[],
): { items: PlannedPaketItem[]; issues: ImportIssue[] } {
  const items: PlannedPaketItem[] = []
  const issues: ImportIssue[] = []
  const fail = (row: number, message: string) => issues.push({ row, sku: paketSku, message })
  const firstRow = new Map<string, number>()

  for (const r of rows) {
    const sku = r.skuIsi.trim().toUpperCase()
    if (!sku) {
      fail(r.row, 'sku_isi kosong — setiap baris produk paket wajib mengisi satu isi paket.')
      continue
    }
    const skuErr = validateSkuFormat(sku)
    if (skuErr) {
      fail(r.row, `sku_isi: ${skuErr} (${sku}).`)
      continue
    }
    if (sku === paketSku) {
      fail(r.row, 'Paket tidak boleh berisi dirinya sendiri.')
      continue
    }
    const qty = parseQty(r.jumlah)
    if (qty === null || qty < 1) {
      fail(r.row, `jumlah_isi "${r.jumlah}" harus bilangan bulat minimal 1 (kosong = 1).`)
      continue
    }
    if (qty > PAKET_MAX_QTY) {
      fail(r.row, `jumlah_isi maksimal ${PAKET_MAX_QTY}.`)
      continue
    }
    const prev = firstRow.get(sku)
    if (prev !== undefined) {
      fail(r.row, `sku_isi ${sku} sudah ditulis di baris ${prev} untuk paket yang sama — gabungkan jumlahnya di satu baris.`)
      continue
    }
    firstRow.set(sku, r.row)
    items.push({ sku, quantity: qty, row: r.row })
  }
  if (rows.length > PAKET_MAX_ITEMS) {
    fail(rows[0]?.row ?? 0, `Isi paket maksimal ${PAKET_MAX_ITEMS} baris.`)
  }
  return { items, issues }
}

// === Mencocokkan isi paket dengan database / spreadsheet ===

// Yang diketahui tentang satu SKU isi. Disusun skrip dari database (dan dari produk non-paket di
// spreadsheet yang sama, yang disimpan lebih dulu pada jalankan yang sama).
export type SkuInfo = {
  productSku: string
  variantSku?: string // diisi bila SKU ini SKU varian
  berat: number | null // products.berat produknya (varian ikut berat produknya)
  variantSkus: string[] // SKU varian produknya (kosong = produk tanpa varian)
  isPaket: boolean
  source: 'database' | 'spreadsheet'
  // Diisi bila SKU ada di spreadsheet tapi produknya tidak akan disimpan (bermasalah/ditahan).
  unavailable?: string
}

export type ResolvedPaketItem = {
  sku: string // SKU isi sebagaimana ditulis
  productSku: string
  variantSku?: string
  quantity: number
  berat: number | null // berat isi (pembanding saja); null = belum diisi
  source: 'database' | 'spreadsheet'
}

// Jumlah berat isi (gram) = Σ berat isi × jumlah — PEMBANDING untuk berat paket yang diisi tim
// sales, bukan berat paketnya. null bila ada isi yang beratnya belum diisi.
// DUPLIKAT aturan bundleWeight() di src/lib/paket.ts (PR #117) — satukan setelah merge.
export function paketBerat(items: readonly { berat: number | null; quantity: number }[]): number | null {
  if (items.some((i) => i.berat === null || !Number.isFinite(i.berat) || i.berat < 1)) return null
  return items.reduce((sum, i) => sum + Math.floor(i.berat!) * Math.max(1, Math.floor(i.quantity)), 0)
}

// Mencocokkan isi satu paket. Seluruh isi harus lolos; satu isi bermasalah menggagalkan paketnya
// (paket dengan isi kurang = stok salah). `beratIsi` = pembanding (lihat paketBerat).
export function resolvePaketItems(
  paketSku: string,
  items: readonly PlannedPaketItem[],
  lookup: (sku: string) => SkuInfo | undefined,
): { items: ResolvedPaketItem[]; beratIsi: number | null; issues: ImportIssue[] } {
  const out: ResolvedPaketItem[] = []
  const issues: ImportIssue[] = []
  const fail = (row: number, message: string) => issues.push({ row, sku: paketSku, message })
  const seenProduct = new Map<string, string>() // kunci produk/varian → SKU isi pertama

  for (const item of items) {
    const info = lookup(item.sku)
    if (!info) {
      fail(item.row, `Isi paket ${item.sku} tidak ditemukan — bukan SKU produk maupun SKU varian di database atau di spreadsheet ini.`)
      continue
    }
    if (info.unavailable) {
      fail(item.row, `Isi paket ${item.sku} ${info.unavailable}, jadi paket ini ikut tidak disimpan.`)
      continue
    }
    if (info.isPaket) {
      fail(item.row, `Isi paket ${item.sku} adalah produk paket — paket tidak boleh berisi paket lain.`)
      continue
    }
    if (!info.variantSku && info.variantSkus.length > 0) {
      fail(item.row, `Produk ${item.sku} punya varian — pilih SKU varian (${info.variantSkus.join(', ')}).`)
      continue
    }
    const key = `${info.productSku}::${info.variantSku ?? ''}`
    const prev = seenProduct.get(key)
    if (prev) {
      fail(item.row, `${item.sku} dan ${prev} menunjuk barang yang sama — gabungkan jumlahnya.`)
      continue
    }
    seenProduct.set(key, item.sku)
    out.push({
      sku: item.sku,
      productSku: info.productSku,
      ...(info.variantSku ? { variantSku: info.variantSku } : {}),
      quantity: item.quantity,
      berat: info.berat,
      source: info.source,
    })
  }
  return issues.length > 0 ? { items: [], beratIsi: null, issues } : { items: out, beratIsi: paketBerat(out), issues }
}

// "1660" → "1,66 kg", "500" → "500 g" — untuk laporan.
export function formatBerat(gram: number): string {
  if (gram < 1000) return `${gram} g`
  return `${(gram / 1000).toLocaleString('id-ID', { maximumFractionDigits: 2 })} kg`
}

// === Mode --isi-paket-saja ===

const ISI_COLUMNS = ['sku_produk', 'sku_isi', 'jumlah_isi'] as const
type IsiColumn = (typeof ISI_COLUMNS)[number]

export type IsiPaketGroup = { sku: string; items: PlannedPaketItem[]; rows: number[] }

// Baris contoh di template (SKU berawalan CONTOH-) — sama dengan template stok, tak pernah diproses.
export const CONTOH_PREFIX = 'CONTOH-'

function headerKey(raw: string): string {
  return raw.replace(/^﻿/, '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

// Spreadsheet sku_produk | sku_isi | jumlah_isi → isi paket per sku_produk. Kolom lain diabaikan,
// jadi berkas impor paket biasa juga bisa dipakai apa adanya.
// Dilewati (bukan galat): baris contoh CONTOH-… dan SKU paket yang sku_isi-nya belum diisi sama
// sekali — template memuat semua paket di database, tim mengisinya bertahap.
export function buildIsiPaketPlan(rows: string[][]): {
  groups: IsiPaketGroup[]
  issues: ImportIssue[]
  skipped: { contoh: number; belumDiisi: string[] }
} {
  const skipped = { contoh: 0, belumDiisi: [] as string[] }
  if (rows.length === 0) return { groups: [], issues: [{ message: 'Spreadsheet kosong.' }], skipped }
  const map: Partial<Record<IsiColumn, number>> = {}
  const issues: ImportIssue[] = []
  rows[0].forEach((cell, i) => {
    const key = headerKey(cell)
    if ((ISI_COLUMNS as readonly string[]).includes(key)) {
      if (map[key as IsiColumn] !== undefined) issues.push({ row: 1, message: `Kolom "${key}" muncul dua kali.` })
      else map[key as IsiColumn] = i
    }
  })
  for (const col of ['sku_produk', 'sku_isi'] as const) {
    if (map[col] === undefined) issues.push({ row: 1, message: `Kolom wajib "${col}" tidak ada di baris judul.` })
  }
  if (issues.length > 0) return { groups: [], issues, skipped }

  const raw = new Map<string, { row: number; skuIsi: string; jumlah: string }[]>()
  rows.slice(1).forEach((cells, i) => {
    const rowNumber = i + 2
    const get = (c: IsiColumn) => (map[c] === undefined ? '' : (cells[map[c]!] ?? '').trim())
    if (ISI_COLUMNS.every((c) => get(c) === '')) return
    const sku = get('sku_produk').toUpperCase()
    if (!sku) {
      issues.push({ row: rowNumber, message: 'sku_produk kosong.' })
      return
    }
    if (sku.startsWith(CONTOH_PREFIX)) {
      skipped.contoh++
      return
    }
    const list = raw.get(sku) ?? []
    list.push({ row: rowNumber, skuIsi: get('sku_isi'), jumlah: get('jumlah_isi') })
    raw.set(sku, list)
  })

  const groups: IsiPaketGroup[] = []
  for (const [sku, list] of raw) {
    if (list.every((r) => r.skuIsi === '' && r.jumlah === '')) {
      skipped.belumDiisi.push(sku)
      continue
    }
    const skuErr = validateSkuFormat(sku)
    if (skuErr) {
      issues.push({ row: list[0].row, sku, message: `${skuErr} (${sku}).` })
      continue
    }
    const parsed = parsePaketRows(sku, list)
    issues.push(...parsed.issues)
    if (parsed.issues.length === 0) groups.push({ sku, items: parsed.items, rows: list.map((r) => r.row) })
  }
  return { groups, issues, skipped }
}

// Produk target --isi-paket-saja sebagaimana terbaca dari database.
export type IsiPaketTarget = {
  id: string
  sku: string
  name: string
  berat: number | null
  variantCount: number
  usedInPaket: string[] // SKU paket lain yang memakai produk ini sebagai isi
  currentItems: number // jumlah baris isi paket saat ini (0 = belum paket)
}

// Berat paket TIDAK diubah oleh --isi-paket-saja; `beratIsi` hanya pembanding di laporan.
export type IsiPaketUpdate = {
  target: IsiPaketTarget
  items: ResolvedPaketItem[]
  beratIsi: number | null
}

// Rencana --isi-paket-saja. `lookup` = SKU isi di database. Produk yang dijadikan paket pada berkas
// yang sama dianggap paket (tak boleh menjadi isi paket lain di berkas ini).
export function planIsiPaket(
  groups: readonly IsiPaketGroup[],
  targets: ReadonlyMap<string, IsiPaketTarget>,
  lookup: (sku: string) => SkuInfo | undefined,
): { updates: IsiPaketUpdate[]; issues: ImportIssue[] } {
  const updates: IsiPaketUpdate[] = []
  const issues: ImportIssue[] = []
  const targetSkus = new Set(groups.map((g) => g.sku))
  const lookupInRun = (sku: string): SkuInfo | undefined => {
    const info = lookup(sku)
    if (info && !info.variantSku && targetSkus.has(info.productSku)) return { ...info, isPaket: true }
    return info
  }

  for (const g of groups) {
    const fail = (message: string) => issues.push({ row: g.rows[0], sku: g.sku, message })
    const target = targets.get(g.sku)
    if (!target) {
      fail(`Produk ${g.sku} tidak ada di database. Produk paket baru diimpor tanpa --isi-paket-saja.`)
      continue
    }
    if (target.variantCount > 0) {
      fail(`Produk ${g.sku} punya ${target.variantCount} varian — produk paket tidak boleh bervarian. Hapus variannya di OMS dulu.`)
      continue
    }
    if (target.usedInPaket.length > 0) {
      fail(`Produk ${g.sku} dipakai sebagai isi paket ${target.usedInPaket.join(', ')} — paket tidak boleh bersarang.`)
      continue
    }
    // Berat paket = isian tim sales di produknya; tanpa itu ongkir paket memakai berat cadangan.
    if (target.berat === null || target.berat < 1) {
      fail(`Berat produk ${g.sku} belum diisi — isi berat 1 paket di OMS dulu.`)
      continue
    }
    const resolved = resolvePaketItems(g.sku, g.items, lookupInRun)
    if (resolved.issues.length > 0) {
      issues.push(...resolved.issues)
      continue
    }
    updates.push({ target, items: resolved.items, beratIsi: resolved.beratIsi })
  }
  return { updates, issues }
}
