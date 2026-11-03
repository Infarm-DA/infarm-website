// src/lib/mock-db/products.ts
// Akses data produk (dibaca/ditulis oleh OMS, dibaca oleh storefront).
//
// ISOLASI: seluruh akses data produk lewat fungsi di file ini, sehingga
// pemanggil (API Route & Server Component) tidak perlu tahu sumber datanya.
// Sebelumnya file JSON lokal; kini di-back oleh Supabase (tabel public.products).
//
// SERVER-ONLY: memakai createAdminClient() (service_role) yang menembus RLS,
// jadi readProducts() bisa melihat produk archived (untuk OMS) dan operasi
// tulis tidak terhalang policy. JANGAN diimpor dari komponen 'use client'.

import { randomUUID } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/server'
import {
  getEffectiveStockMaps,
  productStockFrom,
  returnStockToWarehouse,
  writeEffectiveStock,
  type EffectiveStockMaps,
} from '@/lib/warehouse'
import { isMissingFunction } from '@/lib/mock-db/warehouses'
import { getVariantsByIds } from '@/lib/mock-db/variants'
import { readPaketIdsUsingComponent, readPaketItems, replacePaketItems } from '@/lib/mock-db/paket'
import {
  bundleWeight,
  deriveBundleStock,
  orderItemsToStockItems,
  type PaketItem,
} from '@/lib/paket'
import { IMAGE_MIME_EXT, validateImageValue } from '@/lib/product-image-validation'
import { MAX_PRODUCT_IMAGES } from '@/lib/product-validation'
import { WEIGHT_GRAM_MAX, WEIGHT_GRAM_MIN } from '@/lib/shipping-weight'
import type {
  StoredProduct,
  CreateProductInput,
  ProductCategory,
} from '@/types/product'

// === Upload gambar ke Supabase Storage ===
// Foto produk WAJIB disimpan sebagai URL Storage, bukan base64 di kolom DB (payload membengkak).
// Bucket 'product-images' (public). Helper di bawah mengubah data-URL base64 → file di Storage → URL.

const IMAGE_BUCKET = 'product-images'
// Nilai Cache-Control (detik) berkas di bucket — 1 tahun. Dipakai juga oleh skrip penyetel ulang.
export const IMAGE_CACHE_SECONDS = '31536000'

// Bila string berupa data-URL base64 → validasi, decode, upload ke Storage, kembalikan URL publik.
// Bila sudah URL (http) / placeholder / kosong → kembalikan apa adanya (idempoten).
//
// === Validasi gambar di sini adalah LAPIS KEDUA (menutup SEC-019) ===
//
// Lapis pertamanya ada di route (products/create & products/update) lewat validateProductImages,
// dan di sanalah admin memperoleh pesan penolakan yang jelas. Pemeriksaan diulang di sini karena
// fungsi ini adalah SATU-SATUNYA pintu menuju Storage publik: siapa pun yang nanti menambahkan
// jalur tulis produk baru dan lupa memanggil validator di route-nya tetap tak bisa menembus.
//
// Yang dijaga, dan kenapa: MIME pada data-URL adalah KLAIM CLIENT, dan dulu nilainya dipakai apa
// adanya sebagai contentType saat mengunggah ke bucket PUBLIK — tanpa diadu ke whitelist, tanpa
// dicocokkan dengan isi berkasnya, dan tanpa batas ukuran sebelum Buffer.from mendekodenya.
//
// Di lapis ini berkas yang tak lolos dikembalikan sebagai string kosong, bukan melempar error:
// pemanggilnya memperlakukan nilai kosong sebagai "tidak ada foto", sehingga satu gambar buruk
// yang lolos sampai sini tidak menggagalkan seluruh penyimpanan produk. Alasannya dicatat ke log.
async function uploadImageIfDataUrl(value: string): Promise<string> {
  if (!value || !value.startsWith('data:')) return value

  const match = value.match(/^data:([^;]+);base64,(.+)$/)
  if (!match) return value // format tak dikenal → biarkan (jangan hilangkan foto)

  const mime = match[1]
  const base64 = match[2]

  const invalid = validateImageValue(value)
  if (invalid) {
    console.error(`[products] Upload ditolak (${mime.slice(0, 40)}): ${invalid}`)
    return ''
  }

  const ext = IMAGE_MIME_EXT[mime]
  const buffer = Buffer.from(base64, 'base64')
  const path = `products/${randomUUID()}.${ext}`

  const supabase = createAdminClient()
  // cacheControl 1 TAHUN: path memakai UUID baru per upload dan `upsert: false`, jadi isi di balik
  // sebuah URL tidak pernah berubah — browser & CDN Supabase boleh menyimpannya selamanya. Dulu
  // '3600' (1 jam): pengunjung yang kembali mengunduh ulang seluruh foto tiap jam, dan setiap
  // unduhan itu egress Supabase. Foto yang diunggah sebelum perubahan ini disetel ulang lewat
  // scripts/set-product-image-cache.mjs.
  const { error } = await supabase.storage
    .from(IMAGE_BUCKET)
    .upload(path, buffer, { contentType: mime, upsert: false, cacheControl: IMAGE_CACHE_SECONDS })

  if (error) {
    console.error('Gagal upload gambar ke Storage:', error.message)
    return value // fallback: pertahankan data-URL agar foto tak hilang (payload berat, tapi aman)
  }

  return supabase.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl
}

