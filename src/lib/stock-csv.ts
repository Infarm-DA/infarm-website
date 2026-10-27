// src/lib/stock-csv.ts
// Template & impor CSV stok gudang (halaman Kelola Stok Gudang) — fungsi MURNI, teruji unit.
// Permintaan tim gudang 19 Okt 2026: pembaruan stok sekali unggah, bukan diketik satu per satu.
//
// === Bentuk file ===
//   sku;nama_produk;varian;gudang;stok_sekarang;jumlah_masuk
// Satu baris = satu produk (atau varian) di satu gudang.
//   jumlah_masuk → angka ini DITAMBAHKAN ke stok saat disimpan (penerimaan barang)
// Kosong → baris dilewati. Sasaran ditentukan sku + gudang saja; nama_produk & varian hanya
// bacaan dan diabaikan saat impor; stok_sekarang dipakai untuk peringatan.
//
// Kolom stok_akhir (stok DISETEL ke angka ini — stock opname / koreksi turun) tidak ada di template
// sejak 26 Okt 2026, tapi tetap diterima bila admin menambahkannya sendiri. Per baris isi SALAH SATU
// stok_akhir atau jumlah_masuk. Koreksi satuan biasa dilakukan langsung di halaman Kelola Stok.
//
// Template TERISI (keputusan pemilik 25 Okt 2026, menggantikan template kosong 19 Okt): satu baris
// per produk/varian × gudang aktif, dengan stok database saat diunduh di kolom stok_sekarang.
// Tim tinggal mengisi jumlah_masuk. Stok database SENGAJA ditaruh di kolom bacaan, bukan sebagai
// angka yang menimpa: pesanan yang masuk di antara unduh dan unggah tidak boleh ikut terhapus.
// Produk arsip ikut dimuat
// (ditandai [arsip]) karena produk hasil impor masuk sebagai arsip berstok 0 dan stok awalnya
// diisi gudang lewat file ini.
//
// Pemisah `;` + BOM UTF-8: Excel berbahasa Indonesia memakai `;` sebagai pemisah daftar dan baru
// membaca huruf non-ASCII dengan benar bila ada BOM. Saat membaca, `;`, `,` dan tab dikenali.

import { validateStock } from '@/lib/product-validation'

// Kolom template, berurutan.
export const STOCK_CSV_COLUMNS = [
  'sku',
  'nama_produk',
  'varian',
  'gudang',
  'stok_sekarang',
  'jumlah_masuk',
] as const

// Kolom yang dikenali saat membaca: kolom template + stok_akhir. stok_akhir sengaja TIDAK ada di
// template (keputusan pemilik 26 Okt 2026 — membingungkan tim sales yang hanya mencatat barang
// masuk), tapi tetap diterima bila ditambahkan sendiri untuk stock opname / koreksi massal.
type KnownColumn = (typeof STOCK_CSV_COLUMNS)[number] | 'stok_akhir'

// Baris contoh di template. SKU berawalan ini SELALU dilewati saat impor.
export const EXAMPLE_SKU_PREFIX = 'CONTOH-'

// Pagar ukuran: satu unggahan = paling banyak sekian perubahan (katalog × gudang masih jauh di bawah).
export const MAX_IMPORT_CHANGES = 2000
export const MAX_IMPORT_BYTES = 1024 * 1024

// === Katalog (dibangun server dari database) ===

export type StockWarehouse = { id: string; nama: string }

// Satu sel stok yang bisa diisi: produk tanpa varian (variantId null) atau satu varian.
export type StockItem = {
  productId: string
  variantId: string | null
  sku: string
  productName: string
  variantName: string | null
  archived: boolean
  cells: Record<string, number> // warehouseId → stok
}

export type StockCatalog = {
  warehouses: StockWarehouse[]
  items: StockItem[]
  // SKU produk induk yang stoknya diatur per varian — untuk pesan galat yang menunjuk jalan keluar.
  parentSkus: Map<string, string> // sku (huruf kecil) → nama produk
  // SKU produk paket — stoknya turunan dari isinya, jadi tak bisa diisi lewat CSV.
  paketSkus?: Map<string, string> // sku (huruf kecil) → nama produk
}

// === Tulis template ===

