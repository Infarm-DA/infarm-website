// src/lib/mengantar-custom-products.ts
// Menyusun `customProducts` booking Mengantar (POST /order): daftar produk yang dicetak di tabel
// produk pada LABEL RESI. Fungsi MURNI, tanpa akses DB/jaringan — supaya aturannya bisa diuji unit.
//
// ── Kontrak (docs resmi: https://api-public.mengantar.com/docs/id/create-order.md) ──
// Tiap baris: `name` & `qty` wajib; `variant`, `price`, `weight` (kg, bawaan 1) opsional.
// Dua syarat, dan pelanggarannya membuat SELURUH booking ditolak 400 "Error in orders":
//   1. `quantity` pesanan  = Σ qty
//   2. `weight` pesanan    = Σ (qty × weight)
// Karena itu fungsi ini mengembalikan ketiganya sekaligus — pemanggil wajib memakai `quantity` dan
// `weight` dari sini, bukan menghitung sendiri.
//
// ── Kenapa berat pesanan TIDAK boleh berubah dari yang dikutip ke pembeli ──
// Ongkir di checkout dikutip dengan shippingWeightKg() (kg dibulatkan 2 desimal, minimal 1 kg), dan
// Mengantar menagih dari `weight` yang kita kirim (kg ditagih = ceil(kg − 0,3)). Mengirim berat
// presisi (mis. 1,304) padahal yang dikutip 1,30 akan menaikkan tagihan 1 kg tanpa dibayar pembeli.
// Jadi total baris dipaksa sama dengan berat yang dikutip: selisih pembulatan/minimal 1 kg
// dititipkan ke SATU baris (`adjustedIndex`) — berat per produk di label boleh sedikit melenceng,
// berat yang ditagih tidak.
//
// ── Kenapa `weight` yang dikirim = hasil penjumlahan baris, bukan target ──
// Penjumlahan desimal di komputer tak selalu persis (3 × 0,1 = 0,30000000000000004). Kalau
// Mengantar membandingkan tanpa toleransi, mengirim target "bulat" bisa ditolak padahal angkanya
// benar. Mengirim Σ yang dihitung dengan urutan yang sama dengan daftar barisnya paling dekat dengan
// cara siapa pun menjumlahkannya. Σ itu dijaga TIDAK PERNAH melebihi target, sebab berat sedikit di
// atas batas (1,3000000000000003) bisa ditagih satu kilogram lebih; sedikit di bawah tak mengubah
// tagihan karena target selalu 2 desimal.
//
// ── `price` sengaja tidak dikirim ──
// Dokumentasi menyebut `price` sebagai field sistem yang DITOLAK di permintaan publik "di mana pun
// letaknya", tapi juga menerimanya di dalam customProducts — dua pernyataan yang bertentangan. Tak
// mengirimnya menghapus risiko itu, dan label kurir memang tak perlu memuat harga.
//
// Bila syarat tak bisa dipenuhi dengan aman, fungsi mengembalikan `null` dan booking berjalan seperti
// sebelum fitur ini ada (tanpa customProducts, quantity 1). Label tanpa tabel produk lebih baik
// daripada booking yang ditolak setelah uang pembeli masuk.

import { effectiveWeightGram } from '@/lib/shipping-weight'

// Panjang maksimal nama/varian per baris. Dokumentasi tak menyebut batas; 100 mengikuti batas
// `parcelContent` kita supaya label tak dipenuhi satu nama yang sangat panjang.
export const CUSTOM_PRODUCT_TEXT_MAX = 100

// Pembulatan berat per baris (kg). 6 desimal = miligram: cukup halus untuk menyerap selisih, cukup
// pendek untuk dibaca di label.
const WEIGHT_DECIMALS = 6
const WEIGHT_FACTOR = 10 ** WEIGHT_DECIMALS

// Selisih di bawah ini dianggap tak ada, jadi tak perlu dititipkan ke baris mana pun (kg).
const WEIGHT_TOLERANCE_KG = 1e-6

