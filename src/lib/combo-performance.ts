// src/lib/combo-performance.ts
// Hitungan "Performa Paket" di halaman OMS Paket & Combo — fungsi MURNI (tanpa DB) supaya aturan
// hitungnya bisa diuji. Baris mentahnya dibaca readComboSales (lib/mock-db/combos.ts).
//
// ── Aturan hitung (keputusan pemilik 2026-10-21, permintaan tim sales) ──
// 1. Hanya pesanan LUNAS yang dihitung — dan yang kemudian dibatalkan dikeluarkan (paket yang
//    batal & dananya dikembalikan bukan paket terjual). Penyaringnya di readComboSales.
// 2. Paket terjual = JUMLAH PAKET, bukan jumlah pesanan. Satu pesanan berisi 3 paket = 3.
//    Sebelumnya getComboSalesCount menghitung pasangan (paket, pesanan), jadi 3 paket dalam satu
//    pesanan terbaca 1.
// 3. Omzet paket = harga yang dibayar untuk barang-barang paket (price_at_purchase × qty — harga
//    hasil alokasi paket), di luar ongkir & diskon tingkat pesanan.
//
// ── Kenapa jumlah paket DIHITUNG, bukan dibaca ──
// order_items tak menyimpan "berapa paket" — hanya kuantitas tiap produk. Jumlah paket diturunkan
// dengan comboMultiplier (aturan yang sama dengan keranjang & orders/create) terhadap ISI PAKET
// SEKARANG. Isi paket bisa diedit setelah terjual, dan paket bisa dihapus; untuk kasus itu dipakai
// FPB kuantitasnya (paket A1-B1 dibeli 3 → 3-3 → 3). FPB bisa meleset hanya bila paketnya sendiri
// berisi kuantitas yang punya faktor bersama (A2-B4 sekali beli → FPB 2) DAN isinya sudah diubah
// sejak terjual — tebakan terbaik yang tersedia tanpa snapshot isi paket per pesanan.

import { comboMultiplier } from '@/lib/cart-lines'

// Satu baris order_items yang berasal dari paket, dari pesanan yang dihitung.
export type ComboSaleRow = {
  comboId: string
  orderId: string
  productId: string
  quantity: number
  price: number // price_at_purchase — harga satuan hasil alokasi paket
  orderDate: string // orders.created_at (ISO)
}

// Isi paket SEKARANG (dari product_combos) — cukup yang dibutuhkan hitungan ini.
export type ComboDefinition = {
  id: string
  name: string
  isActive: boolean
  items: { productId: string; name: string; quantity: number }[]
}

export type ComboProductPerformance = {
  productId: string
  name: string
  viaCombo: number // unit terjual lewat paket INI
  satuan: number // unit terjual di luar paket mana pun (bukan hadiah promo) — sama untuk semua paket
  porsiCombo: number // viaCombo / (viaCombo + satuan), 0–100 dibulatkan; 0 bila keduanya 0
}

export type ComboPerformance = {
  comboId: string
  name: string
  // false = paketnya sudah dihapus, tapi riwayat penjualannya tetap dilaporkan.
  exists: boolean
  isActive: boolean
  paketTerjual: number
  pesanan: number
  omzet: number
  terakhirTerjual: string | null // ISO tanggal pesanan terbaru
  produk: ComboProductPerformance[]
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

// Berapa paket yang diwakili baris-baris SATU pesanan untuk SATU paket.
export function countPaket(
  lines: { productId: string; quantity: number }[],
  definition?: ComboDefinition,
): number {
  if (definition) {
    const n = comboMultiplier(definition.items, lines)
    if (n !== null) return n
  }
  const fpb = lines.reduce((acc, l) => gcd(acc, Math.max(0, Math.floor(l.quantity))), 0)
  return Math.max(1, fpb)
}

// Menyusun performa semua paket. Paket tanpa penjualan tetap muncul (angka 0) — paket yang tak
// laku justru yang paling perlu terlihat. Paket terhapus muncul hanya bila punya penjualan.
export function aggregateComboPerformance(input: {
  rows: ComboSaleRow[]
  combos: ComboDefinition[]
  // Unit terjual SATUAN per produk (di luar paket, bukan hadiah promo) dalam periode yang sama.
  satuanUnits: Map<string, number>
  // Nama produk untuk paket terhapus / produk yang sudah dikeluarkan dari isi paket.
  productNames?: Map<string, string>
}): ComboPerformance[] {
  const defById = new Map(input.combos.map((c) => [c.id, c]))

  // Kelompokkan baris per paket, lalu per pesanan.
  const byCombo = new Map<string, Map<string, ComboSaleRow[]>>()
  for (const row of input.rows) {
    let orders = byCombo.get(row.comboId)
    if (!orders) byCombo.set(row.comboId, (orders = new Map()))
    const lines = orders.get(row.orderId)
    if (lines) lines.push(row)
    else orders.set(row.orderId, [row])
  }

  const comboIds = [...new Set([...input.combos.map((c) => c.id), ...byCombo.keys()])]

  const result = comboIds.map((comboId): ComboPerformance => {
    const def = defById.get(comboId)
    const orders = byCombo.get(comboId) ?? new Map<string, ComboSaleRow[]>()

    let paketTerjual = 0
    let omzet = 0
    let terakhirTerjual: string | null = null
    const viaCombo = new Map<string, number>()

    for (const lines of orders.values()) {
      paketTerjual += countPaket(lines, def)
      for (const l of lines) {
        omzet += l.price * l.quantity
        viaCombo.set(l.productId, (viaCombo.get(l.productId) ?? 0) + l.quantity)
        if (!terakhirTerjual || l.orderDate > terakhirTerjual) terakhirTerjual = l.orderDate
      }
    }

    // Produk: isi paket sekarang (urutan definisi) + produk yang pernah terjual lewat paket ini
    // tapi sudah dikeluarkan dari isinya.
    const nameOf = new Map<string, string>()
    for (const it of def?.items ?? []) nameOf.set(it.productId, it.name)
    const productIds = [...new Set([...(def?.items ?? []).map((i) => i.productId), ...viaCombo.keys()])]
    const produk = productIds.map((productId): ComboProductPerformance => {
      const via = viaCombo.get(productId) ?? 0
      const satuan = input.satuanUnits.get(productId) ?? 0
      return {
        productId,
        name: nameOf.get(productId) ?? input.productNames?.get(productId) ?? 'Produk',
        viaCombo: via,
        satuan,
        porsiCombo: via + satuan > 0 ? Math.round((via / (via + satuan)) * 100) : 0,
      }
    })

    return {
      comboId,
      name: def?.name ?? 'Paket terhapus',
      exists: Boolean(def),
      isActive: def?.isActive ?? false,
      paketTerjual,
      pesanan: orders.size,
      omzet,
      terakhirTerjual,
      produk,
    }
  })

  // Terlaris dulu; seri → omzet; seri lagi → nama, supaya urutan stabil antar muat ulang.
  return result.sort(
    (a, b) => b.paketTerjual - a.paketTerjual || b.omzet - a.omzet || a.name.localeCompare(b.name),
  )
}
