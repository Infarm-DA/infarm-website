// src/lib/mock-db/reviews.ts
// Akses data ulasan produk (ditulis dari form /review, dibaca storefront & OMS).
//
// ISOLASI: seluruh akses data ulasan lewat fungsi di file ini.
// Di-back oleh Supabase (tabel public.reviews, FK ke products).
//
// SERVER-ONLY: jangan diimpor dari komponen 'use client'.
//
// DUA CLIENT, dan pembagiannya disengaja (SEC-032):
//   • createPublicClient() — anon, TUNDUK RLS. Dipakai tiga fungsi baca storefront yang hanya
//     mengambil ulasan `visible = true`. Policy "Public dapat membaca ulasan tampil"
//     (migration 20260622110000) mengizinkan persis baris yang sama, jadi service_role tak
//     memberi kemampuan tambahan apa pun di jalur ini — ia hanya melucuti lapisan pertahanan
//     kedua. Terverifikasi live 2026-09-07: service_role melihat 10 baris, anon 9; satu ulasan
//     tersembunyi benar-benar ditahan database.
//   • createAdminClient() — service_role, MENEMBUS RLS. Tetap dipakai untuk yang memang butuh:
//     daftar OMS (ikut membaca ulasan tersembunyi), pengecekan produk yang sudah diulas, dan
//     seluruh penulisan.

import 'server-only'
import { createAdminClient, createPublicClient } from '@/lib/supabase/server'
import type { ProductReview } from '@/types/product'

const PLACEHOLDER_IMAGE = '/images/product-placeholder.png'

// === Pemetaan baris DB ===

type ReviewRow = {
  id: string
  product_id: string
  author_name: string
  rating: number
  comment: string
  category: string | null
  image_urls: string[]
  reply: string | null
  visible: boolean
  created_at: string
  order_invoice: string | null // terisi = ulasan dari pembeli terverifikasi (terikat ke pesanan)
  // Opsional: kolom baru (migration 20260918160000). Absen/NULL = lingkungan yang belum
  // menjalankannya → dianggap 'buyer', sama seperti seluruh data lama.
  source?: string | null
}

// Baris reviews + data produk hasil join (untuk tampilan OMS)
type ReviewWithProductRow = ReviewRow & {
  products: { name: string; sku: string; image_url: string } | null
}

// Payload pembuatan ulasan baru dari form publik
export type CreateReviewInput = {
  productId: string
  authorName: string
  rating: number
  comment: string
  category?: string
  imageUrls?: string[]
  orderInvoice?: string // nomor_invoice pesanan asal — untuk cegah ulasan ganda (order+produk)
}

// Dilempar saat produk pada suatu pesanan sudah pernah diulas (pelanggaran unique constraint).
export class DuplicateReviewError extends Error {
  constructor() {
    super('Produk ini sudah pernah kamu ulas untuk pesanan tersebut.')
    this.name = 'DuplicateReviewError'
  }
}

// Bentuk ulasan untuk halaman Manajemen Ulasan OMS (sudah termasuk info produk)
export type OmsReviewData = {
  id: string
  customerName: string
  productName: string
  productSku: string
  productImage: string
  rating: number
  comment: string
  images: string[]
  date: string
  reply?: string
  visible: boolean
  // 'internal' = dimasukkan admin lewat OMS, bukan dari pembeli. Hanya dipakai layar OMS;
  // storefront sengaja tidak menampilkannya (lihat migration 20260918160000).
  source: ReviewSource
}

// Asal ulasan. 'buyer' = dari pembeli lewat /review; 'internal' = dimasukkan admin lewat OMS.
export type ReviewSource = 'buyer' | 'internal'

// Masukan pembuatan ulasan internal dari OMS.
export type ManualReviewInput = {
  productId: string
  authorName: string
  rating: number
  comment: string
  category?: string
  // Tanggal tampil ulasan. Boleh mundur — ulasan awal katalog biasanya menyalin testimoni lama,
  // dan menaruhnya semua di hari peluncuran membuat deretan tanggalnya terlihat janggal.
  createdAt?: string
}

// === Baca (storefront) ===

// Mengambil ulasan yang tampil (visible) untuk satu produk, terbaru dulu.
export async function getReviewsByProduct(productId: string): Promise<ProductReview[]> {
  const supabase = createPublicClient()
  const { data, error } = await supabase
    .from('reviews')
    .select('*')
    .eq('product_id', productId)
    .eq('visible', true)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Gagal membaca ulasan dari Supabase:', error.message)
    return []
  }

  return (data as ReviewRow[]).map((r) => ({
    id: r.id,
    authorName: r.author_name,
    rating: r.rating,
    date: r.created_at,
    comment: r.comment,
    category: r.category ?? 'Umum',
    imageUrls: r.image_urls?.length ? r.image_urls : undefined,
    reply: r.reply ?? undefined,
  }))
}