// Seberapa jauh Σ boleh berada DI BAWAH target (kg). Baris penampung ber-qty n hanya bisa bergeser
// per n miligram, jadi Σ tak selalu bisa persis. 1 gram aman: target 2 desimal (langkah 10 g), dan
// tarif hanya berubah saat berat melewati batas x,3 kg — mustahil dilewati dengan turun < 10 g dari
// target yang sudah di atas batas itu.
const UNDER_TARGET_MAX_KG = 0.001

// Satu baris pesanan yang akan dicetak di label.
export type CustomProductLine = {
  name: string
  // SKU (varian bila ada, selain itu produk). Bila terisi, label mencetak SKU — bukan nama — agar tim
  // gudang mencocokkan barang saat packing (permintaan pemilik 1 Des 2026). Kosong → nama + varian.
  sku?: string
  variantName?: string
  quantity: number
  berat?: number | null // gram per satuan (products.berat); kosong → berat cadangan
}

export type MengantarCustomProduct = {
  name: string
  qty: number
  variant?: string
  weight: number // kg per satuan
}

export type CustomProductsPayload = {
  customProducts: MengantarCustomProduct[]
  quantity: number // Σ qty — WAJIB dipakai sebagai `quantity` pesanan
  weight: number // Σ (qty × weight) — WAJIB dipakai sebagai `weight` pesanan
  adjustedIndex: number | null // baris penampung selisih berat (null = tak ada selisih)
}

// Panjang maksimal Deskripsi Paket (`parcelContent`) yang dikirim ke kurir.
export const PARCEL_CONTENT_MAX = 100

// Deskripsi Paket di label resi: "JumlahX SKU" per baris, dipisah koma — mis.
// "2x NT-POC-BUAH500, 1x NT-PKT-CABE" (permintaan pemilik 1 Des 2026; jumlah di depan supaya
// tim gudang langsung membaca berapa yang diambil). Label standar Mengantar hanya
// mencetak kolom ini, bukan tabel customProducts, jadi SKU untuk tim gudang harus ada di sini.
// Baris tanpa SKU memakai nama produk. Kosong → 'Produk pertanian'. Dipotong rapi di 100 karakter.
export function buildParcelDescription(
  items: { name: string; sku?: string; quantity: number }[],
): string {
  const parts = items
    .map((i) => {
      const label = (i.sku?.trim() || i.name?.trim() || '').replace(/\s+/g, ' ')
      if (!label) return ''
      const qty = Math.floor(i.quantity)
      return Number.isFinite(qty) && qty > 0 ? `${qty}x ${label}` : label
    })
    .filter(Boolean)
  const joined = parts.length > 0 ? parts.join(', ') : 'Produk pertanian'
  return joined.length > PARCEL_CONTENT_MAX ? `${joined.slice(0, PARCEL_CONTENT_MAX - 1)}…` : joined
}

function clampText(text: string): string {
  const t = text.trim()
  return t.length > CUSTOM_PRODUCT_TEXT_MAX ? `${t.slice(0, CUSTOM_PRODUCT_TEXT_MAX - 1)}…` : t
}

function roundWeight(kg: number): number {
  return Math.round(kg * WEIGHT_FACTOR) / WEIGHT_FACTOR
}

// Urutan calon baris penampung selisih berat. Baris ber-qty 1 lebih dulu: selisihnya masuk utuh
// tanpa dibagi, jadi angka di label tetap pendek. Sisanya dari yang terberat — bagian selisih per
// satuannya paling kecil dibanding beratnya sendiri, dan paling mampu menampung selisih negatif.
function adjustableOrder(products: MengantarCustomProduct[]): number[] {
  return products
    .map((p, i) => i)
    .sort((a, b) => {
      const singleA = products[a].qty === 1 ? 0 : 1
      const singleB = products[b].qty === 1 ? 0 : 1
      if (singleA !== singleB) return singleA - singleB
      return products[b].qty * products[b].weight - products[a].qty * products[a].weight
    })
}

