// src/lib/product-validation.ts
// Validasi form produk OMS (upload & edit). Fungsi murni — dipakai bersama oleh
// halaman upload dan modal edit. Cek duplikat SKU bersifat async (lihat /api/products/check-sku),
// TIDAK di file ini karena butuh akses server.

import type { ProductCategory } from '@/types/product'
import { WEIGHT_GRAM_MAX, WEIGHT_GRAM_MIN } from '@/lib/shipping-weight'

// === Batasan ===
// "+" untuk SKU paket gabungan (mis. NT-NPK10-1KG+NT-MIRACLE-130) dan "/" untuk ukuran (mis.
// GT-SLG-DOF5/8): SKU ini sudah dipakai di marketplace & label gudang, jadi diterima apa adanya (26 Okt 2026).
export const SKU_REGEX = /^[A-Z0-9+/-]+$/
export const NAME_MIN = 3
export const NAME_MAX = 200
export const DESC_MIN = 20
// 3000 sejak 2026-10-23: deskripsi benih BCA tim sales (spesifikasi + legalitas benih + cara semai)
// 2.006–2.516 karakter. Tak ada batas di kolom database (products.description = text).
export const DESC_MAX = 3000
export const PRICE_MIN = 100
export const PRICE_MAX = 99_999_999
export const STOCK_MIN = 0
export const STOCK_MAX = 999_999
export const MIN_ORDER_QTY_MIN = 1
export const MIN_ORDER_QTY_MAX = 999
// Ambang "harga kecil": di bawah ini admin DIINGATKAN (bukan dipaksa) menaikkan minimum pembelian,
// karena order 1 pcs berisiko di bawah batas minimum payment gateway & tak menutup ongkir.
export const LOW_PRICE_THRESHOLD = 5_000
// Target nilai minimal satu baris produk saat menyarankan minimum pembelian (≈ batas Xendit).
export const SUGGESTED_LINE_TOTAL = 10_000
// Ambang "stok menipis" kini PERSEN per gudang — lihat src/lib/low-stock.ts
// (DEFAULT_LOW_STOCK_PERCENT), bukan lagi jumlah pcs di sini.
// 12 sejak 2026-10-23: slide KV benih tim sales sampai S10–S12. Database menjaganya dengan CHECK
// products_images_max12 (migration 20261023130000); batas ini dipakai form OMS, API produk, impor massal, dan slider toko.
export const MAX_PRODUCT_IMAGES = 12
// 2MB per foto YANG DIKIRIM ke server (sesudah dikecilkan di browser, lihat @/lib/compress-image).
// Server menegakkan angka yang sama (SEC-019); ia juga membatasi egress Supabase, karena toko
// menyajikan berkas asli tanpa optimasi Vercel.
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024
// Batas berkas MENTAH yang boleh dipilih admin. Sengaja jauh di atas MAX_IMAGE_BYTES: berkas besar
// dikecilkan dulu di browser, jadi PIC toko tak perlu mengompres foto sendiri.
export const MAX_INPUT_IMAGE_BYTES = 20 * 1024 * 1024
// Batas total foto BARU dalam satu kali Simpan. Batas body request fungsi Vercel ±4,5 MB dan TIDAK
// bisa dinaikkan; sisa ruangnya untuk field lain. Melebihi ini → Vercel membalas 413 sebelum kode
// kita berjalan, dan OMS dulu hanya menampilkan "Gagal menyimpan perubahan" (25 Nov 2026).
export const MAX_SAVE_PAYLOAD_BYTES = 4 * 1024 * 1024
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const ACCEPTED_IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp' // untuk atribut input accept

// === Validator per field (mengembalikan pesan error atau undefined) ===

// Validasi format SKU (bukan duplikat — duplikat dicek async ke server).
export function validateSkuFormat(sku: string): string | undefined {
  const v = sku.trim()
  if (!v) return 'SKU tidak boleh kosong'
  if (!SKU_REGEX.test(v)) return 'SKU hanya boleh huruf kapital, angka, tanda hubung (-), plus (+), dan garis miring (/)'
  return undefined
}

export function validateName(name: string): string | undefined {
  const v = name.trim()
  if (!v) return 'Nama produk tidak boleh kosong'
  if (v.length < NAME_MIN) return 'Nama produk minimal 3 karakter'
  if (v.length > NAME_MAX) return 'Nama produk maksimal 200 karakter'
  return undefined
}

export function validateCategory(category: ProductCategory | ''): string | undefined {
  if (!category) return 'Pilih kategori produk'
  return undefined
}

