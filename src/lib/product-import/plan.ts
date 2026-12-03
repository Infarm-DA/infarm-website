// src/lib/product-import/plan.ts
// Mengubah baris spreadsheet impor produk menjadi rencana impor yang sudah tervalidasi: produk,
// variannya, dan foto-fotonya — beserta daftar kesalahan yang bisa diteruskan apa adanya ke tim
// sales. Fungsi MURNI (tanpa jaringan/berkas), jadi seluruh aturan bisa diuji unit.
//
// ── Bentuk spreadsheet (satu baris per produk ATAU per varian) ──
//   sku_produk | nama_produk | kategori | deskripsi | berat_gram | min_beli | harga_coret |
//   harga_jual | nama_varian | sku_varian | varian_utama | sku_isi | jumlah_isi | khusus_paket |
//   kena_ppn
//
// - khusus_paket (opsional, "ya"): produk KHUSUS ISI PAKET — tak dijual satuan & tak tampil di toko,
//   cukup sku_produk + berat_gram (nama → SKU, kategori → dari awalan SKU, harga 0). Lihat lib/khusus-paket.ts.
// - kena_ppn (opsional, "ya"/"tidak"; kosong = tidak): produk dikenai PPN. Harga jual SUDAH termasuk
//   PPN — penanda ini hanya dipakai ekspor Pesanan tim FAT (lib/ppn.ts), harga tak berubah.
// - Produk TANPA varian: satu baris, kolom varian dikosongkan.
// - Produk BERVARIAN: satu baris per varian dengan sku_produk yang SAMA. Data produk (nama,
//   kategori, deskripsi, berat, min_beli, harga_coret) cukup diisi di baris pertamanya; bila baris
//   berikutnya ikut diisi, isinya wajib sama — beda isi hampir selalu salah salin.
// - Harga produk bervarian = harga_jual varian utama (kolom varian_utama "ya"; kosong → varian
//   pertama), sama dengan yang dilakukan OMS.
// - Produk PAKET: satu baris per isi paket (kolom sku_isi + jumlah_isi) dengan sku_produk yang sama;
//   tanpa kolom varian. berat_gram WAJIB = berat 1 paket utuh (tidak dihitung dari isinya).
//   Aturannya di lib/product-import/paket.ts.
// - Stok TIDAK ada di spreadsheet: semua produk masuk dengan stok 0 dan diisi tim gudang lewat
//   OMS → Kelola Stok Gudang (keputusan pemilik 2026-10-14).
//
// ── Foto ──
// Nama berkas mengikuti SKU produk: `SKU.jpg` = foto utama, `SKU_2.jpg`, `SKU_3.jpg`, … = galeri.
// Garis bawah dipilih sebagai pemisah karena SKU hanya boleh huruf kapital, angka, dan tanda
// hubung (SKU_REGEX) — `BNH-001-2.jpg` tak bisa dibedakan dari foto produk ber-SKU `BNH-001-2`,
// sedangkan `BNH-001_2.jpg` tak mungkin rancu.
//
// Foto BOLEH menyusul (keputusan pemilik 2026-10-23: tim sales mengunggah spreadsheet dulu, KV/foto
// belakangan). Produk tanpa foto tetap disimpan dengan logo Infarm sebagai foto — gambar yang sama
// dengan produk tanpa foto dari OMS — lalu fotonya diunggah massal lewat mode `--foto-saja`
// (planPhotoUpdates di bawah) atau satu per satu di OMS → Produk → Edit.
//
// Aturan nilai mengikuti form OMS (lib/product-validation.ts) supaya produk hasil impor tak bisa
// berbeda dari produk yang dibuat lewat OMS.

import { PRODUCT_CATEGORIES } from '@/lib/data/categories'
import {
  MAX_PRODUCT_IMAGES,
  validateBerat,
  validateDescription,
  validateMinOrderQty,
  validateName,
  validateOriginalPrice,
  validatePrice,
  validateSkuFormat,
} from '@/lib/product-validation'
import { parsePaketRows, type PlannedPaketItem } from '@/lib/product-import/paket'
import type { ProductCategory } from '@/types/product'

