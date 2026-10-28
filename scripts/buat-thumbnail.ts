// scripts/buat-thumbnail.ts
// Susulkan (backfill) THUMBNAIL 400 px untuk foto produk yang sudah ada di Storage, dijalankan dari laptop.
//
//   npm run buat-thumbnail                       ← PERIKSA saja: hitung foto, thumbnail ada, yang perlu dibuat
//   npm run buat-thumbnail -- --simpan           ← buat & unggah thumbnail yang belum ada
//   npm run buat-thumbnail -- --simpan --timpa   ← buat ulang SEMUA thumbnail (mis. setelah ganti ukuran)
//   tambahan: --target=preview                   ← database & Storage PREVIEW (.env.migration.local)
//
// Konvensi (src/lib/product-thumb.ts): foto `product-images/products/<nama>.webp` → thumbnail
// `product-images/thumbs/<nama>.webp`, maks. 400×400 (fit inside), WebP kualitas 75, cache 1 tahun.
// Storefront (ThumbImage) memuat thumbnail di kartu katalog, keranjang, strip thumbnail, dsb., dan
// kembali ke foto asli bila thumbnail belum ada — jadi skrip ini aman dijalankan kapan saja.
//
// Yang dibaca: kolom image_url + images semua produk (termasuk yang diarsipkan), per halaman 1000.
// Hanya URL yang mengikuti pola DAN berada di Supabase target yang diproses; URL lain (placeholder,
// foto di host Supabase lain) dilaporkan sebagai "dilewati".
//
// Cache toko TIDAK perlu disegarkan: thumbnail tidak mengubah HTML halaman (URL-nya diturunkan di
// browser dari URL foto asli).
//
// Kredensial dibaca dari .env.local / .env.migration.local dan tak pernah dicetak.

import { existsSync, readFileSync } from 'node:fs'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { ORIGINAL_FOLDER, THUMB_FOLDER, namaFotoDariUrl } from '@/lib/product-thumb'
import { buatThumbnail } from './lib/thumbnail'

const BUCKET = 'product-images'
// Sama dengan CACHE_SECONDS di scripts/import-produk.ts & IMAGE_CACHE_SECONDS di src/lib/mock-db/products.ts.
const CACHE_SECONDS = '31536000'
const CONCURRENCY = 4
const PAGE = 1000
// Perkiraan ukuran satu thumbnail 400 px WebP q75 (hanya untuk laporan mode periksa).
const PERKIRAAN_THUMB_KB = 20

const args = process.argv.slice(2)
const SAVE = args.includes('--simpan')
const TIMPA = args.includes('--timpa')
const TARGET = (args.find((a) => a.startsWith('--target='))?.slice('--target='.length) ?? 'production').trim().toLowerCase()

type Supabase = SupabaseClient

function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return out
}

// Pola sama dengan connect() di scripts/import-produk.ts.
function connect(): { supabase: Supabase; banner: string; host: string } {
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
    throw new Error('URL Supabase di berkas env tidak valid.')
  }
  return {
    supabase: createClient(url, key, { auth: { persistSession: false } }),
    banner: `TARGET: ${TARGET === 'preview' ? 'PREVIEW' : 'PRODUCTION'} (${host})`,
    host,
  }
}

function kb(n: number): string {
  return `${Math.round(n / 1024).toLocaleString('id-ID')} KB`
}

// Semua URL foto produk (image_url + images), dibaca per halaman.
async function bacaUrlFoto(supabase: Supabase): Promise<string[]> {
  const urls: string[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('products')
      .select('id, image_url, images')
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`baca produk: ${error.message}`)
    const rows = (data ?? []) as { image_url: string | null; images: unknown }[]
    for (const r of rows) {
      if (r.image_url) urls.push(r.image_url)
      if (Array.isArray(r.images)) for (const u of r.images) if (typeof u === 'string' && u) urls.push(u)
    }
    if (rows.length < PAGE) break
  }
  return urls
}

// Isi satu folder bucket: nama berkas → ukuran (byte), dibaca per halaman.
async function daftarFolder(supabase: Supabase, folder: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .list(folder, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new Error(`daftar ${folder}/: ${error.message}`)
    const files = data ?? []
    for (const f of files) {
      const size = (f.metadata as { size?: number } | null)?.size
      if (f.id) out.set(f.name, typeof size === 'number' ? size : 0)
    }
    if (files.length < PAGE) break
  }
  return out
}

