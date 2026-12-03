// src/lib/sold-display.ts
// Angka "N terjual" yang TAMPIL di toko — fungsi murni.
//
// Sumber tambahan: src/data/terjual-channel-lain.json, DI KODE (bukan database — keputusan pemilik
// 2026-10-22): penjualan NYATA produk yang sama di channel lain (marketplace, mitra) per SKU, diisi
// dari CSV lewat scripts/impor-terjual.mjs, plus saklar `tampilkan`.
//   tampilkan = false → angka website saja (perilaku lama)
//   tampilkan = true  → website + channel lain
// Hanya untuk TAMPILAN: urutan Katalog Terlaris, dashboard & laporan OMS tetap angka website
// (getCachedSalesCountByProduct). Panduan: docs/terjual-channel-lain.md.

export type TerjualChannelLain = {
  tampilkan: boolean
  diperbarui: string | null
  terjual: Record<string, number> // SKU → unit terjual (total, bukan tambahan)
}

// Gabungkan angka website (per product id) dengan angka channel lain (per SKU).
// `products` = pemetaan id ↔ SKU produk; `variants` = pemetaan SKU varian → produk induk.
// SKU varian DIJUMLAHKAN ke produk induknya (keputusan pemilik 2026-12-03: satu kartu = satu angka,
// mis. Polybag INF-150 + INF-225 + INF-400 → kartu Polybag). SKU yang tak dikenal diabaikan.
// Tiap SKU dihitung sekali saja, walau (tak semestinya) muncul sebagai SKU produk sekaligus varian.
export function mergeSoldCounts(
  website: Record<string, number>,
  data: TerjualChannelLain,
  products: { id: string; sku?: string }[],
  variants: { productId: string; sku: string }[] = [],
): Record<string, number> {
  if (data.tampilkan !== true) return website
  const hasil: Record<string, number> = { ...website }
  const terpakai = new Set<string>()
  const tambah = (productId: string, sku: string | undefined) => {
    if (!sku || terpakai.has(sku)) return
    const n = data.terjual[sku]
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return
    terpakai.add(sku)
    hasil[productId] = (hasil[productId] ?? 0) + Math.floor(n)
  }
  for (const p of products) tambah(p.id, p.sku)
  // Hanya varian dari produk yang dikenal: produk induk yang tak ada di daftar (mis. diarsipkan
  // dan disaring pemanggil) tak boleh muncul lewat SKU variannya.
  const dikenal = new Set(products.map((p) => p.id))
  for (const v of variants) if (dikenal.has(v.productId)) tambah(v.productId, v.sku)
  return hasil
}