// Memproses daftar gambar galeri: upload yang masih data-URL, sisanya (URL) dibiarkan.
async function uploadGallery(images: string[]): Promise<string[]> {
  return Promise.all(images.map((img) => uploadImageIfDataUrl(img)))
}

// === Pemetaan baris DB <-> StoredProduct ===

// Bentuk satu baris tabel products (snake_case sesuai kolom Postgres).
type ProductRow = {
  id: string
  name: string
  original_price: number
  promo_price: number
  image_url: string
  images: string[] | null // kolom jsonb (galeri); null bila kolom belum di-migrate
  category: string
  badge: string | null
  sku: string
  stock: number
  description: string | null
  archived: boolean
  created_at: string
  min_order_qty: number | null // null bila kolom belum di-migrate (produk lama)
  berat: number | null // berat satuan (GRAM); null = belum diisi admin ATAU kolom belum di-migrate
  khusus_paket?: boolean // undefined bila migration 20261103130000 belum dijalankan → produk biasa
}

// Mengubah baris DB (snake_case) menjadi StoredProduct (camelCase) yang dipakai aplikasi.
// category aman di-cast karena dibatasi CHECK constraint di migration.
function rowToStored(row: ProductRow): StoredProduct {
  // Galeri: pakai kolom images bila ada; fallback ke [image_url] agar produk lama tetap punya 1 foto
  const images =
    Array.isArray(row.images) && row.images.length > 0
      ? row.images
      : row.image_url
        ? [row.image_url]
        : []
  return {
    id: row.id,
    name: row.name,
    originalPrice: row.original_price,
    promoPrice: row.promo_price,
    imageUrl: row.image_url,
    images,
    category: row.category as ProductCategory,
    badge: row.badge ?? undefined,
    sku: row.sku,
    stock: row.stock,
    description: row.description ?? undefined,
    archived: row.archived,
    createdAt: row.created_at,
    // Fallback 1 = tanpa batasan, aman bila kolom belum di-migrate atau berisi nilai tak valid
    minOrderQty: row.min_order_qty && row.min_order_qty >= 1 ? row.min_order_qty : 1,
    // Berat DIBIARKAN undefined bila null/tak valid — JANGAN diisi angka cadangan di sini.
    // Cadangan hanya berlaku saat menghitung ongkir (lib/shipping-weight.ts); OMS butuh tahu
    // bedanya "belum diisi" (badge peringatan) dan "sudah diisi".
    ...(typeof row.berat === 'number' && row.berat >= 1 ? { berat: row.berat } : {}),
    ...(row.khusus_paket ? { khususPaket: true } : {}),
  }
}

