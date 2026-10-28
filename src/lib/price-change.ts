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

// ── Harga terbaru SAAT CHECKOUT DIBUKA ──
// Harga baris di cookie checkout adalah harga saat produk dimasukkan ke keranjang. Bila admin
// mengubah harga sesudahnya, checkout dulu tetap menampilkan harga lama sampai "Bayar Sekarang"
// memicu 409 PRICE_CHANGED (uji pemilik 28 Okt 2026: Rp13.000 → Rp14.000, hard reload pun tetap
// Rp13.000). Checkout sudah menarik data produk SEGAR, jadi baris yang harganya bisa diketahui di
// klien langsung disamakan begitu halaman dibuka.
//
// Yang disamakan HANYA baris satuan biasa: tanpa varian, bukan anggota paket. Harga otoritatifnya
// `promoPrice` produk — cabang yang sama dengan server. Baris varian (harga varian tak ada di
// respons publik) dan paket (alokasi harga paket dihitung server) dilewati; keduanya tetap dijaga
// 409 PRICE_CHANGED. Hadiah promo tak pernah ada di cookie checkout.

export const PRICE_CHANGED_SINCE_CART_MESSAGE =
  'Harga berubah sejak dimasukkan ke keranjang. Periksa total terbaru.'

export type RepriceableLine = {
  productId: string
  variantId?: string | null
  comboId?: string | null
  price: number
}

export type FreshProductPrice = { name: string; promoPrice: number }

// Murni & idempoten: bila tak ada yang berubah, `lines` dikembalikan APA ADANYA (referensi sama)
// dan `items` kosong — aman dipanggil setiap kali data produk segar tiba tanpa memicu putaran.
export function repriceLinesFromFreshProducts<T extends RepriceableLine>(
  lines: T[],
  fresh: ReadonlyMap<string, FreshProductPrice>,
): { items: PriceChangedItem[]; lines: T[] } {
  const items: PriceChangedItem[] = []
  const seen = new Set<string>()
  let berubah = false
  const next = lines.map((line) => {
    if (line.variantId || line.comboId) return line
    const product = fresh.get(line.productId)
    if (!product) return line
    // Harga tak masuk akal (bukan angka / ≤ 0) tak dipakai menimpa — biar server yang memutuskan.
    if (!Number.isFinite(product.promoPrice) || product.promoPrice <= 0) return line
    if (!Number.isFinite(line.price)) return line
    const oldPrice = Math.round(line.price)
    const newPrice = Math.round(product.promoPrice)
    if (oldPrice === newPrice) return line
    berubah = true
    const key = `${line.productId}|${oldPrice}|${newPrice}`
    if (!seen.has(key)) {
      seen.add(key)
      items.push({ productId: line.productId, name: product.name, oldPrice, newPrice })
    }
    return { ...line, price: newPrice }
  })
  return { items, lines: berubah ? next : lines }
}
