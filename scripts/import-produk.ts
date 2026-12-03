// scripts/import-produk.ts
// Impor produk massal dari spreadsheet (+ foto) langsung ke Supabase, dijalankan di laptop admin.
// Vercel TIDAK terlibat: foto diolah & diunggah dari laptop ke Supabase Storage, data ditulis
// langsung ke database. Panduan lengkap: docs/impor-produk.md.
//
//   npm run impor-produk -- "<paket.zip | folder | produk.csv | produk.xlsx>" [masukan lain…]
//   npm run impor-produk -- "<…>" --simpan            ← benar-benar menyimpan
//   npm run impor-produk -- "<…>" --simpan --tampilkan  ← produk langsung tampil di toko
//   npm run impor-produk -- "<…>" --kecuali=NT-POC-*,PKT-POC*   ← tahan SKU tertentu (tak disimpan)
//   npm run impor-produk -- "<folder/zip foto>" --foto-saja [--simpan] [--timpa[=SKU1,SKU2]]
//                                                   ← foto susulan untuk produk yang sudah ada
//   … --foto-saja --simpan --tampilkan              ← + tampilkan produk yang fotonya terpasang
//                                                     (hanya yang stoknya > 0 atau produk paket)
//   npm run impor-produk -- "<isi-paket.csv>" --isi-paket-saja [--simpan]
//                                                   ← jadikan produk yang sudah ada sebagai paket
//   … --target=preview                              ← tulis ke database PREVIEW (.env.migration.local)
//   … --target=preview --situs=https://<preview>.vercel.app   ← + segarkan cache situs preview itu
//   npm run impor-produk -- --segarkan-saja [--target=preview --situs=…]   ← cache toko saja
//
// Setelah --simpan berhasil menulis, cache toko (beranda, katalog, detail produk) disegarkan
// otomatis lewat POST /api/revalidate/products — sama dengan npm run impor-harga. Tanpa ini,
// halaman detail produk bisa menampilkan foto/data lama karena skrip menulis ke database tanpa
// melewati Next.js (kasus 27 Okt 2026: foto Labu Air tampil di katalog, detail masih logo).
//
// Produk PAKET (bundle) ikut diimpor dari spreadsheet yang sama: satu baris per isi paket (kolom
// sku_isi + jumlah_isi), tanpa varian, tanpa baris stok gudang, berat = berat_gram (1 paket utuh) —
// lib/product-import/paket.ts. Butuh tabel product_paket_items (migration 20261027120000, PR #117).
//
// Foto boleh menyusul: produk tanpa foto disimpan dengan logo Infarm sebagai foto, lalu fotonya
// dikirim belakangan dengan --foto-saja. Foto dikenali dari folder per SKU ("BCA-BNCS-SLIMBEEN/…
// - Slide 1.png", "… S1.png") atau dari nama berkas ("SKU.jpg", "SKU_2.jpg") — lib/product-import/
// plan.ts → parsePhotoName/matchPhotos. ZIP yang sama aman dijalankan ulang: produk yang sudah
// berfoto dilewati kecuali --timpa (semua) atau --timpa=SKU (produk tertentu). Lebih dari 12 slide →
// 12 pertama dipasang, sisanya dicatat di laporan.
//
// Tanpa --simpan skrip HANYA memeriksa (spreadsheet, foto, SKU ganda di database) dan tidak
// mengubah apa pun. Laporan ditulis ke layar dan ke berkas laporan-impor-*.txt di samping masukan
// pertama, supaya bisa diteruskan apa adanya ke tim sales.
//
// Yang ditulis per produk, sama dengan produk yang dibuat lewat OMS (lib/mock-db/products.ts →
// saveProduct, lib/mock-db/variants.ts → createVariant):
//   1. foto → WebP maks. 1200 px → Storage `product-images/products/<uuid>.webp`, cache 1 tahun,
//      + thumbnail 400 px di `thumbs/<uuid>.webp` (src/lib/product-thumb.ts; gagal = peringatan saja)
//   2. baris `products` (badge "Baru", stok 0, `archived` = true kecuali --tampilkan)
//   3. baris `product_variants` (stok 0)
//   4. baris `product_stock_per_warehouse` stok 0 di gudang default
//   (produk paket: tanpa langkah 3 & 4; gantinya baris `product_paket_items` per isi paket)
// Stok SENGAJA 0: diisi tim gudang lewat OMS → Kelola Stok Gudang, yang sekaligus mencatat riwayat
// mutasinya. Produk disembunyikan secara bawaan supaya pembeli tak melihat deretan "stok habis";
// tampilkan lewat OMS → Produk → Pulihkan setelah stoknya terisi.
//
// Bila satu langkah gagal, produk itu dibatalkan seluruhnya (baris & foto yang sudah terunggah
// dihapus) dan skrip lanjut ke produk berikutnya.

import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { unzipSync } from 'fflate'
import sharp from 'sharp'
import {
  buildPlan,
  isPhotoName,
  matchPhotos,
  planPhotoUpdates,
  skuMatchesAny,
  PLACEHOLDER_IMAGE,
  type ExistingProduct,
  type ImportIssue,
  type PhotoOverflow,
  type PlannedProduct,
} from '@/lib/product-import/plan'
import {
  buildIsiPaketPlan,
  formatBerat,
  planIsiPaket,
  resolvePaketItems,
  type IsiPaketTarget,
  type ResolvedPaketItem,
  type SkuInfo,
} from '@/lib/product-import/paket'
import { MAX_PRODUCT_IMAGES } from '@/lib/product-validation'
import { readSheet } from '@/lib/product-import/sheet-reader'
import { thumbPath } from '@/lib/product-thumb'
import { buatThumbnail } from './lib/thumbnail'

const BUCKET = 'product-images'
const FOLDER = 'products'
// Sama dengan IMAGE_CACHE_SECONDS di src/lib/mock-db/products.ts (tak diimpor: berkas itu
// 'server-only').
const CACHE_SECONDS = '31536000'
const PHOTO_MAX_PX = 1200
const PHOTO_QUALITY = 82
const PHOTO_INPUT_MAX_BYTES = 25 * 1024 * 1024

const args = process.argv.slice(2)
const SAVE = args.includes('--simpan')
const REFRESH_ONLY = args.includes('--segarkan-saja')
const DEFAULT_SITE = 'https://shop.infarm.co.id'
// Situs yang cache-nya disegarkan. Production: bawaan shop.infarm.co.id. Preview: wajib --situs=
// (URL preview berbeda per branch) — tanpa itu penyegaran dilewati dengan pesan.
const SITE_ARG = args.find((a) => a.startsWith('--situs='))?.slice('--situs='.length)
const SHOW = args.includes('--tampilkan')
const SKIP_INVALID = args.includes('--lewati-salah')
const PHOTOS_ONLY = args.includes('--foto-saja')
const ISI_PAKET_ONLY = args.includes('--isi-paket-saja')
// --target=preview → database preview (.env.migration.local); bawaan production (.env.local).
const TARGET = (args.find((a) => a.startsWith('--target='))?.slice('--target='.length) ?? 'production').trim().toLowerCase()
// --kecuali=NT-POC-*,PKT-POC* = SKU yang ditahan: tak disimpan & kesalahannya tak menghalangi yang lain.
const EXCLUDE = (args.find((a) => a.startsWith('--kecuali='))?.slice('--kecuali='.length) ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
// --timpa = ganti foto SEMUA produk yang dikirimi foto; --timpa=SKU1,SKU2 = hanya produk itu.
const OVERWRITE: boolean | Set<string> = (() => {
  const flag = args.find((a) => a === '--timpa' || a.startsWith('--timpa='))
  if (!flag) return false
  if (flag === '--timpa') return true
  return new Set(flag.slice('--timpa='.length).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))
})()
const inputs = args.filter((a) => !a.startsWith('--'))