// Berat (gram) siap-tulis: bilangan bulat dalam rentang CHECK products_berat_check, atau null
// bila tak dikirim/tak valid. Mengembalikan null (bukan melempar) supaya produk tetap tersimpan
// dengan status "berat belum diisi" — form OMS yang menegakkan kewajiban isinya.
function clampBeratGram(berat: number | undefined): number | null {
  if (typeof berat !== 'number' || !Number.isFinite(berat)) return null
  const g = Math.floor(berat)
  if (g < WEIGHT_GRAM_MIN) return null
  return Math.min(g, WEIGHT_GRAM_MAX)
}

// Membersihkan & membatasi galeri foto: buang non-string/kosong, maksimal MAX_PRODUCT_IMAGES.
function sanitizeGallery(images: string[] | undefined): string[] {
  if (!Array.isArray(images)) return []
  return images.filter((s) => typeof s === 'string' && s.trim().length > 0).slice(0, MAX_PRODUCT_IMAGES)
}

// === Baca ===

// Membaca seluruh produk (termasuk archived), terbaru di depan.
// Array kosong bila terjadi error agar UI tidak crash.
// Nilai `stock` yang dikembalikan = STOK EFEKTIF dari product_stock_per_warehouse (lihat
// applyEffectiveStock); kolom products.stock hanya dipakai bila baris gudang belum ada.
export async function readProducts(): Promise<StoredProduct[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Gagal membaca produk dari Supabase:', error.message)
    return []
  }

  return applyEffectiveStock((data as ProductRow[]).map(rowToStored))
}

// Menimpa field `stock` tiap produk dengan stok efektif dari tabel gudang.
//
// Kenapa di sini, bukan di tiap pemanggil: semua storefront & OMS membaca stok lewat
// readProducts/getProductById, jadi satu titik ini membuat SELURUH aplikasi otomatis memakai
// stok per gudang tanpa mengubah komponen mana pun. Di mode single, stok dijumlahkan dari semua
// gudang AKTIF — gudang nonaktif dinolkan (zeroInactiveWarehouseRows di lib/warehouse.ts).
//
// Dipakai versi BATCH (satu query untuk semua produk) supaya tidak terjadi N+1 query.
// Produk yang belum punya baris gudang tetap memakai nilai products.stock (fail-safe).
// Produk bervarian → total stok semua varian (lihat productStockFrom).
//
// PRODUK PAKET: stoknya DITURUNKAN dari isinya (deriveBundleStock), bukan dibaca dari baris stok
// miliknya sendiri. Isi paket & stok komponennya ikut dibaca dalam query batch yang sama — komponen
// yang tak ada di `products` (mis. readProductsByIds hanya untuk paketnya) dibaca menyusul sekali.
async function applyEffectiveStock(products: StoredProduct[]): Promise<StoredProduct[]> {
  if (products.length === 0) return products
  const paketMap = await readPaketItems(products.map((p) => p.id))
  const componentIds = [...paketMap.values()].flatMap((items) => items.map((i) => i.productId))
  const maps = await getEffectiveStockMaps([...new Set([...products.map((p) => p.id), ...componentIds])])

  const withStock =
    maps.byProduct.size === 0 && maps.variantTotalByProduct.size === 0
      ? products // tabel gudang belum di-migrate → pakai kolom lama
      : products.map((p) => {
          const effective = productStockFrom(maps, p.id)
          return effective === undefined ? p : { ...p, stock: effective }
        })

  if (paketMap.size === 0) return withStock
  const stockOf = await componentStockResolver(withStock, paketMap, maps)
  return withStock.map((p) => {
    const items = paketMap.get(p.id)
    if (!items) return p
    return { ...p, isPaket: true, paketItems: items, stock: deriveBundleStock(items, stockOf).stock }
  })
}