function csvCell(value: string | number): string {
  const text = String(value)
  return /[;",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

// Penanda produk arsip di AWAL kolom nama_produk (kolom itu diabaikan saat impor). Di awal, bukan di
// akhir: nama produk panjang terpotong lebar kolom spreadsheet, dan penanda di akhir tak terlihat.
export const ARCHIVED_LABEL = '[arsip]'

// Produk yang sudah PENSIUN (data dummy/uji yang tak bisa dihapus karena pernah dipesan) ditandai
// dengan SKU berawalan ini dan tidak dimuat di template. Produk arsip lain tetap dimuat, karena
// produk hasil impor masuk sebagai arsip berstok 0 dan stok awalnya diisi lewat template.
// Penandaan dilakukan pemilik di database (update sku = 'DUMMY-' || sku), keputusan 26 Okt 2026.
export const RETIRED_SKU_PREFIX = 'DUMMY-'

export function isRetiredSku(sku: string): boolean {
  return sku.trim().toUpperCase().startsWith(RETIRED_SKU_PREFIX)
}

// Template terisi: satu baris per produk/varian × gudang aktif, urut produk aktif dulu lalu arsip,
// masing-masing menurut nama produk & varian; produk pensiun (SKU DUMMY-…) dilewati. jumlah_masuk
// dibiarkan kosong — file yang diunggah tanpa diubah tidak mengubah apa pun. Katalog tanpa produk
// → satu baris contoh (SKU CONTOH-001, selalu dilewati) supaya ejaan nama gudang tetap terlihat.
export function buildStockTemplateCsv(catalog: Pick<StockCatalog, 'warehouses' | 'items'>): string {
  const items = catalog.items.filter((i) => !isRetiredSku(i.sku)).sort(
    (a, b) =>
      Number(a.archived) - Number(b.archived) ||
      a.productName.localeCompare(b.productName, 'id') ||
      (a.variantName ?? '').localeCompare(b.variantName ?? '', 'id'),
  )

  const rows: (string | number)[][] = []
  for (const item of items) {
    for (const w of catalog.warehouses) {
      rows.push([
        item.sku,
        item.archived ? `${ARCHIVED_LABEL} ${item.productName}` : item.productName,
        item.variantName ?? '',
        w.nama,
        item.cells[w.id] ?? 0,
        '',
      ])
    }
  }
  if (rows.length === 0) {
    const gudang = catalog.warehouses[0]?.nama ?? 'Gudang Utama'
    rows.push([`${EXAMPLE_SKU_PREFIX}001`, 'Contoh produk', '', gudang, 0, 50])
  }

  const lines = [STOCK_CSV_COLUMNS.join(';'), ...rows.map((r) => r.map(csvCell).join(';'))]
  return `﻿${lines.join('\r\n')}\r\n`
}

// "stok_gudang_20261019.csv" — tanggal WIB, pola sama dengan ekspor pesanan.
export function stockTemplateFileName(nowMs: number = Date.now()): string {
  const day = new Date(nowMs).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }).replace(/-/g, '')
  return `stok_gudang_${day}.csv`
}

// === Baca CSV ===

// Memecah teks CSV menjadi baris & sel. Mendukung sel ber-kutip (termasuk `""` dan baris baru di
// dalam kutip), CRLF/LF, dan BOM. Pemisah ditebak dari baris pertama: `;`, tab, lalu `,`.
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = firstLine.includes(';') ? ';' : firstLine.includes('\t') ? '\t' : ','

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"' && cell === '') quoted = true
    else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

// === Rencana impor ===

export type ImportMode = 'akhir' | 'masuk'

export type PlannedChange = {
  line: number // nomor baris di file (header = baris 1)
  productId: string
  variantId: string | null
  warehouseId: string
  sku: string
  productName: string
  variantName: string | null
  warehouseName: string
  mode: ImportMode
  value: number // angka yang diisi di file
  stokBefore: number
  stokAfter: number
}

export type ImportIssue = { line: number; message: string }