// === Laporan ===
const lines: string[] = []
function say(line = '') {
  lines.push(line)
  console.log(line)
}
function formatIssue(i: ImportIssue): string {
  const where = [i.row ? `baris ${i.row}` : '', i.sku ?? ''].filter(Boolean).join(' · ')
  return `  - ${where ? `[${where}] ` : ''}${i.message}`
}
function kb(n: number): string {
  return `${Math.round(n / 1024)} KB`
}

// === Masukan: ZIP, folder, atau berkas ===
// `folder` = nama folder tempat berkas berada — di struktur Drive tim sales, nama folder = SKU.
type Entry = { name: string; folder?: string; source: string; read: () => Uint8Array }

function collect(path: string): Entry[] {
  const abs = resolve(path)
  if (!existsSync(abs)) throw new Error(`Tidak ditemukan: ${path}`)
  if (statSync(abs).isDirectory()) {
    return readdirSync(abs, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => {
        const full = join(d.parentPath, d.name)
        return { name: d.name, folder: basename(d.parentPath), source: full, read: () => new Uint8Array(readFileSync(full)) }
      })
  }
  if (extname(abs).toLowerCase() === '.zip') {
    const files = unzipSync(new Uint8Array(readFileSync(abs)))
    return Object.entries(files)
      .filter(([p]) => !p.endsWith('/') && !p.startsWith('__MACOSX/'))
      .map(([p, bytes]) => {
        const dir = dirname(p)
        return { name: basename(p), folder: dir === '.' ? undefined : basename(dir), source: `${basename(abs)}/${p}`, read: () => bytes }
      })
  }
  return [{ name: basename(abs), folder: basename(dirname(abs)), source: abs, read: () => new Uint8Array(readFileSync(abs)) }]
}

function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return out
}

// === Database tujuan ===
// production (bawaan) = .env.local (NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY);
// preview = .env.migration.local (TARGET_SUPABASE_URL + TARGET_SERVICE_ROLE_KEY), berkas yang sama
// dengan yang dipakai saat menyinkronkan migration ke preview. Kunci TIDAK pernah dicetak; spanduk
// TARGET hanya menyebut host supaya laporan jelas ditulis ke database mana.
function connect(): { supabase: Supabase; banner: string } {
  let url: string | undefined
  let key: string | undefined
  if (TARGET === 'preview') {
    if (!existsSync('.env.migration.local')) {
      throw new Error('--target=preview butuh berkas .env.migration.local (TARGET_SUPABASE_URL, TARGET_SERVICE_ROLE_KEY) di folder repo.')
    }
    const env = readEnvFile('.env.migration.local')
    url = env.TARGET_SUPABASE_URL
    key = env.TARGET_SERVICE_ROLE_KEY
    if (!url || !key) throw new Error('.env.migration.local belum berisi TARGET_SUPABASE_URL dan TARGET_SERVICE_ROLE_KEY.')
  } else if (TARGET === 'production') {
    const env = readEnvFile('.env.local')
    url = env.NEXT_PUBLIC_SUPABASE_URL
    key = env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) throw new Error('.env.local belum berisi NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY.')
  } else {
    throw new Error(`--target=${TARGET} tidak dikenal. Pilihan: preview, production.`)
  }
  let host: string
  try {
    host = new URL(url).host
  } catch {
    throw new Error(`URL Supabase di berkas env tidak valid.`)
  }
  return {
    supabase: createClient(url, key, { auth: { persistSession: false } }),
    banner: `TARGET: ${TARGET === 'preview' ? 'PREVIEW' : 'PRODUCTION'} (${host})`,
  }
}

// === Produk paket: tabel & pencarian SKU isi ===

const PAKET_TABLE_MISSING =
  'tabel product_paket_items belum ada — jalankan migration 20261027120000_produk_paket (PR #117) di database target'

// null = tabel ada; selain itu pesan kesalahan siap tampil.
async function checkPaketTable(supabase: Supabase): Promise<string | null> {
  const { error } = await supabase.from('product_paket_items').select('id', { head: true, count: 'exact' }).limit(1)
  if (!error) return null
  if (error.code === '42P01' || error.code === 'PGRST205') return PAKET_TABLE_MISSING
  return `Gagal membaca product_paket_items: ${error.message}`
}

type ComponentIds = { productId: string; variantId?: string }

function chunks<T>(list: T[], size = 200): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// SELECT … WHERE kolom IN (…) dipecah per 200 nilai supaya URL PostgREST tak kepanjangan.
async function selectIn<T>(supabase: Supabase, table: string, columns: string, column: string, values: string[]): Promise<T[]> {
  const out: T[] = []
  for (const part of chunks([...new Set(values)])) {
    const { data, error } = await supabase.from(table).select(columns).in(column, part)
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') throw new Error(PAKET_TABLE_MISSING)
      throw new Error(`baca ${table}: ${error.message}`)
    }
    out.push(...((data ?? []) as T[]))
  }
  return out
}

type ProductRow = { id: string; sku: string; name?: string; berat: number | null }
type VariantRow = { id: string; sku: string; product_id: string }

// SKU isi paket di database → SkuInfo (untuk resolvePaketItems) + id produk/varian (untuk disimpan).
async function loadSkuInfo(supabase: Supabase, skus: string[]): Promise<{ info: Map<string, SkuInfo>; ids: Map<string, ComponentIds> }> {
  const info = new Map<string, SkuInfo>()
  const ids = new Map<string, ComponentIds>()
  if (skus.length === 0) return { info, ids }
  const byProductSku = await selectIn<ProductRow>(supabase, 'products', 'id, sku, berat', 'sku', skus)
  const byVariantSku = await selectIn<VariantRow>(supabase, 'product_variants', 'id, sku, product_id', 'sku', skus)
  const parents = await selectIn<ProductRow>(supabase, 'products', 'id, sku, berat', 'id', byVariantSku.map((v) => v.product_id))
  const products = new Map([...byProductSku, ...parents].map((p) => [p.id, p]))
  const productIds = [...products.keys()]
  const allVariants = await selectIn<VariantRow>(supabase, 'product_variants', 'id, sku, product_id', 'product_id', productIds)
  const paketRows = await selectIn<{ paket_id: string }>(supabase, 'product_paket_items', 'paket_id', 'paket_id', productIds)
  const pakets = new Set(paketRows.map((r) => r.paket_id))
  const variantSkusOf = (productId: string) => allVariants.filter((v) => v.product_id === productId).map((v) => v.sku.toUpperCase())

  for (const p of byProductSku) {
    const sku = p.sku.toUpperCase()
    info.set(sku, { productSku: sku, berat: p.berat, variantSkus: variantSkusOf(p.id), isPaket: pakets.has(p.id), source: 'database' })
    ids.set(sku, { productId: p.id })
  }
  for (const v of byVariantSku) {
    const sku = v.sku.toUpperCase()
    const parent = products.get(v.product_id)
    if (!parent || info.has(sku)) continue
    info.set(sku, {
      productSku: parent.sku.toUpperCase(),
      variantSku: sku,
      berat: parent.berat,
      variantSkus: variantSkusOf(parent.id),
      isPaket: pakets.has(parent.id),
      source: 'database',
    })
    ids.set(sku, { productId: parent.id, variantId: v.id })
  }
  return { info, ids }
}