// Rupiah TIDAK punya satuan pecahan yang dipakai, dan kolom DB-nya `integer`. Harga pecahan yang
// lolos ke sini tidak ditolak Postgres melainkan DIBULATKAN diam-diam saat assignment, sehingga
// harga tersimpan berbeda dari yang diketik admin tanpa pesan error apa pun (SEC-030). Karena itu
// integer diperiksa di sini, sejajar dengan validateStock.
export function validatePrice(price: number | ''): string | undefined {
  if (price === '' || Number.isNaN(Number(price))) return 'Harga tidak boleh kosong'
  const n = Number(price)
  if (!Number.isInteger(n)) return 'Harga harus bilangan bulat (tanpa koma)'
  if (n < PRICE_MIN) return 'Harga minimal Rp 100'
  if (n > PRICE_MAX) return 'Harga melebihi batas maksimal'
  return undefined
}

// Harga asli opsional. Bila diisi wajib > harga jual (biar coretan bermakna).
//
// Number.isInteger dipanggil SEBELUM perbandingan lain karena ia sekaligus menutup NaN dan
// Infinity: keduanya membuat `orig <= promo` maupun `orig > PRICE_MAX` bernilai false, jadi versi
// lama meloloskan keduanya lewat jalur "tidak ada error". PRICE_MIN juga ikut ditegakkan di sini —
// dulu terlewat, sehingga harga coret Rp 1 bisa masuk selama masih di atas harga jual.
export function validateOriginalPrice(
  originalPrice: number | '' | undefined,
  price: number | '',
): string | undefined {
  if (originalPrice === '' || originalPrice === undefined) return undefined // opsional
  const orig = Number(originalPrice)
  const promo = price === '' ? 0 : Number(price)
  if (!Number.isInteger(orig)) return 'Harga asli harus bilangan bulat (tanpa koma)'
  if (orig < PRICE_MIN) return 'Harga asli minimal Rp 100'
  if (orig <= promo) return 'Harga asli harus lebih besar dari harga jual'
  if (orig > PRICE_MAX) return 'Harga melebihi batas maksimal'
  return undefined
}

export function validateStock(stock: number | ''): string | undefined {
  if (stock === '') return 'Stok tidak boleh kosong'
  const n = Number(stock)
  if (!Number.isInteger(n)) return 'Stok harus bilangan bulat'
  if (n < STOCK_MIN) return 'Stok tidak boleh negatif'
  if (n > STOCK_MAX) return 'Stok melebihi batas maksimal'
  return undefined
}

export function validateDescription(description: string): string | undefined {
  const v = description.trim()
  if (!v) return 'Deskripsi tidak boleh kosong'
  if (v.length < DESC_MIN) return 'Deskripsi terlalu singkat, minimal 20 karakter'
  if (v.length > DESC_MAX) return `Deskripsi maksimal ${DESC_MAX} karakter`
  return undefined
}

export function validateImages(count: number): string | undefined {
  if (count < 1) return 'Wajib upload minimal 1 gambar'
  if (count > MAX_PRODUCT_IMAGES) return `Maksimal ${MAX_PRODUCT_IMAGES} gambar per produk`
  return undefined
}

// Validasi satu file gambar MENTAH yang dipilih admin (tipe & ukuran sebelum dikecilkan).
// Batas 2MB per foto diperiksa sesudah pengecilan, di prepareProductImage.
export function validateImageFile(file: Pick<File, 'type' | 'size'>): string | undefined {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    return 'Format gambar tidak didukung, gunakan JPG, PNG, atau WEBP'
  }
  if (file.size > MAX_INPUT_IMAGE_BYTES) {
    return `Ukuran file maksimal ${MAX_INPUT_IMAGE_BYTES / (1024 * 1024)}MB`
  }
  return undefined
}

// Total ukuran foto BARU (data-URL) yang akan ikut terkirim saat Simpan. Foto yang sudah tersimpan
// berupa URL Storage dan tak ikut dihitung — ukurannya hanya puluhan byte. Panjang string = byte,
// karena data-URL base64 seluruhnya ASCII.
export function newImagesPayloadBytes(images: readonly string[]): number {
  return images.reduce((sum, img) => (img.startsWith('data:') ? sum + img.length : sum), 0)
}

// Pesan galat bila foto baru terlalu besar untuk satu kali Simpan, atau undefined bila muat.
export function validateImagesPayload(images: readonly string[]): string | undefined {
  const bytes = newImagesPayloadBytes(images)
  if (bytes <= MAX_SAVE_PAYLOAD_BYTES) return undefined
  const mb = (n: number) => (n / (1024 * 1024)).toFixed(1).replace('.', ',')
  return (
    `Foto baru terlalu besar untuk disimpan sekaligus (${mb(bytes)} MB, batas ${mb(MAX_SAVE_PAYLOAD_BYTES)} MB). ` +
    'Hapus beberapa foto baru, simpan, lalu tambahkan sisanya.'
  )
}