// Penghitung stok efektif satu KOMPONEN paket: varian → baris gudang varian, cadangan kolom lama
// product_variants.stok; produk → stok efektif produk, cadangan products.stock. Komponen arsip
// atau tak ditemukan = 0 (paketnya ikut tak bisa dibeli).
async function componentStockResolver(
  known: StoredProduct[],
  paketMap: Map<string, PaketItem[]>,
  maps?: EffectiveStockMaps,
): Promise<(item: PaketItem) => number> {
  const allItems = [...paketMap.values()].flat()
  const byId = new Map(known.map((p) => [p.id, p]))
  const missing = [...new Set(allItems.map((i) => i.productId))].filter((id) => !byId.has(id))
  const variantIds = [...new Set(allItems.map((i) => i.variantId).filter((v): v is string => Boolean(v)))]

  const supabase = createAdminClient()
  const [stockMaps, extraRows, variants] = await Promise.all([
    maps ?? getEffectiveStockMaps([...new Set(allItems.map((i) => i.productId))]),
    missing.length > 0
      ? supabase.from('products').select('id, stock, archived').in('id', missing)
      : Promise.resolve({ data: [] as { id: string; stock: number; archived: boolean }[] }),
    getVariantsByIds(variantIds),
  ])
  const extra = new Map(
    ((extraRows.data as { id: string; stock: number; archived: boolean }[] | null) ?? []).map((r) => [r.id, r]),
  )

  return (item) => {
    const own = byId.get(item.productId)
    const row = own ?? extra.get(item.productId)
    if (!row || row.archived) return 0
    if (item.variantId) {
      return stockMaps.byVariant.get(item.variantId) ?? variants.get(item.variantId)?.stock ?? 0
    }
    // Produk yang sudah ada di daftar `known` membawa stok efektif yang sudah dihitung di atas.
    if (own) return own.stock
    return productStockFrom(stockMaps, item.productId) ?? row.stock ?? 0
  }
}

// Membaca SEBAGIAN produk berdasarkan daftar id — bukan seluruh tabel.
//
// Kenapa ada, padahal readProducts() sudah ada: jalur checkout hanya butuh produk yang benar-benar
// ada di keranjang (biasanya 1–5), sementara readProducts() menarik SETIAP baris beserta SEMUA
// kolomnya, termasuk deskripsi panjang dan daftar gambar. Pada katalog 11 produk itu masih murah;
// pada 500 produk ia menjadi beban yang dibayar setiap kali ada yang checkout.
//
// Stok efektif tetap dihitung lewat applyEffectiveStock, sama seperti readProducts, jadi pemanggil
// tak perlu tahu bedanya. Array kosong bila `ids` kosong — tanpa menyentuh database sama sekali.
export async function readProductsByIds(ids: string[]): Promise<StoredProduct[]> {
  const unik = [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))]
  if (unik.length === 0) return []

  const supabase = createAdminClient()
  const { data, error } = await supabase.from('products').select('*').in('id', unik)

  if (error) {
    console.error('Gagal membaca produk (by ids) dari Supabase:', error.message)
    return []
  }

  return applyEffectiveStock((data as ProductRow[]).map(rowToStored))
}

// Membaca satu produk berdasarkan id. null bila tidak ditemukan.
export async function getProductById(id: string): Promise<StoredProduct | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) {
    console.error('Gagal membaca produk dari Supabase:', error.message)
    return null
  }

  if (!data) return null
  const [product] = await applyEffectiveStock([rowToStored(data as ProductRow)])
  return product
}

// === Tulis ===