function paketItemLines(items: ResolvedPaketItem[]): string[] {
  return items.map((i) => {
    const what = i.variantSku ? `varian dari ${i.productSku}` : 'produk'
    const from = i.source === 'spreadsheet' ? ', baru dari spreadsheet ini' : ''
    const berat = i.berat ? `${formatBerat(i.berat)}/pcs` : 'berat belum diisi'
    return `      · ${i.sku} ×${i.quantity} (${what}, ${berat}${from})`
  })
}

// "; jumlah berat isi 1,2 kg" — pembanding untuk berat paket isian tim sales (bukan beratnya).
function pembandingBerat(beratIsi: number | null): string {
  return beratIsi ? `; jumlah berat isi ${formatBerat(beratIsi)}` : ''
}

function mb(n: number): string {
  return `${(n / 1024 / 1024).toLocaleString('id-ID', { maximumFractionDigits: 1 })} MB`
}

async function processPhoto(bytes: Uint8Array): Promise<Buffer> {
  if (bytes.byteLength > PHOTO_INPUT_MAX_BYTES) {
    throw new Error(`terlalu besar (${mb(bytes.byteLength)}, maks. ${mb(PHOTO_INPUT_MAX_BYTES)}) — kecilkan/ekspor ulang lalu kirim lagi`)
  }
  return sharp(bytes, { failOn: 'error' })
    .rotate() // ikuti orientasi EXIF dari kamera HP
    .resize({ width: PHOTO_MAX_PX, height: PHOTO_MAX_PX, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: PHOTO_QUALITY })
    .toBuffer()
}

// === Foto yang gagal diolah ===
// Satu foto yang gagal (terlalu besar / rusak) TIDAK menggagalkan produknya: foto itu dilewati,
// dicatat di laporan bagian "Foto gagal diunggah", dan foto lain produk itu tetap dipasang. Bila
// semua fotonya gagal, produk tetap masuk dengan logo Infarm (impor) / dibiarkan (foto susulan).
type FailedPhoto = { sku: string; file: string; reason: string; wasMain: boolean }
const failedPhotos: FailedPhoto[] = []
const sizes = { before: 0, after: 0 }

async function processFiles(sku: string, ids: string[], entries: Map<string, Entry>): Promise<Buffer[]> {
  const out: Buffer[] = []
  for (const [i, id] of ids.entries()) {
    const entry = entries.get(id)!
    const label = entry.folder ? `${entry.folder}/${entry.name}` : entry.name
    try {
      const bytes = entry.read()
      const webp = await processPhoto(bytes)
      sizes.before += bytes.byteLength
      sizes.after += webp.byteLength
      out.push(webp)
    } catch (err) {
      const msg = (err as Error).message
      const reason = msg.startsWith('terlalu besar') ? msg : `tidak bisa dibaca (${msg}) — simpan ulang sebagai JPG/PNG`
      failedPhotos.push({ sku, file: label, reason, wasMain: i === 0 })
    }
  }
  return out
}

function reportFailed() {
  if (failedPhotos.length === 0) return
  say()
  say(`Foto gagal diunggah (${failedPhotos.length}) — dilewati, foto lain produknya tetap dipasang:`)
  for (const f of failedPhotos) {
    const utama = f.wasMain ? ' (foto utama — foto berikutnya dipakai sebagai foto utama)' : ''
    say(`  - [${f.sku}] ${f.file}: ${f.reason}${utama}`)
  }
  // Produk yang sebagian fotonya masuk dianggap SUDAH berfoto pada jalankan berikutnya, jadi foto
  // perbaikannya hanya terpasang dengan --timpa untuk SKU itu.
  const skus = [...new Set(failedPhotos.map((f) => f.sku))].join(',')
  say(`  Setelah fotonya diperbaiki, kirim ulang dengan: --foto-saja --simpan --timpa=${skus}`)
}

// === Segarkan cache toko ===
// Pola sama dengan refreshStorefront di scripts/impor-harga.ts. true bila berhasil.
async function refreshStorefront(): Promise<boolean> {
  const preview = TARGET === 'preview'
  const site = (SITE_ARG ?? (preview ? '' : DEFAULT_SITE)).replace(/\/$/, '')
  const fallback = [
    '   Langkah gantinya (pilih salah satu):',
    '   • OMS → Produk → buka produk mana saja → Simpan tanpa mengubah apa pun, atau',
    `   • perbaiki penyebabnya lalu jalankan: npm run impor-produk -- --segarkan-saja${preview ? ' --target=preview --situs=<url preview>' : ''}`,
  ]
  if (!site) {
    say('⚠️  Cache toko BELUM disegarkan: untuk --target=preview tambahkan --situs=https://<url preview>.vercel.app.')
    fallback.forEach((l) => say(l))
    return false
  }
  const env = { ...readEnvFile('.env.local'), ...(preview && existsSync('.env.migration.local') ? readEnvFile('.env.migration.local') : {}) }
  const secret = preview ? (env.PREVIEW_CRON_SECRET ?? env.CRON_SECRET) : env.CRON_SECRET
  const bypass = env.VERCEL_AUTOMATION_BYPASS_SECRET
  if (!secret) {
    say(
      preview
        ? '⚠️  Cache toko BELUM disegarkan: PREVIEW_CRON_SECRET / CRON_SECRET tidak ada di .env.migration.local maupun .env.local.'
        : '⚠️  Cache toko BELUM disegarkan: CRON_SECRET tidak ada di .env.local (salin dari Vercel → Settings → Environment Variables).',
    )
    fallback.forEach((l) => say(l))
    return false
  }
  try {
    // redirect manual: halaman login Vercel Authentication (302) tak boleh terbaca sebagai sukses.
    const res = await fetch(`${site}/api/revalidate/products`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        authorization: `Bearer ${secret}`,
        ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}),
      },
    })
    const body = res.ok ? ((await res.json().catch(() => null)) as { success?: boolean } | null) : null
    if (body?.success) {
      say(`✓ Cache toko disegarkan (${site}) — beranda, katalog & detail produk menampilkan data terbaru.`)
      return true
    }
    const hint =
      res.status === 401
        ? `CRON_SECRET berbeda dengan di Vercel${preview ? ' (env Preview)' : ''}, atau situs dilindungi Vercel Authentication`
        : res.status >= 300 && res.status < 400
          ? 'situs dilindungi Vercel Authentication — isi VERCEL_AUTOMATION_BYPASS_SECRET'
          : res.status === 404
            ? 'endpoint belum ter-deploy di situs ini'
            : res.status === 500
              ? `CRON_SECRET belum di-set di env Vercel${preview ? ' Preview' : ''}`
              : `HTTP ${res.status}`
    say(`⚠️  Cache toko BELUM disegarkan: ${hint}.`)
  } catch (e) {
    say(`⚠️  Cache toko BELUM disegarkan: ${e instanceof Error ? e.message : String(e)}.`)
  }
  fallback.forEach((l) => say(l))
  return false
}

