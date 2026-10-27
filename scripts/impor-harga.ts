// scripts/impor-harga.ts
// Ubah harga produk secara MASSAL dari CSV yang diisi tim sales, dijalankan dari laptop.
//
//   npm run impor-harga -- --template "<folder>"          ← tulis template terisi (harga_masal_YYYYMMDD.csv)
//   npm run impor-harga -- "<file.csv>"                   ← PERIKSA saja, tak mengubah apa pun
//   npm run impor-harga -- "<file.csv>" --simpan          ← simpan, lalu segarkan cache toko
//   npm run impor-harga -- "<file.csv>" --simpan --lewati-salah   ← simpan baris yang benar saja
//   npm run impor-harga -- --segarkan-saja                ← hanya segarkan cache toko
//   tambahan: --situs=https://…  (bawaan https://shop.infarm.co.id)
//
// UJI DI PREVIEW: tambahkan --preview --situs=<URL preview Vercel> ke perintah mana pun. Database
// dibaca dari .env.migration.local (TARGET_SUPABASE_URL, TARGET_SERVICE_ROLE_KEY — Supabase preview),
// penyegaran cache memakai PREVIEW_CRON_SECRET (atau CRON_SECRET bila sama) dan
// VERCEL_AUTOMATION_BYPASS_SECRET (Vercel → Settings → Deployment Protection → Protection Bypass for
// Automation), karena URL preview dilindungi Vercel Authentication.
//
// Aturan isian ada di src/lib/price-import.ts dan docs/impor-harga.md. Laporan ditulis ke
// laporan-harga-<waktu>.txt di folder file CSV, baik periksa maupun simpan.
//
// Setelah menyimpan:
//   1. satu baris admin_activity_log per produk (action product.price_import, pelaku "Skrip impor-harga")
//   2. POST <situs>/api/revalidate/products dengan CRON_SECRET dari .env.local, supaya beranda,
//      katalog & detail produk langsung menampilkan harga baru. Bila gagal, skrip memberi tahu
//      langkah gantinya (simpan satu produk di OMS, atau jalankan --segarkan-saja).
//
// Kredensial dibaca dari .env.local (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET)
// dan tak pernah dicetak.

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  buildPriceTemplateCsv,
  coretFromDb,
  planPriceImport,
  priceTemplateFileName,
  rupiah,
  type PlannedPriceChange,
  type PriceCatalog,
  type PriceItem,
} from '@/lib/price-import'

const DEFAULT_SITE = 'https://shop.infarm.co.id'
const PAGE = 1000

const args = process.argv.slice(2)
const SAVE = args.includes('--simpan')
const SKIP_INVALID = args.includes('--lewati-salah')
const REFRESH_ONLY = args.includes('--segarkan-saja')
const TEMPLATE = args.includes('--template')
const PREVIEW = args.includes('--preview')
const SITE_ARG = args.find((a) => a.startsWith('--situs='))?.slice('--situs='.length)
const SITE = (SITE_ARG ?? DEFAULT_SITE).replace(/\/$/, '')
const inputs = args.filter((a) => !a.startsWith('--'))

const report: string[] = []
function say(line = '') {
  console.log(line)
  report.push(line)
}