// Menyimpan produk baru dari OMS lalu mengembalikan produk tersimpan (id & createdAt dari DB).
// Opsi harga sederhana: originalPrice = promoPrice = price (tanpa diskon).
export async function saveProduct(input: CreateProductInput): Promise<StoredProduct> {
  const supabase = createAdminClient()
  // Upload galeri (data-URL → Storage) lebih dulu agar kolom images berisi URL, bukan base64
  const gallery = await uploadGallery(sanitizeGallery(input.images))
  // Foto utama: imageUrl eksplisit → foto pertama galeri → placeholder. Upload bila masih data-URL.
  const primary = await uploadImageIfDataUrl(
    input.imageUrl?.trim() || gallery[0] || '/images/product-placeholder.png',
  )

  // promo_price = harga jual (dibayar buyer). original_price = harga asli (dicoret).
  // Bila originalPrice tak diisi / tidak lebih besar → samakan dengan harga jual (tanpa diskon).
  const promo = input.price
  const original =
    input.originalPrice !== undefined && input.originalPrice > promo ? input.originalPrice : promo

  // Produk paket: tanpa stok sendiri (0, tak pernah dibaca) dan berat DIHITUNG dari isinya —
  // berat & stok kiriman form diabaikan.
  const paketItems = input.paketItems && input.paketItems.length > 0 ? input.paketItems : undefined
  const berat = paketItems ? await computePaketBerat(paketItems) : clampBeratGram(input.berat)

  const row: Record<string, unknown> = {
    name: input.name,
    original_price: original,
    promo_price: promo,
    image_url: primary,
    images: gallery,
    category: input.category,
    badge: 'Baru', // tandai produk baru dari OMS
    sku: input.sku,
    stock: paketItems ? 0 : input.stock,
    description: input.description ?? null,
    // Minimum pembelian; clamp ≥ 1 agar tak pernah melanggar CHECK di DB
    min_order_qty: Math.max(1, Math.floor(input.minOrderQty ?? 1)),
    // Berat (gram): clamp ke rentang CHECK products_berat_check. null bila tak dikirim —
    // produk tersimpan sebagai "berat belum diisi", bukan gagal insert.
    berat,
  }

  let { data, error } = await supabase.from('products').insert(row).select('*').single()

  // Jaring pengaman: bila kolom images / min_order_qty / berat belum di-migrate, simpan ulang
  // tanpa kolom tersebut agar upload tetap jalan (foto utama tetap tersimpan di image_url).
  // PGRST204 = kolom tak dikenal PostgREST; 42703 = kolom tak ada di Postgres.
  if (error?.code === 'PGRST204' || error?.code === '42703') {
    const rowFallback = { ...row }
    delete rowFallback.images
    delete rowFallback.min_order_qty
    delete rowFallback.berat
    ;({ data, error } = await supabase.from('products').insert(rowFallback).select('*').single())
  }

  if (error || !data) {
    throw new Error(`Gagal menyimpan produk: ${error?.message ?? 'tidak diketahui'}`)
  }

  const saved = rowToStored(data as ProductRow)

  if (paketItems) {
    // Isi paket disimpan SETELAH produknya ada (FK). Gagal → produknya dihapus lagi, supaya tak
    // tertinggal "paket" tanpa isi yang tampil sebagai produk biasa berstok 0.
    try {
      await replacePaketItems(saved.id, paketItems)
    } catch (e) {
      await supabase.from('products').delete().eq('id', saved.id)
      throw e
    }
    const [withStock] = await applyEffectiveStock([saved])
    return withStock
  }

  // Stok awal dicatat ke gudang (mode single → gudang default). Kolom products.stock di atas
  // TETAP diisi nilai yang sama: bukan sebagai sumber kebenaran, tapi agar produk baru punya
  // fallback yang benar bila baris gudang gagal dibuat (mis. migration belum di-apply).
  await writeEffectiveStock({ productId: saved.id, stok: input.stock })

  return saved
}

// === Produk paket ===

// Berat paket (gram, siap-tulis) dari berat isinya saat ini. null bila ada isi yang beratnya belum
// diisi — paket tampil "berat belum diisi" di OMS sampai komponennya dilengkapi.
export async function computePaketBerat(items: PaketItem[]): Promise<number | null> {
  const ids = [...new Set(items.map((i) => i.productId))]
  if (ids.length === 0) return null
  const supabase = createAdminClient()
  const { data, error } = await supabase.from('products').select('id, berat').in('id', ids)
  if (error) {
    console.error('Gagal membaca berat isi paket:', error.message)
    return null
  }
  const beratById = new Map(
    ((data as { id: string; berat: number | null }[] | null) ?? []).map((r) => [r.id, r.berat ?? undefined]),
  )
  return clampBeratGram(bundleWeight(items, (id) => beratById.get(id)))
}

// Menghitung ulang & menyimpan berat setiap paket yang memakai produk ini — dipanggil setelah
// berat sebuah produk diubah. Mengembalikan id paket yang beratnya ditulis ulang.
export async function recomputePaketBeratUsing(productId: string): Promise<string[]> {
  const paketIds = await readPaketIdsUsingComponent(productId)
  if (paketIds.length === 0) return []
  const paketMap = await readPaketItems(paketIds)
  const supabase = createAdminClient()
  for (const [paketId, items] of paketMap) {
    const berat = await computePaketBerat(items)
    const { error } = await supabase.from('products').update({ berat }).eq('id', paketId)
    if (error) console.error(`Gagal memperbarui berat paket ${paketId}:`, error.message)
  }
  return [...paketMap.keys()]
}