async function main() {
  if (REFRESH_ONLY) {
    // exitCode, bukan process.exit: keluar paksa saat koneksi fetch masih ditutup memicu
    // "Assertion failed … UV_HANDLE_CLOSING" di Node Windows.
    process.exitCode = (await refreshStorefront()) ? 0 : 1
    return
  }
  if (inputs.length === 0) {
    console.log('Pemakaian: npm run impor-produk -- "<paket.zip | folder | produk.csv>" [--simpan] [--tampilkan]')
    console.log('           npm run impor-produk -- "<folder/zip foto>" --foto-saja [--simpan] [--timpa]')
    console.log('           npm run impor-produk -- "<isi-paket.csv>" --isi-paket-saja [--simpan]')
    console.log('           tambahkan --target=preview untuk menulis ke database preview')
    process.exit(1)
  }
  if (PHOTOS_ONLY && ISI_PAKET_ONLY) {
    console.log('❌ --foto-saja dan --isi-paket-saja tidak bisa dipakai bersamaan.')
    process.exit(1)
  }
  const db = connect()
  say(db.banner)
  if (PHOTOS_ONLY) return photosOnly(db.supabase)
  if (ISI_PAKET_ONLY) return isiPaketOnly(db.supabase)
  const supabase = db.supabase

  say(`Impor produk — ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`)
  say(SAVE ? `Mode: SIMPAN (produk ${SHOW ? 'langsung tampil' : 'disembunyikan'} di toko)` : 'Mode: PERIKSA SAJA (tidak ada yang disimpan)')
  say()

  // 1. Kumpulkan berkas
  const entries = inputs.flatMap(collect)
  const sheet = pickSheet(entries)
  if (!sheet) return finish(1)
  const photoEntries = new Map<string, Entry>()
  for (const e of entries) if (isPhotoName(e.name)) photoEntries.set(e.source, e)
  say(`Spreadsheet: ${sheet.source}`)
  say(`Foto ditemukan: ${photoEntries.size} berkas`)
  say()

  // 2. Rencana dari spreadsheet + pencocokan foto
  const plan = buildPlan(readSheet(sheet.name, sheet.read()))
  // Produk yang ditahan (--kecuali) dipisah SEBELUM pemeriksaan lain: tak disimpan, tak diberi foto,
  // dan kesalahannya hanya dicatat di bagian "Ditahan" supaya tak menghalangi produk lain.
  const held = new Map<string, number>() // SKU → jumlah kesalahan
  const isHeld = (sku: string | undefined) => Boolean(sku) && EXCLUDE.length > 0 && skuMatchesAny(sku!, EXCLUDE)
  for (const p of plan.products) if (isHeld(p.sku)) held.set(p.sku, held.get(p.sku) ?? 0)
  for (const i of plan.issues) if (isHeld(i.sku)) held.set(i.sku!, (held.get(i.sku!) ?? 0) + 1)
  const products = plan.products.filter((p) => !isHeld(p.sku))
  const issues = plan.issues.filter((i) => !isHeld(i.sku))
  const photos = matchPhotos(
    [...photoEntries.values()].map((e) => ({ name: e.name, folder: e.folder, id: e.source })),
    products.map((p) => p.sku),
  )
  const blocked = new Map<string, ImportIssue[]>() // SKU → kesalahan
  const block = (i: ImportIssue) => {
    const key = i.sku ?? '(umum)'
    blocked.set(key, [...(blocked.get(key) ?? []), i])
  }
  photos.issues.forEach(block)

  // 3. SKU yang sudah ada di database
  const allSkus = products.flatMap((p) => [p.sku, ...p.variants.map((v) => v.sku)])
  if (allSkus.length > 0) {
    const [{ data: pRows, error: pErr }, { data: vRows, error: vErr }] = await Promise.all([
      supabase.from('products').select('sku').in('sku', allSkus),
      supabase.from('product_variants').select('sku').in('sku', allSkus),
    ])
    if (pErr || vErr) {
      say(`❌ Gagal membaca database: ${(pErr ?? vErr)!.message}`)
      return finish(1)
    }
    const taken = new Set([...(pRows ?? []), ...(vRows ?? [])].map((r: { sku: string }) => r.sku.toUpperCase()))
    for (const p of products) {
      for (const sku of [p.sku, ...p.variants.map((v) => v.sku)]) {
        if (taken.has(sku)) {
          const hint = p.paket ? ' Untuk menjadikan produk yang sudah ada sebagai paket, pakai --isi-paket-saja.' : ''
          block({ sku: p.sku, row: p.rows[0], message: `SKU ${sku} sudah ada di database. Produk yang sudah ada diubah lewat OMS, bukan impor.${hint}` })
        }
      }
    }
  }

  // 3b. Isi produk paket: dicocokkan dengan database, lalu dengan produk non-paket di spreadsheet
  // yang sama (disimpan lebih dulu pada jalankan ini). Berat paket = berat_gram di spreadsheet;
  // jumlah berat isi hanya pembanding di laporan.
  const paketResolved = new Map<string, { items: ResolvedPaketItem[]; beratIsi: number | null }>()
  let componentIds = new Map<string, ComponentIds>()
  const pakets = products.filter((p) => p.paket)
  if (pakets.length > 0) {
    const tableErr = await checkPaketTable(supabase)
    if (tableErr) {
      say(`❌ ${tableErr}`)
      return finish(1)
    }
    let dbInfo: Map<string, SkuInfo>
    try {
      const loaded = await loadSkuInfo(supabase, pakets.flatMap((p) => p.paket!.map((i) => i.sku)))
      dbInfo = loaded.info
      componentIds = loaded.ids
    } catch (err) {
      say(`❌ Gagal membaca database: ${(err as Error).message}`)
      return finish(1)
    }
    // Produk di spreadsheet ini. Yang bermasalah/ditahan tetap dikenali supaya pesannya tepat
    // ("bermasalah", bukan "tidak ditemukan").
    const fileInfo = new Map<string, SkuInfo>()
    for (const i of plan.issues) {
      if (i.sku && !fileInfo.has(i.sku)) {
        const why = isHeld(i.sku) ? `ditahan dengan --kecuali` : 'bermasalah di spreadsheet ini (lihat Kesalahan)'
        fileInfo.set(i.sku, { productSku: i.sku, berat: null, variantSkus: [], isPaket: false, source: 'spreadsheet', unavailable: why })
      }
    }
    for (const p of plan.products) {
      const unavailable = isHeld(p.sku)
        ? 'ditahan dengan --kecuali'
        : blocked.has(p.sku)
          ? 'bermasalah di spreadsheet ini (lihat Kesalahan)'
          : undefined
      const variantSkus = p.variants.map((v) => v.sku)
      const base = { productSku: p.sku, berat: p.paket ? null : p.berat, variantSkus, isPaket: Boolean(p.paket), source: 'spreadsheet' as const }
      fileInfo.set(p.sku, { ...base, ...(unavailable ? { unavailable } : {}) })
      for (const v of variantSkus) fileInfo.set(v, { ...base, variantSku: v, ...(unavailable ? { unavailable } : {}) })
    }
    for (const p of pakets) {
      if (blocked.has(p.sku)) continue
      const r = resolvePaketItems(p.sku, p.paket!, (sku) => dbInfo.get(sku) ?? fileInfo.get(sku))
      if (r.issues.length > 0) r.issues.forEach(block)
      else paketResolved.set(p.sku, { items: r.items, beratIsi: r.beratIsi })
    }
  }

  // 4. Olah foto (juga saat periksa saja: foto rusak/format salah ketahuan sebelum menyimpan)
  const processed = new Map<string, Buffer[]>()
  for (const p of products) {
    const files = photos.bySku.get(p.sku)
    if (!files || blocked.has(p.sku)) continue
    processed.set(p.sku, await processFiles(p.sku, files, photoEntries))
  }

  // 5. Laporan pemeriksaan
  const ready = products.filter((p) => !blocked.has(p.sku))
  const errorCount = issues.length + [...blocked.values()].flat().length
  const problemKeys = new Set([...issues.map((i) => i.sku ?? `baris ${i.row}`), ...blocked.keys()])
  say(`Produk siap: ${ready.length} · bermasalah: ${problemKeys.size}`)
  for (const p of ready) {
    const n = processed.get(p.sku)?.length ?? 0
    const foto = n > 0 ? `${n} foto` : 'belum ada foto → logo Infarm'
    const pk = paketResolved.get(p.sku)
    if (pk) {
      say(`  ✓ ${p.sku} — ${p.name} (paket: ${pk.items.length} isi, berat ${formatBerat(p.berat)}${pembandingBerat(pk.beratIsi)}, ${foto})`)
      paketItemLines(pk.items).forEach((l) => say(l))
      continue
    }
    if (p.khususPaket) {
      say(`  ✓ ${p.sku} — ${p.name} (KHUSUS ISI PAKET: tak tampil di toko, berat ${formatBerat(p.berat)}${p.price > 0 ? '' : ', tanpa harga'})`)
      continue
    }
    const v = p.variants.length > 0 ? `${p.variants.length} varian` : 'tanpa varian'
    say(`  ✓ ${p.sku} — ${p.name} (${v}, ${foto})`)
  }
  if (errorCount > 0) {
    say()
    say(`Kesalahan (${errorCount}) — perbaiki lalu jalankan ulang:`)
    issues.forEach((i) => say(formatIssue(i)))
    for (const list of blocked.values()) list.forEach((i) => say(formatIssue(i)))
  }
  if (held.size > 0) {
    say()
    say(`Ditahan dengan --kecuali=${EXCLUDE.join(',')} (${held.size} SKU, TIDAK disimpan):`)
    for (const [sku, n] of [...held].sort()) say(`  - ${sku}${n > 0 ? ` (${n} kesalahan, lihat laporan tanpa --kecuali)` : ' (siap, tapi ditahan)'}`)
  }
  const notes = [...plan.notes.filter((i) => !isHeld(i.sku)), ...photos.warnings]
  if (notes.length > 0) {
    say()
    say('Catatan:')
    notes.forEach((i) => say(formatIssue(i)))
  }
  reportOverflow(photos.overflow)
  if (photos.unmatched.length > 0) {
    say()
    say(`Foto yang tidak cocok dengan SKU mana pun (diabaikan): ${photos.unmatched.join(', ')}`)
  }
  reportFailed()
  if (sizes.before > 0) say(`\nUkuran foto: ${kb(sizes.before)} → ${kb(sizes.after)} setelah dikompres.`)

  if (!SAVE) {
    say()
    say(
      errorCount > 0
        ? 'Belum ada yang disimpan.'
        : failedPhotos.length > 0
          ? `Siap disimpan, tapi ${failedPhotos.length} foto gagal (lihat "Foto gagal diunggah"). Jalankan ulang dengan --simpan bila tetap ingin lanjut.`
          : 'Semua beres. Jalankan ulang dengan --simpan untuk menyimpan.',
    )
    return finish(errorCount === 0 ? 0 : 1)
  }
  if (errorCount > 0 && !SKIP_INVALID) {
    say('\n❌ Tidak menyimpan apa pun karena masih ada kesalahan. Perbaiki dulu, atau tambahkan --lewati-salah untuk menyimpan yang siap saja.')
    return finish(1)
  }

  // 6. Simpan
  const { data: wh } = await supabase.from('warehouses').select('id, nama').eq('is_default', true).limit(1).maybeSingle()
  if (!wh) say('\n⚠️ Gudang default tidak ditemukan — baris stok gudang dilewati (stok tetap 0).')

  say()
  let saved = 0
  // Produk biasa dulu, paket belakangan: paket boleh berisi produk baru dari spreadsheet yang sama,
  // dan id-nya baru ada setelah produk itu tersimpan.
  const order = [...ready.filter((p) => !p.paket), ...ready.filter((p) => p.paket)]
  for (const p of order) {
    try {
      let paket: SavePaket | undefined
      const pk = paketResolved.get(p.sku)
      if (pk) {
        paket = {
          rows: pk.items.map((i) => {
            const ids = componentIds.get(i.sku)
            if (!ids) throw new Error(`isi ${i.sku} belum tersimpan (gagal di atas), paket tidak disimpan`)
            return { component_product_id: ids.productId, component_variant_id: ids.variantId ?? null, quantity: i.quantity }
          }),
        }
      }
      const ids = await saveProduct(supabase, p, processed.get(p.sku) ?? [], wh?.id as string | undefined, paket)
      // Catat id produk/varian baru supaya paket di belakang bisa merujuknya.
      if (!componentIds.has(p.sku)) componentIds.set(p.sku, { productId: ids.productId })
      for (const [sku, variantId] of ids.variantIds) {
        if (!componentIds.has(sku)) componentIds.set(sku, { productId: ids.productId, variantId })
      }
      saved++
      say(`  ✓ tersimpan ${p.sku}${paket ? ` (paket, ${paket.rows.length} isi)` : ''}`)
    } catch (err) {
      say(`  ✗ gagal ${p.sku}: ${(err as Error).message} (dibatalkan, tidak ada yang tertinggal)`)
    }
  }
  say()
  // Pesan dipecah per jenis: "stok 0" menyesatkan untuk paket (stoknya turunan isi) dan produk khusus
  // isi paket tak pernah "ditampilkan" satuan.
  const nPaket = order.filter((p) => paketResolved.has(p.sku)).length
  const nKhusus = order.filter((p) => p.khususPaket).length
  const nBiasa = ready.length - nPaket - nKhusus
  say(`Selesai: ${saved} dari ${ready.length} produk tersimpan.`)
  if (nBiasa > 0) say(`  · ${nBiasa} produk biasa: stok 0${SHOW ? '' : ', disembunyikan dari toko'}.`)
  if (nPaket > 0) say(`  · ${nPaket} paket: tanpa stok sendiri — stoknya mengikuti stok isinya${SHOW ? '' : ', disembunyikan dari toko'}.`)
  if (nKhusus > 0) say(`  · ${nKhusus} khusus isi paket: stok 0, tak pernah tampil satuan di toko (OMS → Kelola Stok tetap bisa diisi).`)
  const nPpn = order.filter((p) => p.kenaPpn).length
  if (nPpn > 0) say(`  · ${nPpn} ditandai kena PPN (cek di OMS → Produk → filter PPN).`)
  say('Berikutnya: tim gudang mengisi stok di OMS → Kelola Stok Gudang' + (SHOW || nBiasa + nPaket === 0 ? '.' : ', lalu tampilkan produk lewat OMS → Produk → Pulihkan.'))
  if (saved > 0) await refreshStorefront()
  return finish(saved === ready.length ? 0 : 1)
}