async function buatSatu(supabase: Supabase, nama: string): Promise<number> {
  const { data, error } = await supabase.storage.from(BUCKET).download(`${ORIGINAL_FOLDER}/${nama}`)
  if (error || !data) throw new Error(`unduh asli: ${error?.message ?? 'kosong'}`)
  const thumb = await buatThumbnail(new Uint8Array(await data.arrayBuffer()))
  const { error: uErr } = await supabase.storage
    .from(BUCKET)
    .upload(`${THUMB_FOLDER}/${nama}`, thumb, { contentType: 'image/webp', upsert: TIMPA, cacheControl: CACHE_SECONDS })
  if (uErr) throw new Error(`unggah thumbnail: ${uErr.message}`)
  return thumb.byteLength
}

async function main() {
  const { supabase, banner, host } = connect()
  console.log(banner)
  console.log(SAVE ? `Mode: SIMPAN${TIMPA ? ' + TIMPA (buat ulang semua)' : ''}` : 'Mode: PERIKSA (tak mengubah apa pun; tambahkan --simpan untuk membuat)')
  console.log()

  const semuaUrl = await bacaUrlFoto(supabase)
  const nama = new Set<string>()
  let dilewatiPola = 0
  let dilewatiHost = 0
  for (const u of new Set(semuaUrl)) {
    const n = namaFotoDariUrl(u)
    if (!n) {
      dilewatiPola++
      continue
    }
    let urlHost = ''
    try {
      urlHost = new URL(u).host
    } catch {
      /* URL relatif → bukan milik Storage target */
    }
    if (urlHost !== host) {
      dilewatiHost++
      continue
    }
    nama.add(n)
  }

  const [asli, thumbs] = await Promise.all([daftarFolder(supabase, ORIGINAL_FOLDER), daftarFolder(supabase, THUMB_FOLDER)])
  const ada = [...nama].filter((n) => thumbs.has(n))
  const hilangAsli = [...nama].filter((n) => !asli.has(n))
  const antre = [...nama].filter((n) => asli.has(n) && (TIMPA || !thumbs.has(n)))
  const unduhByte = antre.reduce((s, n) => s + (asli.get(n) ?? 0), 0)

  console.log(`Foto produk (unik, pola products/*.webp di ${host}): ${nama.size}`)
  console.log(`  thumbnail sudah ada        : ${ada.length}`)
  console.log(`  akan dibuat${TIMPA ? ' / dibuat ulang' : ''}       : ${antre.length}`)
  if (hilangAsli.length > 0) console.log(`  foto asli tak ada di Storage: ${hilangAsli.length} (dilewati)`)
  console.log(`  dilewati (bukan pola)      : ${dilewatiPola}`)
  if (dilewatiHost > 0) console.log(`  dilewati (host Supabase lain): ${dilewatiHost}`)
  console.log(`  unduhan foto asli          : ± ${kb(unduhByte)}`)
  console.log(`  perkiraan unggahan thumbnail: ± ${(antre.length * PERKIRAAN_THUMB_KB).toLocaleString('id-ID')} KB`)
  console.log()

  if (!SAVE) {
    console.log(antre.length > 0 ? 'Jalankan ulang dengan --simpan untuk membuat thumbnail.' : 'Semua thumbnail sudah ada.')
    return
  }
  if (antre.length === 0) {
    console.log('Tidak ada yang perlu dibuat.')
    return
  }

  let selesai = 0
  let totalByte = 0
  const gagal: { nama: string; alasan: string }[] = []
  let i = 0
  async function pekerja() {
    while (i < antre.length) {
      const n = antre[i++]
      try {
        totalByte += await buatSatu(supabase, n)
        selesai++
      } catch (e) {
        gagal.push({ nama: n, alasan: e instanceof Error ? e.message : String(e) })
      }
      const proses = selesai + gagal.length
      if (proses % 25 === 0 || proses === antre.length) console.log(`  … ${proses}/${antre.length}`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, antre.length) }, pekerja))

  console.log()
  console.log(`Selesai: ${selesai} thumbnail dibuat (total ${kb(totalByte)}), gagal ${gagal.length}.`)
  for (const g of gagal) console.log(`  ✗ ${g.nama}: ${g.alasan}`)
  if (gagal.length > 0) {
    console.log('Jalankan ulang perintah yang sama untuk mencoba yang gagal (yang sudah ada dilewati).')
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error(`❌ ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