// Baris penampung untuk selisih `delta` (kg): yang pertama yang beratnya tetap > 0 setelah
// menampungnya, beserta berat barunya. null bila tak ada baris yang sanggup.
function pickAdjustment(
  products: MengantarCustomProduct[],
  delta: number,
): { index: number; weight: number } | null {
  for (const i of adjustableOrder(products)) {
    const weight = roundWeight(products[i].weight + delta / products[i].qty)
    if (weight > 0) return { index: i, weight }
  }
  return null
}

// Σ (qty × weight) dengan urutan yang sama dengan daftar baris.
export function sumCustomProductWeight(products: MengantarCustomProduct[]): number {
  return products.reduce((acc, p) => acc + p.qty * p.weight, 0)
}

// Menyusun customProducts yang jumlah qty & beratnya cocok dengan pesanan, atau null bila tak aman.
// `targetWeightKg` = berat yang dikutip ke pembeli (shippingWeightKg dari baris yang sama).
export function buildCustomProducts(
  lines: CustomProductLine[],
  targetWeightKg: number,
): CustomProductsPayload | null {
  if (!Number.isFinite(targetWeightKg) || targetWeightKg <= 0) return null

  // Baris dengan jumlah tak valid dilewati — aturan yang sama dengan totalWeightGram, supaya
  // baris yang tak ikut dihitung beratnya juga tak muncul di label.
  const products: MengantarCustomProduct[] = []
  for (const line of lines) {
    const qty = Math.floor(line.quantity)
    if (!Number.isFinite(qty) || qty <= 0) continue
    // SKU sudah membedakan varian, jadi kolom varian hanya dipakai saat jatuh ke nama produk.
    const sku = line.sku?.trim() ?? ''
    const product: MengantarCustomProduct = {
      name: clampText(sku || line.name) || 'Produk',
      qty,
      weight: effectiveWeightGram(line.berat) / 1000,
    }
    const variant = !sku && line.variantName ? clampText(line.variantName) : ''
    if (variant) product.variant = variant
    products.push(product)
  }
  if (products.length === 0) return null

  // === Titipkan selisih berat ke satu baris ===
  let adjustedIndex: number | null = null
  const delta = targetWeightKg - sumCustomProductWeight(products)
  if (Math.abs(delta) > WEIGHT_TOLERANCE_KG) {
    const pick = pickAdjustment(products, delta)
    if (!pick) return null
    products[pick.index].weight = pick.weight
    adjustedIndex = pick.index
  }

  // === Pastikan Σ tak melebihi target ===
  // Pembulatan 6 desimal di atas — atau galat desimal penjumlahan biasa — bisa membuat Σ sedikit di
  // atas target. Turunkan satu langkah (1 miligram per satuan) sampai tidak lagi, maksimal 5 kali.
  let weight = sumCustomProductWeight(products)
  for (let i = 0; i < 5 && weight > targetWeightKg; i += 1) {
    // Langkahnya per SATUAN (bukan dibagi qty seperti selisih di atas): dibagi qty, langkah 1 mg
    // akan hilang dalam pembulatan 6 desimal dan Σ tak pernah turun.
    const index = adjustedIndex ?? adjustableOrder(products)[0]
    const lowered = roundWeight(products[index].weight - 1 / WEIGHT_FACTOR)
    if (!(lowered > 0)) return null
    products[index].weight = lowered
    adjustedIndex = index
    weight = sumCustomProductWeight(products)
  }
  // Masih di atas target walau sekecil apa pun → bisa ditagih satu kilogram lebih.
  if (weight > targetWeightKg) return null
  if (targetWeightKg - weight > UNDER_TARGET_MAX_KG) return null

  const quantity = products.reduce((acc, p) => acc + p.qty, 0)
  return { customProducts: products, quantity, weight, adjustedIndex }
}