// === Mode --foto-saja ===
// Foto susulan untuk produk yang sudah ada di database (mis. hasil impor tanpa foto). Tak ada
// spreadsheet: SKU dibaca dari nama berkas, dicocokkan dengan products.sku. Hanya image_url &
// images yang diubah — harga, stok, dan status tampil produk tidak disentuh.
// --foto-saja --tampilkan: produk mana yang boleh langsung tampil. Hanya yang stoknya ada (jumlah
// semua gudang AKTIF, termasuk stok per varian) atau produk paket (stoknya turunan dari isinya) —
// supaya toko tak dipenuhi kartu "Habis". Yang sudah tampil tak disentuh.
async function planShow(
  supabase: Supabase,
  items: readonly { id: string; sku: string }[],
): Promise<{ show: { id: string; sku: string }[]; stok0: string[]; sudahTampil: number }> {
  const ids = items.map((i) => i.id)
  const out = { show: [] as { id: string; sku: string }[], stok0: [] as string[], sudahTampil: 0 }
  if (ids.length === 0) return out
  const [prod, wh, stock, paket] = await Promise.all([
    supabase.from('products').select('id, archived').in('id', ids),
    supabase.from('warehouses').select('id, is_active'),
    supabase.from('product_stock_per_warehouse').select('product_id, warehouse_id, stok').in('product_id', ids),
    supabase.from('product_paket_items').select('paket_id').in('paket_id', ids),
  ])
  for (const r of [prod, wh, stock]) if (r.error) throw new Error(`baca status tampil: ${r.error.message}`)
  const aktif = new Set(((wh.data ?? []) as { id: string; is_active: boolean }[]).filter((w) => w.is_active).map((w) => w.id))
  const stok = new Map<string, number>()
  for (const r of (stock.data ?? []) as { product_id: string; warehouse_id: string; stok: number }[]) {
    if (aktif.has(r.warehouse_id)) stok.set(r.product_id, (stok.get(r.product_id) ?? 0) + r.stok)
  }
  // Tabel paket belum ada (sebelum PR #117) → anggap tak ada paket.
  const paketIds = new Set(((paket.error ? [] : paket.data) ?? []).map((r) => (r as { paket_id: string }).paket_id))
  const archived = new Map(((prod.data ?? []) as { id: string; archived: boolean }[]).map((p) => [p.id, p.archived]))
  for (const it of items) {
    if (archived.get(it.id) === false) out.sudahTampil++
    else if ((stok.get(it.id) ?? 0) > 0 || paketIds.has(it.id)) out.show.push(it)
    else out.stok0.push(it.sku)
  }
  return out
}