export const IMPORT_COLUMNS = [
  'sku_produk',
  'nama_produk',
  'kategori',
  'deskripsi',
  'berat_gram',
  'min_beli',
  'harga_coret',
  'harga_jual',
  'nama_varian',
  'sku_varian',
  'varian_utama',
  'sku_isi',
  'jumlah_isi',
  'khusus_paket',
  'kena_ppn',
] as const
type Column = (typeof IMPORT_COLUMNS)[number]

// berat_gram tidak wajib di baris judul, tapi setiap produk (termasuk paket) tanpa berat ditolak
// per baris ("Berat (gram) wajib diisi") — pesannya lebih jelas daripada penolakan seluruh berkas.
const REQUIRED_COLUMNS: Column[] = ['sku_produk', 'nama_produk', 'kategori', 'deskripsi', 'harga_jual']
// Berkas yang memakai kolom khusus_paket boleh hanya berisi sku_produk + berat_gram untuk produk
// khusus isi paket; produk biasa di berkas yang sama tetap ditolak PER BARIS bila nama/harga/dst kosong.
const REQUIRED_COLUMNS_KHUSUS: Column[] = ['sku_produk']

// Kolom yang menjadi milik PRODUK (bukan varian) — wajib sama di setiap baris produk yang sama.
const PRODUCT_LEVEL: Column[] = ['nama_produk', 'kategori', 'deskripsi', 'berat_gram', 'min_beli', 'harga_coret', 'kena_ppn']

export const VARIANT_NAME_MAX = 100
export const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp']
// Logo Infarm untuk produk yang belum punya foto. Sama dengan bawaan saveProduct()
// (lib/mock-db/products.ts) saat produk dibuat di OMS tanpa foto.
export const PLACEHOLDER_IMAGE = '/images/product-placeholder.png'

export type ImportIssue = {
  row?: number // nomor baris spreadsheet (baris judul = 1)
  sku?: string
  message: string
}

export type PlannedVariant = { name: string; sku: string; price: number; isDefault: boolean }

export type PlannedProduct = {
  sku: string
  name: string
  category: ProductCategory
  description: string
  berat: number
  minOrderQty: number
  price: number // harga jual (= promo_price)
  originalPrice?: number // harga coret, bila diisi
  variants: PlannedVariant[]
  // Produk PAKET: isinya (belum dicocokkan ke database). `berat` = berat 1 paket dari berat_gram.
  paket?: PlannedPaketItem[]
  // Produk KHUSUS ISI PAKET (kolom khusus_paket = ya): tak dijual satuan & tak tampil di toko, tapi
  // stoknya dihitung untuk paket. Harga/deskripsi boleh kosong (harga 0), nama → SKU,
  // kategori → ditebak dari awalan SKU. Lihat lib/khusus-paket.ts.
  khususPaket?: boolean
  // Kolom kena_ppn = ya → products.kena_ppn (hanya untuk ekspor FAT; harga tak berubah).
  kenaPpn?: boolean
  rows: number[]
}

// === Angka ===

// "Rp 25.000", "25.000", "25,000", "25000" → 25000. Pecahan ("25,5") dan teks lain → null.
// Google Sheets mengekspor nilai SEBAGAIMANA TAMPIL, jadi format mata uang ikut terbawa ke CSV.
export function parseWholeNumber(raw: string): number | null {
  const s = raw.replace(/rp\.?/gi, '').replace(/\s/g, '')
  if (!s) return null
  if (/^\d+$/.test(s)) return Number(s)
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''))
  return null
}

// === Kategori ===

function normalizeLabel(s: string): string {
  return s.trim().toLowerCase().replace(/[\s_]+/g, '-')
}

// Kategori era sebelum PR #111 → slug sekarang, sama dengan pemetaan migration
// 20261023120000_kategori_produk_baru. Sebagian (Benih Premium, Paket Berkebun) kini juga nama tampilan
// lagi sejak 3 Des 2026 — tetap dibiarkan, tak bentrok karena label dicocokkan lebih dulu.
const LEGACY_CATEGORY: Record<string, ProductCategory> = {
  'benih-premium': 'benih-bca',
  'pupuk-nutrisi': 'fertilizer',
  'peralatan-berkebun': 'garden-tools',
  'pot-polybag': 'pot',
  'paket-berkebun': 'paket',
}

