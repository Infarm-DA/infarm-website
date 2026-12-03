// src/lib/order-fulfillment.ts
// Aturan MURNI pasangan (gudang, kurir, harga) ongkir saat pesanan dibuat — inti perbaikan MGT-67.
// Tanpa I/O: pemeriksaan stok gudang dan origin kutipan tetap di route (orders/create), berkas ini
// hanya memutuskan berdasarkan hasilnya. Dipisah supaya aturan yang menentukan ongkir yang ditagih
// ke pembeli bisa diuji tanpa database dan tanpa Mengantar.
//
// ── Kenapa aturannya begini ──
// Sejak tiap gudang dikutip dari origin-nya sendiri, harga Gudang Jakarta (Rp4.080) pernah lolos
// pemeriksaan "harga ini ada di daftar tarif" walau pesanannya berakhir di Gudang Utama (Rp66.720)
// — pembeli membayar ongkir rute yang tak pernah dipakai, dan selisihnya dipotong dari saldo
// Mengantar toko (uji lokal 22 Sep 2026). Karena itu yang dicocokkan adalah PASANGAN, dan gudang
// pengganti tak boleh membuat pembeli membayar lebih dari yang ia setujui di layar.

// Satu tarif dari perbandingan ongkir antar gudang (bentuk minimum WarehouseShippingOption).
export type QuoteOption = {
  id: string // kode kurir Mengantar (mis. 'JT', 'spx')
  warehouseId: string
  price: number
}

// === Daftar tarif bisa dipakai atau tidak ===

export type QuoteAssessment =
  | { kind: 'OK'; tarifSah: number[] }
  // Mengantar MENJAWAB, tapi nol kurir → tujuan memang tak terlayani (destination_id ngawur atau
  // seluruh kurir tersaring daftar putih). Bukan gangguan sementara: tolak 422.
  | { kind: 'UNSERVICEABLE' }
  // Mengantar tak menjawab dan cache kosong → tak ada dasar membandingkan angka dari klien. Tolak
  // 503 (SEC-008): menerima angka klien di sini persis lubang yang ditutup.
  | { kind: 'UNVERIFIED' }

// Menilai hasil perbandingan ongkir server. `null` = panggilannya melempar.
export function assessShippingQuotes(
  quoted: { options: readonly QuoteOption[]; warehousesResponded: number } | null,
): QuoteAssessment {
  const tarifSah = quoted ? quoted.options.map((o) => Math.round(o.price)) : []
  if (tarifSah.length > 0) return { kind: 'OK', tarifSah }
  return quoted !== null && quoted.warehousesResponded > 0 ? { kind: 'UNSERVICEABLE' } : { kind: 'UNVERIFIED' }
}

// === Tarif pilihan pembeli ===

// Mencari tarif yang benar-benar ditawarkan untuk PASANGAN pilihan pembeli. undefined = angka dari
// klien bukan tarif sah untuk gudang/kurir itu → tolak (SHIPPING_MISMATCH), jangan ditimpa diam-diam.
//
// Tanpa `warehouseId` (klien lama) jatuh ke pencocokan harga saja. Kurir ikut dicocokkan sejak ada
// lebih dari satu kurir (Shopee Express, 2026-10-02): dua kurir bisa bertarif sama di gudang yang
// sama, dan tanpa kode kurir pesanan dibooking dengan kurir yang tak dipilih pembeli.
export function matchChosenQuote<T extends QuoteOption>(
  options: readonly T[],
  pilihan: { clientShipping: number; warehouseId?: string; courierId?: string },
): T | undefined {
  return options.find(
    (o) =>
      Math.round(o.price) === pilihan.clientShipping &&
      (!pilihan.warehouseId || o.warehouseId === pilihan.warehouseId) &&
      (!pilihan.courierId || o.id === pilihan.courierId),
  )
}

// === Gudang pengganti (gudang pilihan tak lagi sanggup) ===

