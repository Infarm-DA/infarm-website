// src/app/api/products/list/route.ts
// API daftar produk. DUA bentuk respons (SEC-066):
//   - ?fresh=1 → KHUSUS ADMIN OMS: seluruh produk (termasuk diarsipkan & khusus isi paket) dengan
//                semua field, tanpa cache. Dipakai halaman Produk, Promosi, Paket/Combo, Ulasan baru.
//   - tanpa fresh → PUBLIK: hanya produk yang tampil di toko (tampilDiToko), field ringkas, di-cache
//                CDN 60 dtk (lib/cdn-cache.ts). Toko sendiri tak lagi memanggilnya (memakai by-ids &
//                halaman ber-ISR); pemakai yang tersisa adalah uji e2e checkout.
//
// ── Kenapa dipisah ──
// Dulu satu respons publik memuat SEMUA produk termasuk yang diarsipkan dan khusus isi paket, plus
// field internal (deskripsi, galeri, isi paket) — siapa pun bisa memetakan katalog internal. Dan
// `?fresh=1` yang melewati cache bisa dipanggil siapa pun: tiap panggilan menjalankan fungsi dan
// membaca seluruh katalog dari database (biaya Vercel/Supabase tanpa batas).
//
// ⚠️ Respons admin WAJIB no-store. Kalau suatu saat diberi header cache publik, CDN bisa menyimpan
// daftar lengkap lalu menyajikannya ke pengunjung biasa.

import { NextResponse } from 'next/server'
import { readProducts } from '@/lib/mock-db/products'
import { requireAdmin } from '@/lib/oms-guard'
import { FRESH_PARAM, NO_STORE_CACHE_CONTROL, PUBLIC_CDN_CACHE_CONTROL } from '@/lib/cdn-cache'
import { tampilDiToko } from '@/lib/khusus-paket'
import type { StoredProduct } from '@/types/product'

// Supabase (createAdminClient) butuh runtime Node.js (bukan Edge)
export const runtime = 'nodejs'

// Fungsinya tetap dinamis (selalu membaca Supabase saat dijalankan); yang menyimpan respons publik
// adalah CDN, lewat header Cache-Control di bawah.
export const dynamic = 'force-dynamic'

// Field yang memang terlihat di toko (kartu/halaman produk). Stok ikut karena halaman produk sudah
// menampilkannya ("Stok: N"); yang disembunyikan hanyalah produk yang belum/tidak tayang dan data
// internal (deskripsi panjang, galeri, isi paket, tanggal input).
function toPublicProduct(p: StoredProduct) {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    category: p.category,
    originalPrice: p.originalPrice,
    promoPrice: p.promoPrice,
    imageUrl: p.imageUrl,
    ...(p.badge ? { badge: p.badge } : {}),
    stock: p.stock,
    minOrderQty: p.minOrderQty,
    ...(p.berat !== undefined ? { berat: p.berat } : {}),
    ...(p.isPaket ? { isPaket: true } : {}),
  }
}

export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.get(FRESH_PARAM) === '1'

  if (fresh) {
    const unauthorized = await requireAdmin()
    if (unauthorized) return unauthorized
    const products = await readProducts()
    return NextResponse.json(
      { products, count: products.length },
      { headers: { 'Cache-Control': NO_STORE_CACHE_CONTROL } },
    )
  }

  const products = (await readProducts()).filter(tampilDiToko).map(toPublicProduct)
  return NextResponse.json(
    { products, count: products.length },
    { headers: { 'Cache-Control': PUBLIC_CDN_CACHE_CONTROL } },
  )
}
