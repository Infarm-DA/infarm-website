// src/types/checkout.ts
// Tipe baris produk di halaman checkout (ringkasan produk & payload pesanan).
// Dipindah dari lib/data/dummy-checkout.ts (16 Nov 2026) — sisa berkas itu data tiruan tak terpakai.

// Satu item produk yang sedang dibeli (untuk seksi ringkasan produk di checkout)
export type CheckoutItem = {
  id: string
  name: string
  variant?: string // varian terpilih, mis. 'POC Daun 500ml' (opsional — item keranjang belum punya varian)
  quantity: number
  price: number
  imageUrl: string
  isPromoItem?: boolean // true = produk GRATIS hadiah promo (harga 0, tampil "Gratis")
  variantId?: string // varian produk yang dipilih (produk bervarian)
  variantName?: string // nama varian untuk tampilan, mis. "50 Biji"
  comboId?: string // baris ini anggota paket → server menghargainya dengan harga paket
}