function loadEnv(file: string) {
  if (!existsSync(file)) return
  const env = readFileSync(file, 'utf8')
  for (const line of env.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

function db(): SupabaseClient {
  const [url, key, names] = PREVIEW
    ? [process.env.TARGET_SUPABASE_URL, process.env.TARGET_SERVICE_ROLE_KEY, 'TARGET_SUPABASE_URL / TARGET_SERVICE_ROLE_KEY di .env.migration.local']
    : [process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, 'NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY di .env.local']
  if (!url || !key) throw new Error(`${names} tidak ada`)
  return createClient(url, key, { auth: { persistSession: false } })
}

// Dibaca per halaman: PostgREST memotong hasil di 1000 baris.
async function readAll<T>(supabase: SupabaseClient, table: string, columns: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from(table).select(columns).order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`baca ${table}: ${error.message}`)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

type ProductRow = {
  id: string
  sku: string
  name: string
  category: string
  archived: boolean
  promo_price: number
  original_price: number | null
}
type VariantRow = { id: string; product_id: string; nama_varian: string; sku: string; harga: number }

async function readCatalog(supabase: SupabaseClient): Promise<PriceCatalog> {
  const [products, variants] = await Promise.all([
    readAll<ProductRow>(supabase, 'products', 'id, sku, name, category, archived, promo_price, original_price'),
    readAll<VariantRow>(supabase, 'product_variants', 'id, product_id, nama_varian, sku, harga'),
  ])
  const variantsOf = new Map<string, VariantRow[]>()
  for (const v of variants) variantsOf.set(v.product_id, [...(variantsOf.get(v.product_id) ?? []), v])

  const items: PriceItem[] = []
  const parentSkus = new Map<string, string>()
  for (const p of products) {
    const own = variantsOf.get(p.id)
    if (own?.length) {
      parentSkus.set(p.sku.toLowerCase(), p.name)
      for (const v of own) {
        items.push({
          productId: p.id,
          variantId: v.id,
          sku: v.sku,
          productName: p.name,
          variantName: v.nama_varian,
          category: p.category,
          archived: p.archived,
          hargaJual: v.harga,
          hargaCoret: null,
        })
      }
    } else {
      items.push({
        productId: p.id,
        variantId: null,
        sku: p.sku,
        productName: p.name,
        variantName: null,
        category: p.category,
        archived: p.archived,
        hargaJual: p.promo_price,
        hargaCoret: coretFromDb(p.original_price, p.promo_price),
      })
    }
  }
  return { items, parentSkus }
}

function describe(c: PlannedPriceChange): string {
  const name = c.variantName ? `${c.productName} — ${c.variantName}` : c.productName
  const parts: string[] = []
  if (c.jualAfter !== c.jualBefore) parts.push(`harga jual ${rupiah(c.jualBefore)} → ${rupiah(c.jualAfter)}`)
  if (c.coretAfter !== c.coretBefore) parts.push(`harga coret ${rupiah(c.coretBefore)} → ${rupiah(c.coretAfter)}`)
  return `  baris ${c.line}  ${c.sku} (${name}): ${parts.join('; ')}`
}

// Menulis satu perubahan. Syarat .eq pada harga sebelum = penjaga bila harga diubah di OMS di antara
// baca katalog dan simpan: baris itu tak tersentuh dan dilaporkan, bukan ditimpa diam-diam.
async function saveChange(supabase: SupabaseClient, c: PlannedPriceChange): Promise<string | null> {
  const q = c.variantId
    ? supabase.from('product_variants').update({ harga: c.jualAfter }).eq('id', c.variantId).eq('harga', c.jualBefore)
    : supabase
        .from('products')
        .update({ promo_price: c.jualAfter, original_price: c.coretAfter ?? c.jualAfter })
        .eq('id', c.productId)
        .eq('promo_price', c.jualBefore)
  const { data, error } = await q.select('id')
  if (error) return error.message
  if (!data?.length) return 'harga berubah saat disimpan (diubah di OMS?) — jalankan ulang mode periksa'
  return null
}

async function logActivity(supabase: SupabaseClient, saved: PlannedPriceChange[], file: string) {
  const { error } = await supabase.from('admin_activity_log').insert(
    saved.map((c) => ({
      admin_id: null,
      admin_name: 'Skrip impor-harga',
      admin_role: null,
      action: 'product.price_import',
      entity_type: c.variantId ? 'variant' : 'product',
      entity_id: c.variantId ?? c.productId,
      entity_label: c.variantName ? `${c.productName} — ${c.variantName}` : c.productName,
      details: {
        sku: c.sku,
        file,
        changes: {
          harga_jual: { before: c.jualBefore, after: c.jualAfter },
          ...(c.variantId ? {} : { harga_coret: { before: c.coretBefore, after: c.coretAfter } }),
        },
      },
    })),
  )
  if (error) say(`⚠️  Harga tersimpan, tapi log aktivitas admin gagal ditulis: ${error.message}`)
}

// true bila cache toko berhasil disegarkan.
async function refreshStorefront(): Promise<boolean> {
  const secret = PREVIEW ? (process.env.PREVIEW_CRON_SECRET ?? process.env.CRON_SECRET) : process.env.CRON_SECRET
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  const fallback = [
    '   Langkah gantinya (pilih salah satu):',
    '   • OMS → Produk → buka produk mana saja → Simpan tanpa mengubah apa pun, atau',
    `   • perbaiki penyebabnya lalu jalankan: npm run impor-harga -- --segarkan-saja${PREVIEW ? ` --preview --situs=${SITE}` : ''}`,
  ]
  if (!secret) {
    say(
      PREVIEW
        ? '⚠️  Cache toko BELUM disegarkan: PREVIEW_CRON_SECRET / CRON_SECRET tidak ada di .env.migration.local maupun .env.local.'
        : '⚠️  Cache toko BELUM disegarkan: CRON_SECRET tidak ada di .env.local (salin dari Vercel → Settings → Environment Variables).',
    )
    fallback.forEach((l) => say(l))
    return false
  }
  try {
    // redirect manual: halaman login Vercel Authentication (302) tak boleh terbaca sebagai sukses.
    const res = await fetch(`${SITE}/api/revalidate/products`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        authorization: `Bearer ${secret}`,
        ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}),
      },
    })
    const body = res.ok ? ((await res.json().catch(() => null)) as { success?: boolean } | null) : null
    if (body?.success) {
      say(`✓ Cache toko disegarkan (${SITE}) — beranda, katalog & detail produk menampilkan harga baru.`)
      return true
    }
    const hint =
      res.status === 401
        ? `CRON_SECRET berbeda dengan di Vercel${PREVIEW ? ' (env Preview)' : ''}, atau situs dilindungi Vercel Authentication`
        : res.status >= 300 && res.status < 400
          ? 'situs dilindungi Vercel Authentication — isi VERCEL_AUTOMATION_BYPASS_SECRET'
          : res.status === 404
            ? 'endpoint belum ter-deploy di situs ini'
            : res.status === 500
              ? `CRON_SECRET belum di-set di env Vercel${PREVIEW ? ' Preview (nama variabelnya harus CRON_SECRET), lalu redeploy' : ''}`
              : `HTTP ${res.status}`
    say(`⚠️  Cache toko BELUM disegarkan: ${hint}.`)
  } catch (e) {
    say(`⚠️  Cache toko BELUM disegarkan: ${e instanceof Error ? e.message : String(e)}.`)
  }
  fallback.forEach((l) => say(l))
  return false
}