// Menghitung rata-rata rating & jumlah ulasan tampil untuk satu produk.
export async function getProductRatingSummary(
  productId: string,
): Promise<{ rating: number; reviewCount: number }> {
  const supabase = createPublicClient()
  const { data, error } = await supabase
    .from('reviews')
    .select('rating')
    .eq('product_id', productId)
    .eq('visible', true)

  if (error || !data || data.length === 0) {
    return { rating: 0, reviewCount: 0 }
  }

  const sum = data.reduce((acc, r) => acc + (r.rating as number), 0)
  // Bulatkan rata-rata ke 1 desimal (mis. 4.7)
  return { rating: Math.round((sum / data.length) * 10) / 10, reviewCount: data.length }
}

// Ringkasan rating (rata-rata + jumlah) untuk BANYAK produk sekaligus, di-group per product_id.
// Dipakai kartu katalog beranda agar tak query per-produk (1 query untuk semua). Produk tanpa
// ulasan tampil tak ada di map (pemanggil perlakukan sebagai rating 0 / sembunyikan bintang).
export async function getRatingSummaryByProduct(): Promise<
  Record<string, { rating: number; reviewCount: number }>
> {
  const supabase = createPublicClient()
  const { data, error } = await supabase
    .from('reviews')
    .select('product_id, rating')
    .eq('visible', true)

  const out: Record<string, { rating: number; reviewCount: number }> = {}
  if (error || !data) return out

  // Akumulasi sum & count per product_id di memori, lalu rata-rata (bulat 1 desimal).
  const acc: Record<string, { sum: number; count: number }> = {}
  for (const r of data) {
    const pid = r.product_id as string | null
    if (!pid) continue
    const a = (acc[pid] ??= { sum: 0, count: 0 })
    a.sum += r.rating as number
    a.count += 1
  }
  for (const [pid, a] of Object.entries(acc)) {
    out[pid] = { rating: Math.round((a.sum / a.count) * 10) / 10, reviewCount: a.count }
  }
  return out
}

// === Tulis (form publik) ===

// Menyimpan ulasan baru. Mengembalikan id ulasan yang dibuat.
// Melempar DuplicateReviewError bila (order_invoice, product_id) sudah ada (unique violation).
export async function createReview(input: CreateReviewInput): Promise<string> {
  const supabase = createAdminClient()

  const base = {
    product_id: input.productId,
    author_name: input.authorName,
    rating: input.rating,
    comment: input.comment,
    category: input.category ?? null,
    image_urls: input.imageUrls ?? [],
  }

  let { data, error } = await supabase
    .from('reviews')
    .insert({ ...base, order_invoice: input.orderInvoice ?? null })
    .select('id')
    .single()

  // Fallback aman bila kolom order_invoice belum di-migrate (kode error kolom tak dikenal)
  if (error && (error.code === 'PGRST204' || error.code === '42703')) {
    ;({ data, error } = await supabase.from('reviews').insert(base).select('id').single())
  }

  // Unique violation (order+produk sudah diulas) → duplikat
  if (error?.code === '23505') {
    throw new DuplicateReviewError()
  }
  if (error || !data) {
    throw new Error(`Gagal menyimpan ulasan: ${error?.message ?? 'tidak diketahui'}`)
  }

  return data.id as string
}

// Daftar product_id yang SUDAH diulas untuk sebuah pesanan (dipakai form review agar
// produk yang sudah diulas tidak bisa diulas lagi). Array kosong bila belum ada / error.
export async function getReviewedProductIds(orderInvoice: string): Promise<string[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('reviews')
    .select('product_id')
    .eq('order_invoice', orderInvoice)

  if (error || !data) return []
  return (data as { product_id: string }[]).map((r) => r.product_id)
}

// Versi BATCH getReviewedProductIds: product_id yang sudah diulas, dikelompokkan per nomor invoice.
// Dipakai halaman Pesanan Saya yang menampilkan semua pesanan sebuah email sekaligus — satu query
// untuk seluruh daftar, bukan satu per pesanan. Invoice tanpa ulasan tak punya entri di Map.
export async function getReviewedProductIdsByOrders(
  orderInvoices: string[],
): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>()
  if (orderInvoices.length === 0) return result

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('reviews')
    .select('order_invoice, product_id')
    .in('order_invoice', orderInvoices)

  if (error || !data) return result
  for (const row of data as { order_invoice: string | null; product_id: string }[]) {
    if (!row.order_invoice) continue
    const set = result.get(row.order_invoice) ?? new Set<string>()
    set.add(row.product_id)
    result.set(row.order_invoice, set)
  }
  return result
}