function sayShowPlan(plan: Awaited<ReturnType<typeof planShow>>, done: boolean) {
  say()
  say(`${done ? 'Ditampilkan di toko' : 'Akan ditampilkan di toko (--tampilkan)'}: ${plan.show.length} produk`)
  if (plan.sudahTampil > 0) say(`  Sudah tampil sebelumnya: ${plan.sudahTampil} produk`)
  if (plan.stok0.length > 0) {
    say(`  Tetap disembunyikan karena stok 0 (${plan.stok0.length}): ${plan.stok0.join(', ')}`)
    say('  → isi stoknya di OMS → Kelola Stok, lalu tampilkan lewat OMS → Produk → Pulihkan.')
  }
}

async function photosOnly(supabase: Supabase) {
  say(`Foto susulan — ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`)
  say(SAVE ? `Mode: SIMPAN${OVERWRITE === true ? ' (foto lama DITIMPA)' : OVERWRITE ? ` (foto lama DITIMPA untuk ${[...OVERWRITE].join(', ')})` : ''}` : 'Mode: PERIKSA SAJA (tidak ada yang disimpan)')
  say()

  const photoEntries = new Map<string, Entry>()
  for (const e of inputs.flatMap(collect)) if (isPhotoName(e.name)) photoEntries.set(e.source, e)
  say(`Foto ditemukan: ${photoEntries.size} berkas`)
  if (photoEntries.size === 0) {
    say('❌ Tidak ada foto (.jpg / .jpeg / .png / .webp) di masukan.')
    return finish(1)
  }

  const { data, error } = await supabase.from('products').select('id, sku, image_url, images').not('sku', 'is', null)
  if (error) {
    say(`❌ Gagal membaca database: ${error.message}`)
    return finish(1)
  }
  const existing = (data ?? []) as ExistingProduct[]

  const photos = matchPhotos(
    [...photoEntries.values()].map((e) => ({ name: e.name, folder: e.folder, id: e.source })),
    existing.map((p) => p.sku),
    { reportMissing: false },
  )
  const { updates, skipped } = planPhotoUpdates(photos.bySku, existing, OVERWRITE)
  const problems: ImportIssue[] = [...photos.issues]

  const processed = new Map<string, Buffer[]>()
  for (const u of updates) {
    if (problems.some((i) => i.sku === u.sku)) continue
    const out = await processFiles(u.sku, u.files, photoEntries)
    // Semua fotonya gagal → produk dibiarkan apa adanya (masih logo / foto lama), tercatat di laporan.
    if (out.length > 0) processed.set(u.sku, out)
  }
  const ready = updates.filter((u) => processed.has(u.sku))

  say(`Produk siap diberi foto: ${ready.length}`)
  for (const u of ready) say(`  ✓ ${u.sku} (${processed.get(u.sku)!.length} foto${u.replacing ? ', MENGGANTI foto lama' : ''})`)
  if (problems.length > 0) {
    say()
    say(`Kesalahan (${problems.length}):`)
    problems.forEach((i) => say(formatIssue(i)))
  }
  if (skipped.length > 0 || photos.warnings.length > 0) {
    say()
    say('Catatan:')
    ;[...skipped, ...photos.warnings].forEach((i) => say(formatIssue(i)))
  }
  reportOverflow(photos.overflow)
  reportFailed()
  if (photos.unmatched.length > 0) {
    say()
    say(`Foto yang tidak cocok dengan SKU produk mana pun (diabaikan): ${photos.unmatched.join(', ')}`)
  }

  if (!SAVE) {
    say()
    if (SHOW && ready.length > 0) sayShowPlan(await planShow(supabase, ready), false)
    say(ready.length > 0 ? 'Jalankan ulang dengan --simpan untuk memasang fotonya.' : 'Tidak ada foto yang bisa dipasang.')
    return finish(problems.length === 0 ? 0 : 1)
  }

  say()
  let saved = 0
  const berfoto: { id: string; sku: string }[] = []
  for (const u of ready) {
    const uploaded: string[] = []
    try {
      const urls = await uploadPhotos(supabase, processed.get(u.sku)!, uploaded)
      const { error: uErr } = await supabase.from('products').update({ image_url: urls[0], images: urls } as never).eq('id', u.id)
      if (uErr) throw new Error(`simpan foto: ${uErr.message}`)
      saved++
      berfoto.push({ id: u.id, sku: u.sku })
      say(`  ✓ foto terpasang ${u.sku}`)
    } catch (err) {
      if (uploaded.length > 0) await supabase.storage.from(BUCKET).remove(uploaded)
      say(`  ✗ gagal ${u.sku}: ${(err as Error).message} (dibatalkan, foto lama tetap)`)
    }
  }
  say()
  say(`Selesai: foto terpasang di ${saved} dari ${ready.length} produk.`)
  if (SHOW && berfoto.length > 0) {
    // Ditampilkan SETELAH fotonya terpasang — produk yang gagal unggah tetap tersembunyi.
    const plan = await planShow(supabase, berfoto)
    if (plan.show.length > 0) {
      const { error } = await supabase.from('products').update({ archived: false } as never).in('id', plan.show.map((p) => p.id))
      if (error) {
        say(`⚠️  Foto terpasang, tapi gagal menampilkan produk: ${error.message}. Tampilkan lewat OMS → Produk → Pulihkan.`)
        plan.show = []
      }
    }
    sayShowPlan(plan, true)
  }
  if (saved > 0) await refreshStorefront()
  return finish(saved === ready.length && problems.length === 0 ? 0 : 1)
}

// Tepat satu spreadsheet di masukan; selain itu kesalahan dicatat dan null.
function pickSheet(entries: Entry[]): Entry | null {
  const sheets = entries.filter((e) => /\.(csv|xlsx)$/i.test(e.name) && !e.name.startsWith('~$'))
  if (sheets.length === 1) return sheets[0]
  say(
    sheets.length === 0
      ? '❌ Spreadsheet (.csv / .xlsx) tidak ditemukan di masukan.'
      : `❌ Ada ${sheets.length} spreadsheet: ${sheets.map((s) => s.source).join(', ')}. Sisakan satu, atau sebutkan berkasnya langsung.`,
  )
  return null
}

