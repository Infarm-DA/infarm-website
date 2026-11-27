// src/lib/ppn.ts
// Hitungan PPN untuk EKSPOR tim FAT (masukan FAT 26 Nov 2026). Fungsi murni, dipakai
// lib/order-export.ts dan diuji di tests/unit/ppn.test.ts.
//
// ── Aturan yang disepakati pemilik (26 Nov 2026) ──
// - Harga jual di toko SUDAH TERMASUK PPN (harga 12.000 sudah memuat PPN-nya). Pembeli membayar
//   harga itu apa adanya; PPN tidak pernah ditambahkan di atasnya. Rumus dari tim FAT:
//   PPN = (harga ÷ 1,11) × 11%. Contoh: 7.000 → 694. Ekspor hanya menampilkan PPN (tanpa DPP,
//   keputusan pemilik 26 Nov 2026).
// - Hanya produk bertanda kena PPN (products.kena_ppn, dipotret ke order_items.kena_ppn saat beli).
// - Ongkir TIDAK dikenai PPN — ongkir memang tak pernah masuk baris produk ekspor.
// - Diskon PER PRODUK (Diskon Barang = potongan harga Paket & Combo): PPN dihitung dari harga SETELAH
//   potongan itu, karena itulah harga yang dibayar untuk barangnya. Produk paket ber-SKU sendiri
//   (mis. Paket 5 Benih) dihitung sebagai produk satuan: Diskon Barang 0, PPN dari harganya.
// - Diskon PER PESANAN (promo potongan belanja): PPN tetap dihitung per produk dari harganya,
//   TIDAK dikurangi diskon pesanan. Diskonnya ditampilkan terpisah, dibagi proporsional ke baris
//   (dikonfirmasi pemilik 26 Nov 2026).

// Tarif PPN efektif dalam persen. Satu tempat — bila tarif berubah, ubah di sini saja.
export const PPN_PERSEN = 11

// PPN yang terkandung dalam harga yang SUDAH termasuk PPN: (harga ÷ 1,11) × 11%, dibulatkan ke
// rupiah terdekat. Dihitung dalam bilangan bulat (harga × 11 ÷ 111) — hasilnya sama persis dengan
// rumus FAT, tanpa galat pecahan desimal seperti 1,11 di JavaScript.
export function hitungPpn(hargaTermasukPpn: number): number {
  if (!Number.isFinite(hargaTermasukPpn) || hargaTermasukPpn <= 0) return 0
  return Math.round((hargaTermasukPpn * PPN_PERSEN) / (100 + PPN_PERSEN))
}

// Membagi satu diskon tingkat pesanan ke beberapa baris secara proporsional terhadap nilainya.
// Metode sisa terbesar: tiap bagian dibulatkan ke bawah, lalu sisa rupiahnya diberikan ke baris
// dengan pecahan terbesar — jumlah bagian SELALU persis sama dengan diskonnya (tak ada rupiah
// hilang/berlebih saat kolomnya dijumlah di spreadsheet). Diskon tak pernah melebihi nilai baris.
export function alokasikanDiskon(nilaiBaris: readonly number[], diskon: number): number[] {
  const nilai = nilaiBaris.map((n) => (Number.isFinite(n) && n > 0 ? n : 0))
  const total = nilai.reduce((a, b) => a + b, 0)
  const d = Math.min(Math.max(0, Math.round(diskon)), total)
  if (d === 0 || total === 0) return nilai.map(() => 0)

  const mentah = nilai.map((n) => (n * d) / total)
  const bagian = mentah.map((m) => Math.floor(m))
  let sisa = d - bagian.reduce((a, b) => a + b, 0)
  const urut = mentah
    .map((m, i) => ({ i, pecahan: m - Math.floor(m) }))
    .sort((a, b) => b.pecahan - a.pecahan || a.i - b.i)
  for (const { i } of urut) {
    if (sisa <= 0) break
    bagian[i] += 1
    sisa -= 1
  }
  return bagian
}
