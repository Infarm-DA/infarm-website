// src/lib/price-change.ts
// Deteksi "harga berubah sejak halaman dibuka" (409 PRICE_CHANGED di /api/orders/create).
// Murni — tanpa I/O, aman diimpor route handler, halaman klien, maupun unit test.
//
// ── Masalah yang ditutup ──
// Server SELALU menagih harga otoritatif dari DB (K-3), dan itu benar. Tetapi pembeli yang halaman
// produk/checkout-nya sudah terbuka sebelum admin mengubah harga tak pernah diberi tahu: uji preview
// 28 Okt 2026, harga Rp15.000 → Rp10.000, checkout menampilkan total Rp37.000 sementara pesanan &
// tagihan Midtrans dibuat Rp27.000. Bila harganya NAIK, pembeli ditagih lebih mahal dari yang ia
// lihat. Pola yang sama dengan ongkir (SHIPPING_CHANGED) dan kuota promo (PROMO_QUOTA_EXHAUSTED):
// tolak, beri tahu angka barunya, biarkan pembeli menekan bayar lagi.
//
// ── Dasar perbandingan ──
// 1. Per baris: harga SATUAN yang dikirim klien (`price` tiap item) vs harga satuan hasil hitung
//    server (promo_price / harga varian / alokasi paket). Hadiah promo dilewati — klien tak
//    mengirimnya, dan harganya selalu 0.
// 2. Total: `totalAmount` klien vs total server yang dihitung pada ONGKIR YANG SAMA dengan yang
//    dipilih pembeli (lihat pemanggil: bila server memindah ke gudang bertarif lebih murah, total
//    pembandingnya dihitung ulang dengan ongkir pilihan pembeli, supaya pemindahan gudang yang sah
//    tak dianggap perubahan harga). Selisih total saja (mis. promo baru mulai/berakhir) tetap
//    dianggap berubah, walau tak ada harga satuan yang bergeser.
// Semua angka dibulatkan ke rupiah utuh sebelum dibandingkan.

export type PriceCheckLine = {
  productId: string
  variantId?: string
  comboId?: string
  name: string
  // Harga satuan yang dikirim klien. null/undefined/bukan angka = klien tak mengirimnya untuk baris
  // ini → perbandingan per baris dilewati (totalnya tetap dibandingkan).
  clientPrice?: number | null
  // Harga satuan otoritatif hasil hitung server.
  serverPrice: number
  // Hadiah promo (harga 0, disisipkan server) — tak pernah dibandingkan.
  isGift?: boolean
}

export type PriceChangedItem = {
  productId: string
  variantId?: string
  comboId?: string
  name: string
  oldPrice: number // harga satuan yang dilihat pembeli (dikirim klien)
  newPrice: number // harga satuan yang akan ditagih server
}

export type PriceChangeResult = {
  changed: boolean
  items: PriceChangedItem[]
  totalDiffers: boolean
}

export function detectPriceChange(
  lines: PriceCheckLine[],
  clientTotal: number,
  serverTotal: number,
): PriceChangeResult {
  const items: PriceChangedItem[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    if (line.isGift) continue
    if (typeof line.clientPrice !== 'number' || !Number.isFinite(line.clientPrice)) continue
    const oldPrice = Math.round(line.clientPrice)
    const newPrice = Math.round(line.serverPrice)
    if (oldPrice === newPrice) continue
    // Baris kembar (produk+varian+paket sama, harga sama) cukup disebut sekali.
    const key = `${line.productId}|${line.variantId ?? ''}|${line.comboId ?? ''}|${oldPrice}|${newPrice}`
    if (seen.has(key)) continue
    seen.add(key)
    items.push({
      productId: line.productId,
      ...(line.variantId ? { variantId: line.variantId } : {}),
      ...(line.comboId ? { comboId: line.comboId } : {}),
      name: line.name,
      oldPrice,
      newPrice,
    })
  }
  const totalDiffers = Math.round(clientTotal) !== Math.round(serverTotal)
  return { changed: items.length > 0 || totalDiffers, items, totalDiffers }
}

// Pesan untuk pembeli. Satu sumber, dipakai server (field `error`) dan bisa dipakai klien.
export function priceChangedMessage(itemsChanged: boolean): string {
  return itemsChanged
    ? 'Harga produk berubah sejak halaman dibuka. Periksa total baru lalu bayar lagi.'
    : 'Total pembayaran berubah sejak halaman dibuka. Periksa total baru lalu bayar lagi.'
}

// Kunci pencocokan baris keranjang ↔ item berubah: produk + varian + paket. Produk yang sama bisa
// muncul sebagai satuan DAN anggota paket dengan harga berbeda — keduanya harus dibedakan.
export function priceLineKey(line: { productId: string; variantId?: string | null; comboId?: string | null }): string {
  return `${line.productId}|${line.variantId ?? ''}|${line.comboId ?? ''}`
}
