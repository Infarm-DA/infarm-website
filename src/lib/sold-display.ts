// src/lib/sold-display.ts
// Angka "N terjual" yang TAMPIL di toko — fungsi murni.
//
// Saklar `tampilkan_terjual_channel_lain` (store_settings) MATI → angka website saja (perilaku
// lama). NYALA → website + angka channel lain (tabel terjual_channel_lain, diisi pemilik dari CSV
// laporan penjualan nyata marketplace/mitra). Hanya untuk TAMPILAN: urutan Katalog Terlaris,
// dashboard & laporan OMS tetap memakai angka website (getCachedSalesCountByProduct).

export const SAKLAR_TERJUAL_CHANNEL_LAIN = 'tampilkan_terjual_channel_lain'

// Nilai setting → nyala/mati. Hanya 'true' (huruf apa pun) yang menyalakan; nilai lain, kosong,
// atau setting yang tak terbaca = MATI — gangguan baca tak boleh diam-diam menaikkan angka.
export function saklarNyala(value: string | null | undefined): boolean {
  return (value ?? '').trim().toLowerCase() === 'true'
}

export function mergeSoldCounts(
  website: Record<string, number>,
  channelLain: Record<string, number>,
  nyala: boolean,
): Record<string, number> {
  if (!nyala) return website
  const hasil: Record<string, number> = { ...website }
  for (const [id, n] of Object.entries(channelLain)) {
    if (!Number.isFinite(n) || n <= 0) continue
    hasil[id] = (hasil[id] ?? 0) + Math.floor(n)
  }
  return hasil
}