// === Baca & moderasi (OMS) ===

// Mengambil seluruh ulasan beserta info produk (join) untuk dashboard OMS, terbaru dulu.
export async function listReviewsForOms(): Promise<OmsReviewData[]> {
  const supabase = createAdminClient()
  // Sebut FK eksplisit (products!reviews_product_id_fkey) karena ada >1 relasi reviews→products
  // di skema — tanpa ini embed ambigu & query gagal (OMS jadi kosong).
  const { data, error } = await supabase
    .from('reviews')
    .select('*, products!reviews_product_id_fkey(name, sku, image_url)')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Gagal membaca ulasan OMS dari Supabase:', error.message)
    return []
  }

  return (data as ReviewWithProductRow[]).map((r) => ({
    id: r.id,
    customerName: r.author_name,
    productName: r.products?.name ?? '(produk dihapus)',
    productSku: r.products?.sku ?? '-',
    productImage: r.products?.image_url || PLACEHOLDER_IMAGE,
    rating: r.rating,
    comment: r.comment,
    images: r.image_urls ?? [],
    date: r.created_at,
    reply: r.reply ?? undefined,
    visible: r.visible,
    source: r.source === 'internal' ? 'internal' : 'buyer',
  }))
}

// Menyimpan/menghapus balasan admin untuk sebuah ulasan. reply kosong = hapus balasan.
export async function setReviewReply(id: string, reply: string | null): Promise<boolean> {
  const supabase = createAdminClient()
  const { error } = await supabase.from('reviews').update({ reply }).eq('id', id)
  if (error) {
    console.error('Gagal menyimpan balasan ulasan:', error.message)
    return false
  }
  return true
}

// Menyetel apakah ulasan tampil di storefront (visible).
export async function setReviewVisibility(id: string, visible: boolean): Promise<boolean> {
  const supabase = createAdminClient()
  const { error } = await supabase.from('reviews').update({ visible }).eq('id', id)
  if (error) {
    console.error('Gagal mengubah visibilitas ulasan:', error.message)
    return false
  }
  return true
}

// === Ulasan internal (dimasukkan admin lewat OMS) ===

// Menyimpan ulasan internal. order_invoice sengaja NULL: ulasan ini memang tidak terikat pesanan,
// jadi ia juga tak ikut aturan "satu ulasan per pesanan per produk" yang menjaga ulasan pembeli.
// Mengembalikan id ulasan baru.
export async function createManualReview(input: ManualReviewInput): Promise<string> {
  const supabase = createAdminClient()

  const { data, error } = await supabase
    .from('reviews')
    .insert({
      product_id: input.productId,
      author_name: input.authorName,
      rating: input.rating,
      comment: input.comment,
      category: input.category ?? null,
      image_urls: [],
      order_invoice: null,
      source: 'internal',
      // created_at diserahkan ke DEFAULT now() bila tanggal tak diisi.
      ...(input.createdAt ? { created_at: input.createdAt } : {}),
    })
    .select('id')
    .single()

  // 42703/PGRST204 = kolom source belum ada (migration 20260918160000 belum dijalankan). Sengaja
  // TIDAK ada fallback menyimpan tanpa kolom itu: ulasan internal yang masuk tanpa penanda tak bisa
  // dibedakan lagi dari ulasan pembeli selamanya — lebih baik gagal keras dan menyuruh migrasi.
  if (error?.code === '42703' || error?.code === 'PGRST204') {
    throw new Error(
      'Kolom reviews.source belum ada. Jalankan migration 20260918160000 lebih dulu sebelum menambah ulasan internal.',
    )
  }
  if (error || !data) {
    throw new Error(`Gagal menyimpan ulasan internal: ${error?.message ?? 'tidak diketahui'}`)
  }

  return data.id as string
}

// Menghapus ulasan berdasarkan id. HANYA ulasan internal yang boleh terhapus lewat fungsi ini —
// filter `source = 'internal'` ada di query, bukan cuma di layar, supaya ulasan pembeli sungguhan
// tak bisa lenyap karena salah id atau payload yang disusun tangan.
// Mengembalikan jumlah baris yang benar-benar terhapus.
export async function deleteInternalReviews(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('reviews')
    .delete()
    .in('id', ids)
    .eq('source', 'internal')
    .select('id')

  if (error) {
    console.error('Gagal menghapus ulasan internal:', error.message)
    return 0
  }
  return (data ?? []).length
}