// === Ubah ===

// Memperbarui sebagian field produk berdasarkan id. null bila produk tidak ditemukan.
export async function updateProduct(
  id: string,
  patch: Partial<Omit<StoredProduct, 'id' | 'createdAt'>>,
): Promise<StoredProduct | null> {
  // Petakan hanya field yang dikirim ke kolom snake_case-nya
  const dbPatch: Record<string, unknown> = {}
  if (patch.name !== undefined) dbPatch.name = patch.name
  if (patch.originalPrice !== undefined) dbPatch.original_price = patch.originalPrice
  if (patch.promoPrice !== undefined) dbPatch.promo_price = patch.promoPrice
  // Foto utama: upload bila masih data-URL (jangan simpan base64 ke image_url)
  if (patch.imageUrl !== undefined) dbPatch.image_url = await uploadImageIfDataUrl(patch.imageUrl)
  if (patch.category !== undefined) dbPatch.category = patch.category
  if (patch.badge !== undefined) dbPatch.badge = patch.badge
  if (patch.sku !== undefined) dbPatch.sku = patch.sku
  if (patch.description !== undefined) dbPatch.description = patch.description
  if (patch.archived !== undefined) dbPatch.archived = patch.archived
  if (patch.khususPaket !== undefined) dbPatch.khusus_paket = patch.khususPaket
  // Clamp ≥ 1 agar tak melanggar CHECK products_min_order_qty_check
  if (patch.minOrderQty !== undefined) {
    dbPatch.min_order_qty = Math.max(1, Math.floor(patch.minOrderQty))
  }
  // Produk paket: isi baru (bila dikirim) ditulis lebih dulu; stok tak pernah ditulis dan berat
  // selalu dihitung dari isinya — nilai stok/berat kiriman form diabaikan. Isi kosong tak berarti
  // apa-apa di sini (route menolaknya): paket tak bisa diubah kembali menjadi produk biasa lewat PATCH.
  const currentPaket = (await readPaketItems([id])).get(id)
  const newPaketItems = patch.paketItems && patch.paketItems.length > 0 ? patch.paketItems : undefined
  const paketItems = newPaketItems ?? currentPaket
  if (newPaketItems) await replacePaketItems(id, newPaketItems)

  // Berat (gram). Nilai tak valid → null = kembali ke status "belum diisi", bukan menyimpan
  // angka yang melanggar CHECK dan menggagalkan seluruh update.
  if (paketItems) {
    if (newPaketItems || patch.berat !== undefined) dbPatch.berat = await computePaketBerat(paketItems)
  } else if (patch.berat !== undefined) {
    dbPatch.berat = clampBeratGram(patch.berat)
  }
  // Galeri: upload data-URL → URL Storage, simpan array + sinkronkan foto utama ke foto pertama
  if (patch.images !== undefined) {
    const gallery = await uploadGallery(sanitizeGallery(patch.images))
    dbPatch.images = gallery
    if (gallery[0]) dbPatch.image_url = gallery[0]
  }

  // Stok TIDAK lagi ditulis ke products.stock. Sumber kebenarannya kini
  // product_stock_per_warehouse (mode single → gudang default). Kolom lama dibiarkan apa adanya
  // sebagai cadangan historis. Bila penulisan ke gudang gagal (tabel belum di-migrate), stok
  // baru dikembalikan ke kolom lama supaya perubahan admin tidak hilang.
  if (patch.stock !== undefined && !paketItems) {
    const written = await writeEffectiveStock({ productId: id, stok: patch.stock })
    if (!written) dbPatch.stock = patch.stock
  }

  // Hanya stok yang diubah & sudah tersimpan ke gudang → tak ada kolom products yang perlu
  // di-update. Supabase menolak update dengan payload kosong, jadi cukup baca ulang produknya.
  if (Object.keys(dbPatch).length === 0) return getProductById(id)

  const supabase = createAdminClient()
  let { data, error } = await supabase
    .from('products')
    .update(dbPatch)
    .eq('id', id)
    .select('*')
    .maybeSingle()

  // Fallback bila kolom images / min_order_qty / berat belum di-migrate: ulangi tanpa kolom itu
  if (error?.code === 'PGRST204' || error?.code === '42703') {
    const patchFallback = { ...dbPatch }
    delete patchFallback.images
    delete patchFallback.min_order_qty
    delete patchFallback.berat
    ;({ data, error } = await supabase
      .from('products')
      .update(patchFallback)
      .eq('id', id)
      .select('*')
      .maybeSingle())
  }

  if (error) {
    console.error('Gagal memperbarui produk di Supabase:', error.message)
    return null
  }

  if (!data) return null
  // Overlay stok gudang: baris products yang baru dikembalikan Supabase masih membawa nilai
  // products.stock yang sudah tidak otoritatif.
  const [updated] = await applyEffectiveStock([rowToStored(data as ProductRow)])
  return updated
}