// === Mode --isi-paket-saja ===
// Menjadikan produk yang SUDAH ada sebagai paket (mis. ±14 SKU bundle batch 2 yang terimpor sebagai
// produk biasa). Spreadsheet: sku_produk | sku_isi | jumlah_isi, satu baris per isi. Per produk:
// isi paket lamanya DIGANTI seluruhnya; beratnya TIDAK diubah. Harga, foto, status tampil, dan
// baris stok gudang lamanya tidak disentuh (aplikasi mengabaikan stok sendiri milik paket).
async function isiPaketOnly(supabase: Supabase) {
  say(`Isi paket — ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`)
  say(SAVE ? 'Mode: SIMPAN (isi paket lama DIGANTI)' : 'Mode: PERIKSA SAJA (tidak ada yang disimpan)')
  say()

  const sheet = pickSheet(inputs.flatMap(collect))
  if (!sheet) return finish(1)
  say(`Spreadsheet: ${sheet.source}`)
  say()

  const plan = buildIsiPaketPlan(readSheet(sheet.name, sheet.read()))
  if (plan.skipped.contoh > 0) say(`Baris contoh (CONTOH-…) dilewati: ${plan.skipped.contoh}`)
  if (plan.skipped.belumDiisi.length > 0) {
    say(`Belum diisi isinya — dilewati (${plan.skipped.belumDiisi.length}): ${plan.skipped.belumDiisi.join(', ')}`)
  }
  const problems: ImportIssue[] = [...plan.issues]
  let updates: ReturnType<typeof planIsiPaket>['updates'] = []
  let componentIds = new Map<string, ComponentIds>()

  if (plan.groups.length > 0) {
    const tableErr = await checkPaketTable(supabase)
    if (tableErr) {
      say(`❌ ${tableErr}`)
      return finish(1)
    }
    try {
      const targets = await loadIsiPaketTargets(supabase, plan.groups.map((g) => g.sku))
      const loaded = await loadSkuInfo(supabase, plan.groups.flatMap((g) => g.items.map((i) => i.sku)))
      componentIds = loaded.ids
      const planned = planIsiPaket(plan.groups, targets, (sku) => loaded.info.get(sku))
      updates = planned.updates
      problems.push(...planned.issues)
    } catch (err) {
      say(`❌ Gagal membaca database: ${(err as Error).message}`)
      return finish(1)
    }
  }

  say(`Produk siap dijadikan paket: ${updates.length} · bermasalah: ${new Set(problems.map((i) => i.sku ?? `baris ${i.row}`)).size}`)
  for (const u of updates) {
    const t = u.target
    const lama = t.currentItems > 0 ? `mengganti ${t.currentItems} isi lama` : 'belum paket'
    // Berat paket TIDAK diubah: tetap isian tim sales (berat 1 paket utuh).
    say(`  ✓ ${t.sku} — ${t.name} (paket: ${u.items.length} isi, ${lama}, berat ${formatBerat(t.berat!)} tetap${pembandingBerat(u.beratIsi)})`)
    paketItemLines(u.items).forEach((l) => say(l))
  }
  if (problems.length > 0) {
    say()
    say(`Kesalahan (${problems.length}) — perbaiki lalu jalankan ulang:`)
    problems.forEach((i) => say(formatIssue(i)))
  }

  if (!SAVE) {
    say()
    say(
      problems.length > 0
        ? 'Belum ada yang disimpan.'
        : updates.length > 0
          ? 'Semua beres. Jalankan ulang dengan --simpan untuk menyimpan isi paketnya.'
          : 'Tidak ada isi paket yang bisa disimpan.',
    )
    return finish(problems.length === 0 ? 0 : 1)
  }
  if (problems.length > 0 && !SKIP_INVALID) {
    say('\n❌ Tidak menyimpan apa pun karena masih ada kesalahan. Perbaiki dulu, atau tambahkan --lewati-salah untuk menyimpan yang siap saja.')
    return finish(1)
  }

  say()
  let saved = 0
  for (const u of updates) {
    try {
      await replacePaketItems(supabase, u.target.id, u.items, componentIds)
      saved++
      say(`  ✓ tersimpan ${u.target.sku} (${u.items.length} isi)`)
    } catch (err) {
      say(`  ✗ gagal ${u.target.sku}: ${(err as Error).message}`)
    }
  }
  say()
  say(`Selesai: isi paket tersimpan di ${saved} dari ${updates.length} produk.`)
  say('Stok paket kini mengikuti stok isinya; stok lama produk ini diabaikan aplikasi.')
  if (saved > 0) await refreshStorefront()
  return finish(saved === updates.length && problems.length === 0 ? 0 : 1)
}

// Produk target --isi-paket-saja beserta jumlah varian, paket lain yang memakainya, dan isi saat ini.
async function loadIsiPaketTargets(supabase: Supabase, skus: string[]): Promise<Map<string, IsiPaketTarget>> {
  const products = await selectIn<ProductRow>(supabase, 'products', 'id, sku, name, berat', 'sku', skus)
  const ids = products.map((p) => p.id)
  const variants = await selectIn<VariantRow>(supabase, 'product_variants', 'id, sku, product_id', 'product_id', ids)
  const asComponent = await selectIn<{ paket_id: string; component_product_id: string }>(
    supabase,
    'product_paket_items',
    'paket_id, component_product_id',
    'component_product_id',
    ids,
  )
  const asPaket = await selectIn<{ paket_id: string }>(supabase, 'product_paket_items', 'paket_id', 'paket_id', ids)
  const paketSkus = new Map(
    (await selectIn<ProductRow>(supabase, 'products', 'id, sku, berat', 'id', asComponent.map((r) => r.paket_id))).map((p) => [p.id, p.sku]),
  )
  const out = new Map<string, IsiPaketTarget>()
  for (const p of products) {
    out.set(p.sku.toUpperCase(), {
      id: p.id,
      sku: p.sku.toUpperCase(),
      name: p.name ?? '',
      berat: p.berat,
      variantCount: variants.filter((v) => v.product_id === p.id).length,
      usedInPaket: asComponent.filter((r) => r.component_product_id === p.id).map((r) => paketSkus.get(r.paket_id) ?? r.paket_id),
      currentItems: asPaket.filter((r) => r.paket_id === p.id).length,
    })
  }
  return out
}

// Mengganti isi paket satu produk. Berat paketnya TIDAK disentuh (isian tim sales). Tanpa transaksi
// (PostgREST): bila penyimpanan isi baru gagal, isi lama dipulihkan.
async function replacePaketItems(
  supabase: Supabase,
  paketId: string,
  items: ResolvedPaketItem[],
  ids: Map<string, ComponentIds>,
) {
  const rows = items.map((i) => {
    const c = ids.get(i.sku)
    if (!c) throw new Error(`id isi ${i.sku} tidak terbaca`)
    return { paket_id: paketId, component_product_id: c.productId, component_variant_id: c.variantId ?? null, quantity: i.quantity }
  })

  const { data: old, error: oErr } = await supabase
    .from('product_paket_items')
    .select('paket_id, component_product_id, component_variant_id, quantity')
    .eq('paket_id', paketId)
  if (oErr) throw new Error(`baca isi lama: ${oErr.message}`)

  const restore = async () => {
    await supabase.from('product_paket_items').delete().eq('paket_id', paketId)
    if (old && old.length > 0) await supabase.from('product_paket_items').insert(old as never)
  }

  const { error: dErr } = await supabase.from('product_paket_items').delete().eq('paket_id', paketId)
  if (dErr) throw new Error(`hapus isi lama: ${dErr.message}`)
  const { error: iErr } = await supabase.from('product_paket_items').insert(rows as never)
  if (iErr) {
    await restore()
    throw new Error(`simpan isi paket: ${iErr.message} (isi lama dipulihkan)`)
  }
}

