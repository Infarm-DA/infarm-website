// src/lib/ppn.ts
// Hitungan PPN untuk EKSPOR tim FAT (masukan FAT 26 Nov 2026). Fungsi murni, dipakai
// lib/order-export.ts dan diuji di tests/unit/ppn.test.ts.
//
// ── Aturan yang disepakati pemilik (26 Nov 2026) ──
// - Harga jual di toko SUDAH TERMASUK PPN (harga 12.000 = DPP + PPN). Pembeli membayar harga itu
//   apa adanya; PPN tidak pernah ditambahkan di atasnya. Karena itu: PPN = harga × 11/111, DPP =
//   harga − PPN. Contoh: 7.000 → PPN 694, DPP 6.306.
// - Hanya produk bertanda kena PPN (products.kena_ppn, dipotret ke order_items.kena_ppn saat beli).
// - Ongkir TIDAK dikenai PPN — ongkir memang tak pernah masuk baris produk ekspor.
// - Diskon Barang = potongan harga paket/combo (harga normal − harga di paket). PPN dihitung dari
//   subtotal SETELAH potongan itu, karena itulah harga yang dibayar untuk barangnya.
// - Diskon pesanan (promo potongan belanja) dialokasikan ke baris secara proporsional dan
//   ditampilkan terpisah; PPN dihitung SEBELUM diskon pesanan, mengikuti tabel contoh tim FAT.
//   ⚠️ Belum dikonfirmasi FAT — bila PPN harus dari nilai setelah diskon pesanan, cukup ubah
//   urutan di orderItemExportRows.

// Tarif PPN efektif dalam persen. Satu tempat — bila tarif berubah, ubah di sini saja.
export const PPN_PERSEN = 11

// Memecah harga yang SUDAH termasuk PPN menjadi DPP + PPN (rupiah bulat). PPN dibulatkan ke rupiah
// terdekat, lalu DPP = harga − PPN supaya DPP + PPN selalu persis sama dengan harganya.
export function pecahPpn(hargaTermasukPpn: number): { dpp: number; ppn: number } {
  if (!Number.isFinite(hargaTermasukPpn) || hargaTermasukPpn <= 0) return { dpp: 0, ppn: 0 }
  const ppn = Math.round((hargaTermasukPpn * PPN_PERSEN) / (100 + PPN_PERSEN))
  return { dpp: hargaTermasukPpn - ppn, ppn }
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