// Menerima slug ("garden-tools"), label ("Garden Tools"), tulisan rapat tim ("GARDENTOOLS"), maupun
// label lama ("Peralatan Berkebun"), tanpa peduli huruf besar.
export function resolveCategory(raw: string): ProductCategory | null {
  const key = normalizeLabel(raw)
  const rapat = key.replace(/-/g, '')
  const found = PRODUCT_CATEGORIES.find(
    (c) => c.slug.replace(/-/g, '') === rapat || normalizeLabel(c.label).replace(/-/g, '') === rapat,
  )
  if (found) return found.slug as ProductCategory
  return LEGACY_CATEGORY[key] ?? null
}

// === Header ===

function headerKey(raw: string): string {
  return raw.replace(/^﻿/, '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

export type HeaderMap = Partial<Record<Column, number>>

export function mapHeader(header: string[]): { map: HeaderMap; issues: ImportIssue[] } {
  const map: HeaderMap = {}
  const issues: ImportIssue[] = []
  header.forEach((cell, i) => {
    const key = headerKey(cell)
    if ((IMPORT_COLUMNS as readonly string[]).includes(key)) {
      if (map[key as Column] !== undefined) issues.push({ row: 1, message: `Kolom "${key}" muncul dua kali.` })
      else map[key as Column] = i
    }
  })
  for (const col of map.khusus_paket === undefined ? REQUIRED_COLUMNS : REQUIRED_COLUMNS_KHUSUS) {
    if (map[col] === undefined) issues.push({ row: 1, message: `Kolom wajib "${col}" tidak ada di baris judul.` })
  }
  return { map, issues }
}

// Kategori produk khusus isi paket yang kolom kategorinya kosong, ditebak dari awalan SKU
// (angka jumlah di depan — "20POT-…" — diabaikan). null = tak dikenali → KATEGORI_KHUSUS_BAWAAN.
export const KATEGORI_KHUSUS_BAWAAN: ProductCategory = 'garden-tools'

const SKU_PREFIX_CATEGORY: Record<string, ProductCategory> = {
  PKT: 'paket',
  MT: 'media-tanam',
  NT: 'fertilizer',
  GT: 'garden-tools',
  POT: 'pot',
  BAG: 'bag',
  BCA: 'benih-bca',
  BNH: 'benih-bca',
  ABMC: 'hidroponik',
}

export function categoryFromSku(sku: string): ProductCategory | null {
  const prefix = sku.toUpperCase().replace(/^\d+/, '').split('-')[0]
  return SKU_PREFIX_CATEGORY[prefix] ?? null
}

// === Rencana dari baris ===

type RawRow = { row: number; get: (c: Column) => string }

function isYes(raw: string): boolean {
  return ['ya', 'y', 'yes', 'true', '1', 'utama', 'x', 'v', '✓'].includes(raw.trim().toLowerCase())
}

function isNo(raw: string): boolean {
  return ['', 'tidak', 'tdk', 't', 'no', 'n', 'false', '0', '-'].includes(raw.trim().toLowerCase())
}

// `notes` = catatan yang tidak menggagalkan produk (mis. berat_gram paket yang diabaikan).
export function buildPlan(rows: string[][]): { products: PlannedProduct[]; issues: ImportIssue[]; notes: ImportIssue[] } {
  const issues: ImportIssue[] = []
  const notes: ImportIssue[] = []
  if (rows.length === 0) return { products: [], issues: [{ message: 'Spreadsheet kosong.' }], notes }

  const { map, issues: headerIssues } = mapHeader(rows[0])
  if (headerIssues.length > 0) return { products: [], issues: headerIssues, notes }

  // Kelompokkan baris per sku_produk, urutan kemunculan dipertahankan.
  const groups = new Map<string, RawRow[]>()
  rows.slice(1).forEach((cells, i) => {
    const rowNumber = i + 2
    const get = (c: Column) => (map[c] === undefined ? '' : (cells[map[c]!] ?? '').trim())
    if (IMPORT_COLUMNS.every((c) => get(c) === '')) return // baris kosong
    const sku = get('sku_produk').toUpperCase()
    if (!sku) {
      issues.push({ row: rowNumber, message: 'sku_produk kosong.' })
      return
    }
    const list = groups.get(sku) ?? []
    list.push({ row: rowNumber, get })
    groups.set(sku, list)
  })

  const products: PlannedProduct[] = []
  const seenSkus = new Map<string, number>() // SKU (produk & varian) → baris pertama pemakainya

  const claimSku = (sku: string, row: number): boolean => {
    const prev = seenSkus.get(sku)
    if (prev !== undefined) {
      issues.push({ row, sku, message: `SKU ${sku} sudah dipakai di baris ${prev}. SKU produk dan varian harus unik.` })
      return false
    }
    seenSkus.set(sku, row)
    return true
  }

  for (const [sku, group] of groups) {
    const first = group[0]
    const before = issues.length
    const fail = (message: string, row = first.row) => issues.push({ row, sku, message })

    const skuErr = validateSkuFormat(sku)
    if (skuErr) fail(`${skuErr} (${sku}).`)
    claimSku(sku, first.row)

    // Data level produk: diambil dari baris pertama; baris lain boleh kosong, tapi bila diisi harus sama.
    for (const row of group.slice(1)) {
      for (const col of PRODUCT_LEVEL) {
        const v = row.get(col)
        if (v !== '' && v !== first.get(col)) {
          fail(`Kolom ${col} berbeda dari baris ${first.row} untuk produk yang sama ("${v}" vs "${first.get(col)}").`, row.row)
        }
      }
    }

    // Khusus isi paket: cukup SKU + berat. Yang lain opsional, tapi bila diisi tetap divalidasi.
    const khususPaket = isYes(first.get('khusus_paket'))

    // Penanda PPN: nilai yang bukan ya/tidak DITOLAK, bukan dianggap "tidak" — salah ketik di kolom
    // pajak lebih baik ketahuan saat impor daripada saat laporan FAT.
    const ppnRaw = first.get('kena_ppn')
    const kenaPpn = isYes(ppnRaw)
    if (!kenaPpn && !isNo(ppnRaw)) fail(`Kolom kena_ppn hanya boleh "ya" atau "tidak" (tertulis "${ppnRaw}").`)

    const name = first.get('nama_produk') || (khususPaket ? sku : '')
    const nameErr = validateName(name)
    if (nameErr) fail(nameErr + '.')

    // Khusus isi paket tak tampil di toko, jadi kategorinya tak penting (keputusan pemilik 3 Nov) —
    // tapi kolom DB wajib berisi kategori sah. Kosong → tebak dari awalan SKU, tak dikenal → bawaan.
    // Tim sales mengisinya sendiri di OMS saat produknya siap dijual satuan.
    const kategoriRaw = first.get('kategori')
    let category: ProductCategory | null
    if (kategoriRaw === '' && khususPaket) {
      category = categoryFromSku(sku)
      if (!category) {
        category = KATEGORI_KHUSUS_BAWAAN
        notes.push({ row: first.row, sku, message: `Kategori tak bisa ditebak dari awalan SKU — diisi ${KATEGORI_KHUSUS_BAWAAN}. Ubah di OMS bila produknya kelak dijual satuan.` })
      }
    } else {
      category = resolveCategory(kategoriRaw)
    }
    if (!category) {
      const options = PRODUCT_CATEGORIES.map((c) => c.label).join(', ')
      fail(`Kategori "${kategoriRaw}" tidak dikenal. Pilihan: ${options}.`)
    }

    const description = first.get('deskripsi')
    const descErr = khususPaket && description === '' ? undefined : validateDescription(description)
    if (descErr) fail(descErr + '.')

    // Produk paket = ada baris yang mengisi sku_isi. Beratnya tetap dari kolom berat_gram (berat
    // 1 paket utuh), sama seperti produk biasa — tidak dihitung dari isinya.
    const isPaket = group.some((r) => r.get('sku_isi') !== '')
    if (khususPaket && isPaket) fail('Produk khusus isi paket tidak boleh berupa paket (kosongkan sku_isi).')
    if (khususPaket && group.some((r) => r.get('nama_varian') !== '' || r.get('sku_varian') !== '')) {
      fail('Produk khusus isi paket tidak boleh bervarian.')
    }
    const berat = parseWholeNumber(first.get('berat_gram'))
    const beratErr =
      berat === null
        ? isPaket
          ? 'Berat (gram) wajib diisi angka bulat — berat 1 paket utuh, termasuk kemasan'
          : 'Berat (gram) wajib diisi angka bulat'
        : validateBerat(berat)
    if (beratErr) fail(beratErr + '.')

    const minRaw = first.get('min_beli')
    const minOrderQty = minRaw === '' ? 1 : parseWholeNumber(minRaw)
    const minErr = minOrderQty === null ? 'Minimal pembelian harus angka bulat' : validateMinOrderQty(minOrderQty)
    if (minErr) fail(minErr + '.')

    // Varian
    const variantRows = group.filter((r) => r.get('nama_varian') !== '' || r.get('sku_varian') !== '')
    const variants: PlannedVariant[] = []
    let price: number | null = null
    let paket: PlannedPaketItem[] | undefined

    if (isPaket) {
      if (group.some((r) => r.get('nama_varian') !== '' || r.get('sku_varian') !== '' || r.get('varian_utama') !== '')) {
        fail('Produk paket tidak boleh memakai kolom varian (nama_varian, sku_varian, varian_utama) — paket tidak bervarian. Tulis tiap isinya di sku_isi + jumlah_isi.')
      }
      // Harga satu untuk seluruh paket: baris isi berikutnya boleh kosong, tapi bila diisi harus sama.
      for (const r of group.slice(1)) {
        const v = r.get('harga_jual')
        if (v !== '' && v !== first.get('harga_jual')) {
          fail(`Kolom harga_jual berbeda dari baris ${first.row} untuk paket yang sama ("${v}" vs "${first.get('harga_jual')}"). Harga paket cukup di baris pertama.`, r.row)
        }
      }
      const parsed = parsePaketRows(
        sku,
        group.map((r) => ({ row: r.row, skuIsi: r.get('sku_isi'), jumlah: r.get('jumlah_isi') })),
      )
      issues.push(...parsed.issues)
      paket = parsed.items
      price = parseWholeNumber(first.get('harga_jual'))
      const priceErr = price === null ? 'Harga jual wajib diisi angka bulat' : validatePrice(price)
      if (priceErr) fail(priceErr + '.')
    } else if (variantRows.length === 0) {
      if (group.length > 1) fail(`sku_produk ${sku} muncul di ${group.length} baris tanpa varian. Isi nama_varian & sku_varian, atau hapus baris ganda.`)
      if (khususPaket && first.get('harga_jual') === '') {
        price = 0 // tak dijual satuan; harga diisi nanti bila produknya ditayangkan
      } else {
        price = parseWholeNumber(first.get('harga_jual'))
        const priceErr = price === null ? 'Harga jual wajib diisi angka bulat' : validatePrice(price)
        if (priceErr) fail(priceErr + '.')
      }
    } else {
      if (variantRows.length < group.length) fail('Produk bervarian: setiap barisnya wajib mengisi nama_varian dan sku_varian.')
      const defaults = variantRows.filter((r) => isYes(r.get('varian_utama')))
      if (defaults.length > 1) fail(`Varian utama lebih dari satu (baris ${defaults.map((r) => r.row).join(', ')}). Pilih satu.`)
      const defaultRow = defaults[0] ?? variantRows[0]

      for (const r of variantRows) {
        const vName = r.get('nama_varian')
        const vSku = r.get('sku_varian').toUpperCase()
        if (!vName) fail('nama_varian kosong.', r.row)
        else if (vName.length > VARIANT_NAME_MAX) fail(`nama_varian maksimal ${VARIANT_NAME_MAX} karakter.`, r.row)
        if (!vSku) fail('sku_varian kosong.', r.row)
        else {
          const vSkuErr = validateSkuFormat(vSku)
          if (vSkuErr) fail(`${vSkuErr} (${vSku}).`, r.row)
          claimSku(vSku, r.row)
        }
        const vPrice = parseWholeNumber(r.get('harga_jual'))
        const vPriceErr = vPrice === null ? 'Harga jual varian wajib diisi angka bulat' : validatePrice(vPrice)
        if (vPriceErr) fail(vPriceErr + '.', r.row)
        variants.push({ name: vName, sku: vSku, price: vPrice ?? 0, isDefault: r === defaultRow })
      }
      price = parseWholeNumber(defaultRow.get('harga_jual'))
    }

    const origRaw = first.get('harga_coret')
    let originalPrice: number | undefined
    if (origRaw !== '' && !(khususPaket && price === 0)) {
      const parsed = parseWholeNumber(origRaw)
      const origErr = parsed === null ? 'Harga coret harus angka bulat' : validateOriginalPrice(parsed, price ?? '')
      if (origErr) fail(origErr + '.')
      else originalPrice = parsed!
    }

    if (issues.length === before && category && berat !== null && minOrderQty !== null && price !== null) {
      products.push({
        sku,
        name,
        category,
        description,
        berat,
        minOrderQty,
        price,
        originalPrice,
        variants,
        ...(paket ? { paket } : {}),
        ...(khususPaket ? { khususPaket: true } : {}),
        ...(kenaPpn ? { kenaPpn: true } : {}),
        rows: group.map((r) => r.row),
      })
    }
  }

  return { products, issues, notes }
}

// === Foto ===

// `folder` = nama folder TEMPAT berkas berada (bukan path lengkap); `id` = kunci unik berkas di
// masukan (path sumber) — dua folder SKU boleh berisi berkas bernama sama. Tanpa `id` dipakai `name`.
export type PhotoFile = { name: string; folder?: string; id?: string }

export type PhotoOverflow = { sku: string; kept: string[]; dropped: string[] }

export type PhotoMatch = {
  bySku: Map<string, string[]> // SKU → id berkas, urut: utama, 2, 3, …
  issues: ImportIssue[] // menggagalkan produk
  warnings: ImportIssue[] // hanya diberitahukan
  unmatched: string[] // berkas foto yang tak cocok dengan SKU mana pun
  overflow: PhotoOverflow[] // produk yang fotonya lebih dari MAX_PRODUCT_IMAGES (sisanya tak dipasang)
}

// Berkas yang bukan foto produk (sampah sistem, spreadsheet, dsb.) diabaikan tanpa peringatan.
export function isPhotoName(name: string): boolean {
  if (name.startsWith('.') || name.startsWith('~$')) return false
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return PHOTO_EXTENSIONS.includes(ext)
}

// Nama berkas → SKU yang tertulis di nama + urutan foto. Pola yang dikenali (huruf besar/kecil &
// spasi bebas), dari unduhan folder Drive tim sales:
//   "BCA-BNCS-SLIMBEEN - Slide 3.png"   → BCA-BNCS-SLIMBEEN, 3
//   "BNH-TRG-RINGBRINJAL S10.png"       → BNH-TRG-RINGBRINJAL, 10
//   "BNH-001_2.jpg"                     → BNH-001, 2
//   "BNH-001.jpg"                       → BNH-001, 1
//   "Slide 2.png", "S2.png", "2.png"     → (tanpa SKU, ikut nama foldernya), 2
// Pola "S<angka>" mensyaratkan spasi sebelum S supaya SKU yang berakhiran "-S1" tak terbaca
// sebagai nomor slide.
//
// Akhiran salinan "(1)", "(2)" (Drive/Windows saat berkas yang sama diunggah dua kali, mis.
// "BCA-TMN-BABYCUKE S8(1).png" 23 Okt 2026) dibuang dulu dan ditandai `copy` — salinan dilewati
// bila aslinya ada (matchPhotos).
export function parsePhotoName(name: string): { sku: string; order: number; copy: boolean } {
  let stem = name.slice(0, name.lastIndexOf('.')).trim().replace(/\s+/g, ' ').toUpperCase()
  const copy = /\s?\(\d+\)$/.test(stem)
  if (copy) stem = stem.replace(/\s?\(\d+\)$/, '').trim()
  const m =
    stem.match(/^(?:(.+?)\s*-?\s*)?SLIDE\s?(\d+)$/) ??
    stem.match(/^(?:(.+?)\s)?S\s?(\d+)$/) ??
    stem.match(/^(.+?)_(\d+)$/) ??
    stem.match(/^()(\d+)$/)
  return m ? { sku: (m[1] ?? '').trim(), order: Number(m[2]), copy } : { sku: stem, order: 1, copy }
}

// `reportMissing`: catat SKU yang tak punya foto sama sekali. Dimatikan di mode --foto-saja, di mana
// daftar SKU adalah SELURUH produk di database dan wajar sebagian besar tak ikut dikirimi foto.
//
// SKU sebuah foto: nama FOLDER-nya bila folder itu bernama SKU yang dikenal (struktur Drive tim sales
// 2026-10-23: satu folder per SKU), selain itu SKU di awal nama berkas. Folder SKU yang berisi foto
// ber-SKU lain hampir pasti salah taruh → kesalahan, produk itu tidak diberi foto.
export function matchPhotos(files: PhotoFile[], productSkus: string[], opts: { reportMissing?: boolean } = {}): PhotoMatch {
  const reportMissing = opts.reportMissing ?? true
  const skus = new Set(productSkus.map((s) => s.toUpperCase()))
  const slots = new Map<string, Map<number, string>>() // SKU → (urutan → id berkas)
  const labels = new Map<string, string>() // id berkas → nama untuk laporan
  const copies = new Set<string>() // id berkas yang bertanda salinan "(1)"
  const issues: ImportIssue[] = []
  const warnings: ImportIssue[] = []
  const unmatched: string[] = []

  for (const file of files) {
    if (!isPhotoName(file.name)) continue
    const id = file.id ?? file.name
    const label = file.folder ? `${file.folder}/${file.name}` : file.name
    labels.set(id, label)
    const parsed = parsePhotoName(file.name)
    const folderSku = file.folder?.trim().toUpperCase()
    let sku = parsed.sku
    if (folderSku && skus.has(folderSku)) {
      // Nama berkas yang memuat SKU lain ("BCA-MLN-RINGMELO S1" di folder BCA-MLN-SUNMELO).
      // Nama tanpa SKU sama sekali ("Slide 1.png", "1.jpg") tetap diterima mengikuti foldernya.
      if (parsed.sku !== folderSku && skus.has(parsed.sku)) {
        issues.push({ sku: folderSku, message: `${label}: nama berkas menyebut SKU ${parsed.sku}, tapi ada di folder ${folderSku}. Pindahkan ke folder yang benar.` })
        continue
      }
      sku = folderSku
    }
    if (!skus.has(sku)) {
      unmatched.push(label)
      continue
    }
    const map = slots.get(sku) ?? new Map<number, string>()
    if (parsed.copy) copies.add(id)
    const existing = map.get(parsed.order)
    if (existing) {
      // Salinan "(1)" kalah dari aslinya — bukan kesalahan, cukup dicatat.
      if (copies.has(id) !== copies.has(existing)) {
        const [kept, dropped] = copies.has(id) ? [existing, id] : [id, existing]
        map.set(parsed.order, kept)
        warnings.push({ sku, message: `Salinan ${labels.get(dropped)} dilewati; dipakai ${labels.get(kept)}.` })
        continue
      }
      issues.push({ sku, message: `Dua foto untuk urutan ${parsed.order}: ${labels.get(existing)} dan ${label}. Hapus salah satu.` })
      continue
    }
    map.set(parsed.order, id)
    slots.set(sku, map)
  }

  const bySku = new Map<string, string[]>()
  const overflow: PhotoOverflow[] = []
  for (const sku of skus) {
    const map = slots.get(sku)
    if (!map || map.size === 0) {
      // Bukan kesalahan: produk tetap masuk dengan logo Infarm, fotonya menyusul.
      if (reportMissing) {
        warnings.push({
          sku,
          message: `Belum ada foto — tampil dengan logo Infarm. Susulkan fotonya lewat mode --foto-saja atau OMS → Produk → Edit.`,
        })
      }
      continue
    }
    const ordered = [...map.entries()].sort((a, b) => a[0] - b[0]).map(([, id]) => id)
    // Lebih dari batas: urutan terkecil yang dipasang, sisanya dilaporkan (keputusan pemilik
    // 2026-10-23) — menolak seluruh produk hanya karena satu slide berlebih tak sepadan.
    if (ordered.length > MAX_PRODUCT_IMAGES) {
      overflow.push({
        sku,
        kept: ordered.slice(0, MAX_PRODUCT_IMAGES).map((id) => labels.get(id)!),
        dropped: ordered.slice(MAX_PRODUCT_IMAGES).map((id) => labels.get(id)!),
      })
      ordered.length = MAX_PRODUCT_IMAGES
    }
    // Tanpa foto urutan 1, foto berikutnya naik menjadi foto utama — tak perlu menggagalkan produk,
    // cukup diberitahukan supaya tim sales tahu foto mana yang tampil di katalog.
    if (!map.has(1)) {
      warnings.push({ sku, message: `Foto urutan 1 tidak ada; ${labels.get(ordered[0])} dipakai sebagai foto utama.` })
    }
    bySku.set(sku, ordered)
  }

  return { bySku, issues, warnings, unmatched, overflow }
}

// === --kecuali: SKU yang sengaja ditahan ===

// Pola SKU dari --kecuali=NT-POC-*,PKT-POC*,BNH-001. `*` = karakter apa pun (boleh kosong);
// huruf besar/kecil diabaikan. Dipakai untuk menahan sekelompok produk yang belum diputuskan
// (mis. POC 23 Okt 2026) tanpa harus menghapus barisnya dari spreadsheet tim sales.
export function skuMatchesAny(sku: string, patterns: string[]): boolean {
  const s = sku.toUpperCase()
  return patterns.some((p) => {
    const body = p
      .toUpperCase()
      .split('*')
      .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')
    return new RegExp(`^${body}$`).test(s)
  })
}

// === Mode --foto-saja: foto susulan untuk produk yang SUDAH ada ===

export type ExistingProduct = { id: string; sku: string; image_url: string | null; images: string[] | null }

export type PhotoUpdate = { id: string; sku: string; files: string[]; replacing: boolean }

// Produk dianggap sudah berfoto bila galerinya berisi, atau foto utamanya bukan logo Infarm.
export function hasRealPhoto(p: Pick<ExistingProduct, 'image_url' | 'images'>): boolean {
  if ((p.images ?? []).length > 0) return true
  const url = p.image_url?.trim()
  return Boolean(url) && url !== PLACEHOLDER_IMAGE
}

// Memasangkan foto yang dikirim dengan produk di database (per SKU produk). Produk yang sudah
// berfoto DILEWATI kecuali `overwrite` — mengganti foto yang sudah tampil di toko harus disengaja,
// bukan efek samping folder foto yang tercampur. `overwrite`: true = semua (--timpa), atau daftar
// SKU tertentu (--timpa=SKU1,SKU2) supaya ZIP lengkap yang diunduh ulang hanya mengganti produk itu.
export function planPhotoUpdates(
  bySku: Map<string, string[]>,
  existing: ExistingProduct[],
  overwrite: boolean | Set<string>,
): { updates: PhotoUpdate[]; skipped: ImportIssue[] } {
  const bySkuDb = new Map(existing.map((p) => [p.sku.toUpperCase(), p]))
  const updates: PhotoUpdate[] = []
  const skipped: ImportIssue[] = []
  for (const [sku, files] of bySku) {
    const p = bySkuDb.get(sku)
    if (!p) continue // tak mungkin: SKU berasal dari database
    const replacing = hasRealPhoto(p)
    const mayReplace = overwrite === true || (overwrite instanceof Set && overwrite.has(sku))
    if (replacing && !mayReplace) {
      skipped.push({ sku, message: `Sudah punya foto — dilewati. Tambahkan --timpa=${sku} untuk mengganti fotonya.` })
      continue
    }
    updates.push({ id: p.id, sku, files, replacing })
  }
  return { updates, skipped }
}