type Supabase = SupabaseClient

// Produk yang slide-nya melebihi batas foto: dicatat mana yang dipasang dan mana yang tidak,
// supaya tim sales bisa memilih ulang slide terbaik bila perlu.
function reportOverflow(list: PhotoOverflow[]) {
  if (list.length === 0) return
  say()
  say(`Kelebihan foto (${list.length} produk) — hanya ${MAX_PRODUCT_IMAGES} foto pertama yang dipasang:`)
  for (const o of list) {
    const names = (l: string[]) => l.map((s) => s.split('/').pop()).join(', ')
    say(`  - ${o.sku}: dipasang ${o.kept.length} (${names(o.kept)})`)
    say(`      TIDAK dimasukkan ${o.dropped.length}: ${names(o.dropped)}`)
  }
}

// Mengunggah foto hasil olahan ke Storage. Path yang sudah terunggah (foto asli DAN thumbnail-nya)
// dicatat ke `uploaded` supaya pemanggil bisa menghapus keduanya bila langkah berikutnya gagal.
async function uploadPhotos(supabase: Supabase, photos: Buffer[], uploaded: string[]): Promise<string[]> {
  const urls: string[] = []
  for (const photo of photos) {
    const path = `${FOLDER}/${randomUUID()}.webp`
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, photo, { contentType: 'image/webp', upsert: false, cacheControl: CACHE_SECONDS })
    if (error) throw new Error(`unggah foto: ${error.message}`)
    uploaded.push(path)
    urls.push(supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl)
    await uploadThumbnail(supabase, path, photo, uploaded)
  }
  return urls
}

// Thumbnail 400 px untuk kartu katalog & strip thumbnail. Gagal TIDAK menggagalkan produk: toko
// otomatis memakai foto asli bila thumbnail tak ada, dan `npm run buat-thumbnail` bisa menyusulkan.
async function uploadThumbnail(supabase: Supabase, path: string, photo: Buffer, uploaded: string[]) {
  const tPath = thumbPath(path)
  if (!tPath) return
  try {
    const thumb = await buatThumbnail(photo)
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(tPath, thumb, { contentType: 'image/webp', upsert: true, cacheControl: CACHE_SECONDS })
    if (error) throw new Error(error.message)
    uploaded.push(tPath)
  } catch (e) {
    say(`  ⚠️  thumbnail ${tPath} gagal diunggah (${e instanceof Error ? e.message : String(e)}) — susulkan: npm run buat-thumbnail -- --simpan`)
  }
}

type PaketItemRow = { component_product_id: string; component_variant_id: string | null; quantity: number }
// Produk paket: baris product_paket_items. Paket tak punya varian maupun baris stok gudang (stoknya
// turunan dari isinya); beratnya berat_gram di spreadsheet seperti produk biasa.
type SavePaket = { rows: PaketItemRow[] }

async function saveProduct(
  supabase: Supabase,
  p: PlannedProduct,
  photos: Buffer[],
  warehouseId: string | undefined,
  paket?: SavePaket,
): Promise<{ productId: string; variantIds: Map<string, string> }> {
  const uploaded: string[] = []
  let productId: string | null = null
  const variantIds = new Map<string, string>()
  try {
    const urls = await uploadPhotos(supabase, photos, uploaded)

    const { data: product, error: pErr } = await supabase
      .from('products')
      .insert({
        name: p.name,
        original_price: p.originalPrice ?? p.price,
        promo_price: p.price,
        // Tanpa foto → logo Infarm & galeri kosong, sama dengan produk tanpa foto dari OMS.
        image_url: urls[0] ?? PLACEHOLDER_IMAGE,
        images: urls,
        category: p.category,
        badge: p.khususPaket ? null : 'Baru',
        sku: p.sku,
        stock: 0,
        description: p.description || null,
        // Khusus isi paket TIDAK diarsipkan: isi yang diarsipkan dihitung stok 0 dan menghentikan
        // paket yang memakainya. Toko menyembunyikannya lewat khusus_paket (lib/khusus-paket.ts).
        archived: p.khususPaket ? false : !SHOW,
        min_order_qty: p.minOrderQty,
        berat: p.berat,
        ...(p.khususPaket ? { khusus_paket: true } : {}),
        // Kolom opsional kena_ppn (hanya untuk ekspor FAT). Hanya dikirim bila "ya", supaya berkas tanpa
        // kolom itu tetap bisa diimpor ke database yang belum menjalankan migration PPN.
        ...(p.kenaPpn ? { kena_ppn: true } : {}),
      } as never)
      .select('id')
      .single()
    if (pErr || !product) throw new Error(`simpan produk: ${pErr?.message ?? 'tanpa id'}`)
    productId = (product as { id: string }).id

    if (paket) {
      const { error: kErr } = await supabase
        .from('product_paket_items')
        .insert(paket.rows.map((r) => ({ ...r, paket_id: productId })) as never)
      if (kErr) throw new Error(`simpan isi paket: ${kErr.message}`)
      return { productId, variantIds }
    }

    const stockRows: Record<string, unknown>[] = []
    if (p.variants.length > 0) {
      const { data: variants, error: vErr } = await supabase
        .from('product_variants')
        .insert(
          p.variants.map((v) => ({
            product_id: productId,
            nama_varian: v.name,
            sku: v.sku,
            harga: v.price,
            stok: 0,
            is_default: v.isDefault,
          })) as never,
        )
        .select('id, sku')
      if (vErr || !variants) throw new Error(`simpan varian: ${vErr?.message ?? 'tanpa id'}`)
      for (const v of variants as { id: string; sku: string }[]) {
        variantIds.set(v.sku.toUpperCase(), v.id)
        stockRows.push({ product_id: productId, variant_id: v.id, warehouse_id: warehouseId, stok: 0 })
      }
    } else {
      stockRows.push({ product_id: productId, warehouse_id: warehouseId, stok: 0 })
    }

    if (warehouseId) {
      const { error: sErr } = await supabase.from('product_stock_per_warehouse').insert(stockRows as never)
      if (sErr) throw new Error(`simpan stok gudang: ${sErr.message}`)
    }
    return { productId, variantIds }
  } catch (err) {
    // Batalkan seluruhnya: varian, baris stok, dan isi paket ikut terhapus lewat ON DELETE CASCADE.
    if (productId) await supabase.from('products').delete().eq('id', productId)
    if (uploaded.length > 0) await supabase.storage.from(BUCKET).remove(uploaded)
    throw err
  }
}

function finish(code: number) {
  const dir = statSync(resolve(inputs[0])).isDirectory() ? resolve(inputs[0]) : dirname(resolve(inputs[0]))
  // Cap waktu WIB (format sv-SE = "2026-10-14 12:10") supaya cocok dengan jam di laptop admin.
  const stamp = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' })
    .slice(0, 16)
    .replace(/[: ]/g, '-')
  const file = join(dir, `laporan-impor-${stamp}.txt`)
  try {
    writeFileSync(file, lines.join('\n') + '\n', 'utf8')
    console.log(`\nLaporan disimpan: ${file}`)
  } catch {
    // Laporan berkas hanya pelengkap; isi lengkapnya sudah tampil di layar.
  }
  process.exitCode = code
}

main().catch((err) => {
  console.error(`❌ ${(err as Error).message}`)
  process.exitCode = 1
})