// Pesan untuk respons 413 dari Vercel (body terlalu besar) — terjadi sebelum route kita berjalan,
// jadi tak ada JSON error dari server.
export const PAYLOAD_TOO_LARGE_MESSAGE =
  'Foto yang dikirim terlalu besar untuk sekali simpan. Hapus beberapa foto baru, simpan, lalu tambahkan sisanya.'

// Minimum pembelian (pcs): wajib bilangan bulat 1–999. 1 = tanpa batasan.
export function validateMinOrderQty(qty: number | ''): string | undefined {
  if (qty === '' || Number.isNaN(qty)) return 'Minimal pembelian wajib diisi'
  if (!Number.isInteger(qty)) return 'Minimal pembelian harus bilangan bulat'
  if (qty < MIN_ORDER_QTY_MIN) return `Minimal pembelian minimal ${MIN_ORDER_QTY_MIN}`
  if (qty > MIN_ORDER_QTY_MAX) return `Minimal pembelian maksimal ${MIN_ORDER_QTY_MAX}`
  return undefined
}

// Berat satuan (GRAM): wajib, bilangan bulat positif dalam rentang CHECK products_berat_check.
// Wajib karena berat adalah dasar ongkir — produk tanpa berat membuat buyer dikutip tarif cadangan
// yang bisa jauh dari tarif riil, dan selisihnya ditanggung toko.
export function validateBerat(berat: number | ''): string | undefined {
  if (berat === '' || Number.isNaN(Number(berat))) return 'Berat wajib diisi'
  const n = Number(berat)
  if (!Number.isInteger(n)) return 'Berat harus bilangan bulat (gram)'
  if (n < WEIGHT_GRAM_MIN) return 'Berat minimal 1 gram'
  if (n > WEIGHT_GRAM_MAX) return 'Berat maksimal 1.000.000 gram (1 ton)'
  return undefined
}

// Saran jumlah minimum agar satu baris produk mencapai ±SUGGESTED_LINE_TOTAL.
// HANYA saran (ditampilkan sebagai hint) — keputusan akhir tetap di admin.
// Mengembalikan null bila harga tak valid atau produk sudah cukup mahal.
export function suggestMinOrderQty(price: number | ''): number | null {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null
  if (price >= LOW_PRICE_THRESHOLD) return null
  return Math.min(MIN_ORDER_QTY_MAX, Math.ceil(SUGGESTED_LINE_TOTAL / price))
}

// Apakah harga tergolong kecil → tampilkan peringatan non-blocking di form.
export function isLowPrice(price: number | ''): boolean {
  return typeof price === 'number' && Number.isFinite(price) && price > 0 && price < LOW_PRICE_THRESHOLD
}

// === Validasi seluruh form (sinkron; tanpa cek duplikat SKU) ===

export type ProductFieldKey =
  | 'sku'
  | 'name'
  | 'category'
  | 'price'
  | 'originalPrice'
  | 'stock'
  | 'minOrderQty'
  | 'berat'
  | 'description'
  | 'images'

export type ProductFieldErrors = Partial<Record<ProductFieldKey, string>>

export type ProductFormValues = {
  sku: string
  name: string
  category: ProductCategory | ''
  price: number | ''
  originalPrice?: number | ''
  stock: number | ''
  minOrderQty: number | ''
  berat: number | ''
  description: string
  imageCount: number
}

// Urutan field untuk auto-scroll ke error pertama saat submit
export const PRODUCT_FIELD_ORDER: ProductFieldKey[] = [
  'sku',
  'name',
  'category',
  'price',
  'originalPrice',
  'stock',
  'minOrderQty',
  'berat',
  'description',
  'images',
]

// Menjalankan semua validator sinkron sekaligus. Duplikat SKU (async) digabung terpisah.
export function validateProductForm(values: ProductFormValues): ProductFieldErrors {
  const errors: ProductFieldErrors = {}
  const sku = validateSkuFormat(values.sku)
  if (sku) errors.sku = sku
  const name = validateName(values.name)
  if (name) errors.name = name
  const category = validateCategory(values.category)
  if (category) errors.category = category
  const price = validatePrice(values.price)
  if (price) errors.price = price
  const originalPrice = validateOriginalPrice(values.originalPrice, values.price)
  if (originalPrice) errors.originalPrice = originalPrice
  const stock = validateStock(values.stock)
  if (stock) errors.stock = stock
  const minOrderQty = validateMinOrderQty(values.minOrderQty)
  if (minOrderQty) errors.minOrderQty = minOrderQty
  const berat = validateBerat(values.berat)
  if (berat) errors.berat = berat
  const description = validateDescription(values.description)
  if (description) errors.description = description
  const images = validateImages(values.imageCount)
  if (images) errors.images = images
  return errors
}
