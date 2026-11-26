// src/types/product.ts
// Tipe data produk untuk digunakan di seluruh project (katalog, kartu produk, dll)

import type { PaketItem } from '@/lib/paket'

// Slug kategori produk. Dipakai untuk filter di URL (?category=...) — bukan untuk ditampilkan.
export type ProductCategory =
  | 'paket'
  | 'media-tanam'
  | 'fertilizer'
  | 'garden-tools'
  | 'hidroponik'
  | 'bag'
  | 'benih-bca'
  | 'pot'

export type Product = {
  id: string
  name: string
  originalPrice: number
  promoPrice: number
  imageUrl: string
  category: ProductCategory // kategori internal untuk penyaringan (tidak ditampilkan ke user)
  badge?: string
}

// Produk untuk kartu katalog/listing yang butuh info sosial-proof (rating + jumlah terjual).
// Superset Product; field tambahan OPSIONAL → kartu degradasi rapi bila data tak tersedia
// (mis. katalog /products yang belum mem-plumb rating/terjual). Diisi oleh getBestSellingCatalogPage.
export type CatalogCardProduct = Product & {
  soldCount?: number // total unit terjual (dari agregasi order)
  rating?: number // rata-rata rating (0–5, 1 desimal)
  reviewCount?: number // jumlah ulasan tampil (0 = belum ada → sembunyikan bintang)
}

// Produk yang disimpan via OMS ke mock database (superset Product + data gudang).
// Tetap kompatibel dengan Product agar bisa langsung dipakai kartu produk ecommerce.
export type StoredProduct = Product & {
  sku: string
  stock: number
  description?: string
  images: string[] // galeri foto (maks MAX_PRODUCT_IMAGES = 12); images[0] = foto utama (mirror imageUrl)
  archived?: boolean // true = tetap tersimpan di OMS tapi disembunyikan dari ecommerce
  createdAt: string // ISO date, untuk urutan terbaru
  minOrderQty: number // minimum pembelian per baris keranjang (pcs). 1 = tanpa batasan
  // Berat satuan dalam GRAM (integer, konvensi sama dengan harga). undefined = admin BELUM
  // mengisi → pemakai wajib memakai DEFAULT_WEIGHT_GRAM sebagai cadangan (lihat lib/shipping-weight.ts).
  // Sengaja opsional, BUKAN diisi angka default di sini: hanya dengan begitu OMS bisa membedakan
  // "belum diisi" dari "beratnya memang sebesar itu".
  berat?: number
  // Produk PAKET (bundle): tak punya stok sendiri — `stock` di atas adalah stok TURUNAN dari isinya
  // (lib/paket.ts → deriveBundleStock) dan `berat` dihitung dari berat isinya. Tak diisi = produk biasa.
  isPaket?: boolean
  paketItems?: PaketItem[] // isi paket, per SATU paket
  // KHUSUS ISI PAKET (products.khusus_paket): tak tampil di toko & tak dijual satuan, tapi stok &
  // beratnya tetap dihitung untuk paket — BEDA dengan archived. Aturannya di lib/khusus-paket.ts.
  khususPaket?: boolean
  // Produk dikenai PPN (products.kena_ppn). Harga jual SUDAH TERMASUK PPN — penanda ini hanya
  // dibaca ekspor CSV Pesanan untuk menghitung kolom PPN (lib/ppn.ts), tak mengubah harga di toko.
  kenaPpn?: boolean
}

// Payload dari form upload produk OMS (sebelum disimpan).
// Opsi harga sederhana: satu harga jual (originalPrice = promoPrice = price).
export type CreateProductInput = {
  name: string
  sku: string
  category: ProductCategory
  price: number // harga jual (dibayar buyer) → promo_price
  originalPrice?: number // harga asli (dicoret); bila > price → tampil coretan. Kosong = tanpa diskon
  stock: number
  description?: string
  imageUrl?: string // foto utama; bila kosong diambil dari images[0]
  images?: string[] // galeri foto (maks 12), data URL base64 atau URL
  minOrderQty?: number // minimum pembelian (pcs); kosong = 1 (tanpa batasan)
  berat?: number // berat satuan (GRAM); wajib diisi form OMS, kosong hanya untuk data lama
  // Isi paket. Terisi = produk paket: `stock` & `berat` di atas diabaikan (stok turunan, berat
  // dihitung dari isinya). Lihat lib/paket.ts.
  paketItems?: PaketItem[]
  kenaPpn?: boolean // produk dikenai PPN (hanya untuk ekspor; harga sudah termasuk PPN)
}

// Apakah produk sedang diskon (harga asli > harga jual) → dasar tampil harga coret.
// Reusable di semua tempat render produk (kartu, detail, keranjang) — jangan duplikat logic.
export function isProductOnSale(p: { originalPrice: number; promoPrice: number }): boolean {
  return p.originalPrice > p.promoPrice
}

// Satu ulasan pembeli untuk halaman detail produk
export type ProductReview = {
  id: string
  authorName: string
  rating: number // 1–5
  date: string // ISO date, mis. '2026-05-20'
  comment: string
  category: string // kategori filter ulasan, mis. 'Kualitas' | 'Pengiriman'
  imageUrls?: string[] // foto ulasan (opsional)
  reply?: string // balasan admin (opsional)
}

// Produk lengkap untuk Halaman Detail Produk — memperluas Product dengan galeri foto,
// rating agregat, deskripsi, dan daftar ulasan. promoPrice = harga jual efektif (setelah diskon).
export type ProductDetail = Product & {
  sku?: string // SKU produk OMS (dipakai item_id analytics GA4); kosong untuk produk dummy
  images: string[] // galeri foto produk (maksimal 12, dipakai slider)
  rating: number // rata-rata rating, mis. 5.0
  reviewCount: number // jumlah ulasan
  description: string // penjelasan / spesifikasi detail produk
  reviews: ProductReview[]
  minOrderQty?: number // minimum pembelian (pcs); undefined/1 = bebas. Produk dummy tak punya.
}