function writeReport(folder: string) {
  const stamp = new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' })
    .replace(/[: ]/g, '-')
    .slice(0, 16)
  const path = join(folder, `laporan-harga-${stamp}.txt`)
  writeFileSync(path, `${report.join('\r\n')}\r\n`, 'utf8')
  console.log(`\nLaporan: ${path}`)
}

async function main() {
  loadEnv('.env.local')
  if (PREVIEW) {
    // Tanpa --situs, penyegaran cache akan mengenai production padahal datanya ditulis ke preview.
    if (!SITE_ARG) throw new Error('--preview wajib disertai --situs=<URL preview Vercel>')
    loadEnv('.env.migration.local')
    say(`LINGKUNGAN: PREVIEW (database Supabase preview, situs ${SITE})`)
  }

  if (REFRESH_ONLY) {
    process.exitCode = (await refreshStorefront()) ? 0 : 1
    return
  }

  const supabase = db()

  if (TEMPLATE) {
    const folder = resolve(inputs[0] ?? '.')
    if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`Folder tidak ditemukan: ${folder}`)
    const catalog = await readCatalog(supabase)
    const path = join(folder, priceTemplateFileName())
    writeFileSync(path, buildPriceTemplateCsv(catalog.items), 'utf8')
    console.log(`Template ditulis: ${path}`)
    return
  }

  const input = inputs[0]
  if (!input) {
    console.log('Pemakaian: npm run impor-harga -- "<file.csv>" [--simpan] [--lewati-salah] [--situs=https://…]')
    console.log('           npm run impor-harga -- --template "<folder>"')
    console.log('           npm run impor-harga -- --segarkan-saja')
    process.exitCode = 1
    return
  }
  const file = resolve(input)
  if (!existsSync(file)) throw new Error(`File tidak ditemukan: ${file}`)

  say(`Impor harga — ${basename(file)}`)
  say(SAVE ? 'Mode: SIMPAN' : 'Mode: PERIKSA SAJA (tidak ada yang disimpan)')
  say()

  const plan = planPriceImport(readFileSync(file, 'utf8'), await readCatalog(supabase))

  say(`Berubah: ${plan.changes.length} | sama dengan sekarang: ${plan.unchanged} | dilewati (kosong): ${plan.skipped} | kesalahan: ${plan.errors.length} | peringatan: ${plan.warnings.length}`)
  if (plan.changes.length) {
    say('\nPerubahan:')
    plan.changes.forEach((c) => say(describe(c)))
  }
  if (plan.errors.length) {
    say('\n❌ Kesalahan (baris ini TIDAK disimpan):')
    plan.errors.forEach((e) => say(`  baris ${e.line}: ${e.message}`))
  }
  if (plan.warnings.length) {
    say('\n⚠️  Peringatan (tetap disimpan, mohon dibaca):')
    plan.warnings.forEach((w) => say(`  baris ${w.line}: ${w.message}`))
  }
  say()

  if (!SAVE) {
    say(
      plan.changes.length === 0
        ? 'Tidak ada harga yang berubah.'
        : plan.errors.length
          ? 'Perbaiki kesalahan dulu, atau jalankan ulang dengan --simpan --lewati-salah untuk menyimpan yang benar saja.'
          : 'Semua beres. Jalankan ulang dengan --simpan untuk menyimpan.',
    )
    writeReport(dirname(file))
    return
  }

  if (plan.errors.length && !SKIP_INVALID) {
    say('❌ Tidak menyimpan apa pun karena masih ada kesalahan. Perbaiki dulu, atau tambahkan --lewati-salah.')
    writeReport(dirname(file))
    process.exitCode = 1
    return
  }
  if (plan.changes.length === 0) {
    say('Tidak ada harga yang berubah — tidak ada yang disimpan.')
    writeReport(dirname(file))
    return
  }

  say('Menyimpan…')
  const saved: PlannedPriceChange[] = []
  const failed: string[] = []
  for (const c of plan.changes) {
    const err = await saveChange(supabase, c)
    if (err) failed.push(`  baris ${c.line}  ${c.sku}: ${err}`)
    else saved.push(c)
  }
  say(`Selesai: ${saved.length} dari ${plan.changes.length} harga tersimpan.`)
  if (failed.length) {
    say('\n❌ Gagal disimpan:')
    failed.forEach((l) => say(l))
  }

  if (saved.length) {
    await logActivity(supabase, saved, basename(file))
    say()
    await refreshStorefront()
  }
  writeReport(dirname(file))
  if (failed.length) process.exitCode = 1
}

main().catch((e) => {
  console.error(`\n❌ ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