// === Stok ===

// Mengembalikan stok produk ke "tersedia" saat pesanan dibatalkan: stok += quantity.
// Hanya berlaku untuk produk yang ADA di DB (produk OMS); item dummy/tak dikenal dilewati.
// Catatan: idealnya stok dikurangi saat checkout (alokasi). Selama alokasi belum ada,
// fungsi ini menambah kembali jumlah yang dibatalkan sebagai simulasi pelepasan stok.
//
// `warehouseId` = gudang pemenuh pesanan (orders.warehouse_id). Kosong → gudang default, sehingga
// pembatalan pesanan lama (sebelum kolom itu ada) tetap mengembalikan stok ke tempat yang benar
// di mode single. Bila tabel gudang belum di-migrate, penambahan jatuh ke kolom products.stock
// seperti perilaku sebelumnya.
//
// Produk paket: yang dikembalikan stok KOMPONENNYA, menurut potret isi yang disimpan RPC saat
// pesanan dibuat (`komponenPaket`, lihat orderItemsToStockItems) — bukan isi paket saat ini.
export async function restoreStock(
  orderItems: {
    productId: string
    quantity: number
    variantId?: string
    komponenPaket?: PaketItem[] | null
  }[],
  warehouseId?: string,
): Promise<void> {
  const items = orderItemsToStockItems(orderItems)

  // 1. Jalur utama: kembalikan ke stok per gudang
  await returnStockToWarehouse(
    items.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity })),
    warehouseId,
  )

  // 2. Jaring pengaman untuk produk yang belum punya baris gudang (mis. tabel belum di-migrate):
  //    tanpa ini stok yang dibatalkan tak pernah kembali.
  const supabase = createAdminClient()
  const { byProduct } = await getEffectiveStockMaps(items.map((i) => i.productId))
  for (const { productId, quantity, variantId } of items) {
    if (!quantity || quantity <= 0) continue
    if (variantId) continue // stok varian tidak disimpan di products.stock
    if (byProduct.has(productId)) continue // sudah ditangani jalur gudang di atas

    // Increment ATOMIK (menutup SEC-020). Dulu di sini stok dibaca lebih dulu lalu ditulis kembali
    // sebagai `product.stock + quantity` — nilai MUTLAK yang dihitung dari angka yang sudah bisa
    // basi begitu dua pembatalan berjalan berdampingan. Kini penjumlahannya dikerjakan Postgres.
    const { data: adjusted, error: rpcError } = await supabase.rpc('adjust_product_stock_atomic', {
      p_product_id: productId,
      p_delta: quantity,
    })
    if (!rpcError) {
      if (adjusted === null) continue // produk dummy / tidak ada di DB → lewati dengan aman
      continue
    }
    if (!isMissingFunction(rpcError)) {
      console.error('Gagal mengembalikan stok produk (RPC):', rpcError.message)
      continue
    }

    // Jalur cadangan selama migration RPC belum dijalankan — lihat catatan yang sama di
    // adjustWarehouseStock. Rawan lost update, tapi lebih baik daripada stok tak kembali sama sekali.
    console.warn(
      '[products] RPC adjust_product_stock_atomic belum ada — memakai baca-lalu-tulis yang RAWAN ' +
        'LOST UPDATE (SEC-020). Jalankan supabase/migrations/20260904120000_stok_increment_atomik.sql.',
    )
    const product = await getProductById(productId)
    if (!product) continue // produk dummy / tidak ada di DB → lewati dengan aman
    const { error } = await supabase
      .from('products')
      .update({ stock: product.stock + quantity })
      .eq('id', productId)
    if (error) console.error('Gagal mengembalikan stok produk:', error.message)
  }
}

