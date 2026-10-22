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
// `products` = pemetaan id ↔ SKU; SKU yang tak dikenal diabaikan.
export function mergeSoldCounts(
  website: Record<string, number>,
  data: TerjualChannelLain,
  products: { id: string; sku?: string }[],
): Record<string, number> {
  if (data.tampilkan !== true) return website
  const hasil: Record<string, number> = { ...website }
  for (const p of products) {
    const n = p.sku ? data.terjual[p.sku] : undefined
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) continue
    hasil[p.id] = (hasil[p.id] ?? 0) + Math.floor(n)
  }
  return hasil
}