// Kandidat pengganti dari daftar tarif yang SAMA: kurir yang sama dengan pilihan pembeli (ia memilih
// kurirnya, bukan sekadar harga), gudang selain gudang pilihan, satu tarif per gudang, termurah
// dulu. Route lalu memeriksa stok tiap kandidat berurutan dan memakai yang pertama lolos.
export function replacementQuoteCandidates<T extends QuoteOption>(
  options: readonly T[],
  chosen: QuoteOption,
): T[] {
  return cheapestPerWarehouse(options, chosen.warehouseId, chosen.id)
}

// Kandidat gudang LAIN untuk pesanan yang kalah balapan stok di RPC (gudang pilihan habis duluan
// oleh pembeli lain): semua kurir, satu tarif termurah per gudang, gudang yang gagal dilewati.
// Pembeli lalu diminta menghitung ulang ongkir (SHIPPING_CHANGED), bukan disuruh menyerah.
export function otherWarehouseQuotes<T extends QuoteOption>(
  options: readonly T[],
  excludeWarehouseId?: string,
): T[] {
  return cheapestPerWarehouse(options, excludeWarehouseId)
}

// Satu tarif per gudang, termurah dulu (urut stabil — daftar dari warehouse-shipping memang sudah
// urut, tapi aturan "termurah dulu" tak boleh bergantung pada janji pemanggil lain).
function cheapestPerWarehouse<T extends QuoteOption>(
  options: readonly T[],
  excludeWarehouseId?: string,
  courierId?: string,
): T[] {
  const seen = new Set<string>(excludeWarehouseId ? [excludeWarehouseId] : [])
  const out: T[] = []
  const urut = options
    .map((o, i) => ({ o, i }))
    .sort((a, b) => Math.round(a.o.price) - Math.round(b.o.price) || a.i - b.i)
  for (const { o } of urut) {
    if ((courierId && o.id !== courierId) || seen.has(o.warehouseId)) continue
    seen.add(o.warehouseId)
    out.push(o)
  }
  return out
}

// Tarif gudang pengganti ≤ yang disetujui pembeli → diterima, dan ongkir yang ditagih = tarif gudang
// itu (ongkos_kirim tetap tarif Mengantar yang asli). Lebih mahal → SHIPPING_CHANGED: pembeli tak
// boleh ditagih lebih tanpa melihat angkanya.
export function replacementPriceDecision(
  replacementPrice: number,
  approvedPrice: number,
): 'ACCEPT' | 'SHIPPING_CHANGED' {
  return replacementPrice > approvedPrice ? 'SHIPPING_CHANGED' : 'ACCEPT'
}

// Tak satu pun gudang di daftar tarif punya stok → route memakai resolveWarehouseForOrder. Bila
// gudang cadangan itu PUNYA stok, tarifnya belum pernah dikutip (daftar basi): diterima hanya bila
// origin kutipannya sama dengan gudang pilihan — tarifnya pasti identik, mis. selama
// MENGANTAR_PICKUP_ORIGIN_ID terpasang. Tak punya stok → tetap dipakai, biar RPC yang menolak
// dengan pesan stok per produk.
export function fallbackWarehouseDecision(input: {
  fallbackHasStock: boolean
  originFallback?: string | null
  originChosen?: string | null
}): 'USE_FALLBACK' | 'SHIPPING_CHANGED' {
  if (!input.fallbackHasStock) return 'USE_FALLBACK'
  return input.originFallback && input.originFallback === input.originChosen
    ? 'USE_FALLBACK'
    : 'SHIPPING_CHANGED'
}
// Apakah stok satu gudang cukup untuk SEMUA kebutuhan (stocks[i] milik needs[i]).
//
// null = produk/varian belum punya baris stok di tabel per gudang. Sejak audit U6 (13 Nov 2026) itu
// dihitung STOK 0, bukan diloloskan: dulu gudangnya tetap dipilih dan RPC checkout jatuh ke kolom
// stok lama (products.stock) — angka yang tak lagi diperbarui Kelola Stok, sehingga barang bisa
// terjual dari stok usang. Dicek di production 13 Nov: 0 dari 288 produk aktif tanpa baris, jadi
// tak ada produk yang mendadak habis karena aturan ini.
export function warehouseHasEnoughStock(
  stocks: readonly (number | null | undefined)[],
  needs: readonly { quantity: number }[],
): boolean {
  return needs.every((need, i) => (stocks[i] ?? 0) >= need.quantity)
}