// === Aksi massal (OMS) ===

// Mengarsipkan / memulihkan BANYAK produk sekaligus. Mengembalikan jumlah baris terpengaruh.
// Satu query `.in('id', ids)` — bukan loop update — agar aksi massal atas puluhan produk tetap
// satu perjalanan ke database.
export async function bulkSetArchived(ids: string[], archived: boolean): Promise<number> {
  if (ids.length === 0) return 0
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('products')
    .update({ archived })
    .in('id', ids)
    .select('id')

  if (error) throw new Error(`Gagal memperbarui status arsip: ${error.message}`)
  return data?.length ?? 0
}

// Mengubah kategori BANYAK produk sekaligus. Kategori divalidasi pemanggil (route handler)
// terhadap PRODUCT_CATEGORIES — DB juga menolak nilai di luar CHECK constraint.
export async function bulkSetCategory(ids: string[], category: ProductCategory): Promise<number> {
  if (ids.length === 0) return 0
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('products')
    .update({ category })
    .in('id', ids)
    .select('id')

  if (error) throw new Error(`Gagal mengubah kategori: ${error.message}`)
  return data?.length ?? 0
}

// Pesan untuk admin saat produk tak bisa dihapus karena sudah dipakai.
export const PRODUCT_IN_USE_MESSAGE =
  'Produk ini sudah pernah dibeli, dipakai di paket, atau dipakai di data lain, jadi tidak bisa dihapus. Arsipkan saja — produk hilang dari toko, riwayat pesanannya tetap utuh.'

// Dilempar bulkDeleteProducts bila database menolak penghapusan karena produknya masih dirujuk.
export class ProductInUseError extends Error {
  constructor() {
    super(PRODUCT_IN_USE_MESSAGE)
    this.name = 'ProductInUseError'
  }
}

// 23503 = foreign_key_violation. order_items.product_id (dan varian/promo di pesanan) memakai
// ON DELETE RESTRICT, jadi produk yang PERNAH DIBELI ditolak database — disengaja, itulah yang
// menjaga riwayat pesanan. Sampai 2026-10-07 penolakan ini dilaporkan sebagai "tidak ditemukan".
function isInUseError(error: { code?: string } | null): boolean {
  return error?.code === '23503'
}

// Menghapus BANYAK produk sekaligus. Baris stok per gudang & varian ikut terhapus lewat
// FK ON DELETE CASCADE. Produk yang pernah dibeli DITOLAK database (lihat isInUseError) — satu saja
// di antara `ids` sudah membatalkan seluruh penghapusan, karena DELETE-nya satu pernyataan.
export async function bulkDeleteProducts(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0
  const supabase = createAdminClient()
  const { data, error } = await supabase.from('products').delete().in('id', ids).select('id')

  if (isInUseError(error)) throw new ProductInUseError()
  if (error) throw new Error(`Gagal menghapus produk: ${error.message}`)
  return data?.length ?? 0
}

// === Hapus ===

export type DeleteProductResult = 'deleted' | 'not-found' | 'in-use' | 'error'

// Menghapus produk berdasarkan id. Hasilnya dibedakan supaya admin tak lagi diberi tahu "tidak
// ditemukan" untuk produk yang sebenarnya ada tapi sudah pernah dibeli.
export async function deleteProduct(id: string): Promise<DeleteProductResult> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('products')
    .delete()
    .eq('id', id)
    .select('id')

  if (isInUseError(error)) return 'in-use'
  if (error) {
    console.error('Gagal menghapus produk di Supabase:', error.message)
    return 'error'
  }

  return (data?.length ?? 0) > 0 ? 'deleted' : 'not-found'
}