export type ImportPlan = {
  changes: PlannedChange[]
  errors: ImportIssue[] // harus nol sebelum boleh disimpan
  warnings: ImportIssue[] // boleh disimpan, tapi perlu dibaca
  unchanged: number // stok_akhir sama dengan stok sekarang
  skipped: number // baris tanpa isian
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

// Menyusun rencana impor dari teks CSV terhadap stok TERKINI di katalog. Dipanggil server untuk
// pratinjau maupun penyimpanan, jadi angka "sebelum" selalu dari database saat itu, bukan dari
// file atau dari layar admin.
export function planStockImport(text: string, catalog: StockCatalog): ImportPlan {
  const plan: ImportPlan = { changes: [], errors: [], warnings: [], unchanged: 0, skipped: 0 }
  const rows = parseCsv(text)
  if (rows.length === 0) {
    plan.errors.push({ line: 1, message: 'File kosong.' })
    return plan
  }

  const header = rows[0].map(norm)
  const col = (name: KnownColumn) => header.indexOf(name)
  // Wajib: sku, gudang, dan MINIMAL SATU kolom isian — jumlah_masuk (ada di template) atau
  // stok_akhir (ditambahkan sendiri untuk stock opname). Keduanya boleh ada sekaligus.
  const missing: string[] = (['sku', 'gudang'] as const).filter((c) => col(c) < 0)
  if (col('jumlah_masuk') < 0 && col('stok_akhir') < 0) missing.push('jumlah_masuk')
  if (missing.length > 0) {
    plan.errors.push({
      line: 1,
      message: `Kolom ${missing.join(', ')} tidak ditemukan. Gunakan template dari tombol "Unduh template".`,
    })
    return plan
  }

  const itemBySku = new Map(catalog.items.map((i) => [norm(i.sku), i]))
  const warehouseByName = new Map(catalog.warehouses.map((w) => [norm(w.nama), w]))
  const seen = new Map<string, number>() // sel → baris pertama yang mengisinya

  for (let r = 1; r < rows.length; r++) {
    const line = r + 1
    const cells = rows[r]
    const get = (name: KnownColumn) => (col(name) >= 0 ? cells[col(name)] : undefined)

    if (cells.every((c) => c.trim() === '')) continue // baris kosong di akhir file

    // Baris contoh dari template — selalu dilewati, diisi atau tidak.
    if (norm(get('sku')).startsWith(EXAMPLE_SKU_PREFIX.toLowerCase())) {
      plan.skipped++
      continue
    }

    const akhir = parseWhole(get('stok_akhir'))
    const masuk = parseWhole(get('jumlah_masuk'))
    if (akhir === null && masuk === null) {
      plan.skipped++
      continue
    }

    const sku = norm(get('sku'))
    const item = itemBySku.get(sku)
    if (!item) {
      const parent = catalog.parentSkus.get(sku)
      const paket = catalog.paketSkus?.get(sku)
      plan.errors.push({
        line,
        message: parent
          ? `SKU ${get('sku')?.trim()} (${parent}) punya varian — isi stok per SKU varian.`
          : paket
            ? `SKU ${get('sku')?.trim()} (${paket}) adalah produk paket — stoknya mengikuti isinya; isi stok produk isinya.`
            : `SKU "${get('sku')?.trim() ?? ''}" tidak ditemukan.`,
      })
      continue
    }

    const warehouse = warehouseByName.get(norm(get('gudang')))
    if (!warehouse) {
      plan.errors.push({ line, message: `Gudang "${get('gudang')?.trim() ?? ''}" tidak ditemukan atau tidak aktif.` })
      continue
    }

    if (akhir !== null && masuk !== null) {
      plan.errors.push({ line, message: 'Isi salah satu saja: stok_akhir ATAU jumlah_masuk.' })
      continue
    }

    const mode: ImportMode = akhir !== null ? 'akhir' : 'masuk'
    const value = (akhir ?? masuk) as number
    if (Number.isNaN(value)) {
      plan.errors.push({
        line,
        message: `${mode === 'akhir' ? 'stok_akhir' : 'jumlah_masuk'} harus angka bulat tanpa titik/koma.`,
      })
      continue
    }
    if (mode === 'masuk' && value === 0) {
      plan.skipped++
      continue
    }

    const key = `${item.productId}|${item.variantId ?? ''}|${warehouse.id}`
    const firstLine = seen.get(key)
    if (firstLine !== undefined) {
      plan.errors.push({ line, message: `Sel ini sudah diisi di baris ${firstLine} — satu sel cukup satu baris.` })
      continue
    }
    seen.set(key, line)

    const stokBefore = item.cells[warehouse.id] ?? 0
    const stokAfter = mode === 'akhir' ? value : stokBefore + value
    const invalid = validateStock(stokAfter)
    if (invalid) {
      plan.errors.push({ line, message: invalid })
      continue
    }

    // Stok akhir menimpa angka di sistem. Bila stok sudah bergerak sejak template diunduh (ada
    // pesanan masuk), hasil hitung fisik di file mungkin sudah tak sesuai — beri tahu, jangan tolak.
    const fileNow = parseWhole(get('stok_sekarang'))
    if (mode === 'akhir' && fileNow !== null && !Number.isNaN(fileNow) && fileNow !== stokBefore) {
      plan.warnings.push({
        line,
        message: `Stok ${item.sku} di ${warehouse.nama} berubah sejak template diunduh (file ${fileNow}, sistem ${stokBefore}).`,
      })
    }

    if (stokAfter === stokBefore) {
      plan.unchanged++
      continue
    }

    plan.changes.push({
      line,
      productId: item.productId,
      variantId: item.variantId,
      warehouseId: warehouse.id,
      sku: item.sku,
      productName: item.productName,
      variantName: item.variantName,
      warehouseName: warehouse.nama,
      mode,
      value,
      stokBefore,
      stokAfter,
    })
  }

  if (plan.changes.length > MAX_IMPORT_CHANGES) {
    plan.errors.push({
      line: 1,
      message: `Terlalu banyak perubahan (${plan.changes.length}). Maksimal ${MAX_IMPORT_CHANGES} per unggahan — pecah filenya.`,
    })
  }
  return plan
}
