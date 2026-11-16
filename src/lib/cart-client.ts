// src/lib/cart-client.ts
// Helper SISI-KLIEN untuk membaca/menulis cookie keranjang (`infarm_cart`) langsung dari browser.
// Dipakai oleh interaksi tombol (mis. "+ Keranjang") yang berjalan di komponen 'use client'.
// Catatan: pembacaan keranjang dari Server Component nanti memakai cookies() di lib/cart.ts.

import type { CartItem, CheckoutPromoSnapshot } from '@/types/cart'
import { markProductAddedToCart } from '@/lib/recently-viewed'
import {
  addCombo,
  addLooseItem,
  removeLooseLine,
  setComboCount,
  updateLooseQuantity,
  type ComboUnit,
} from '@/lib/cart-lines'

// === Konstanta cookie ===
const CART_COOKIE_NAME = 'infarm_cart'
// Snapshot item yang dipilih user di keranjang untuk dibawa ke halaman checkout
const CHECKOUT_COOKIE_NAME = 'infarm_checkout'
// Snapshot promo/combo tercapai yang dibawa ke checkout (untuk diteruskan ke order nanti)
const CHECKOUT_PROMO_COOKIE_NAME = 'infarm_checkout_promo'
const CART_COOKIE_MAX_AGE = 60 * 60 * 24 * 7 // 7 hari (dalam detik)

// Event global agar UI lain (mis. badge jumlah di navbar) bisa ikut update tanpa reload
export const CART_UPDATED_EVENT = 'infarm:cart-updated'

// Event khusus untuk memicu efek "pop/getar" pada ikon keranjang saat animasi terbang menyentuhnya
export const CART_BUMP_EVENT = 'infarm:cart-bump'

// Event untuk memunculkan toast notifikasi sukses ("Berhasil ditambahkan ke keranjang")
export const CART_TOAST_EVENT = 'infarm:cart-toast'

// Event saat item checkout (pilihan dari keranjang) diperbarui
export const CHECKOUT_UPDATED_EVENT = 'infarm:checkout-updated'

// Memunculkan toast sukses dari mana saja (StickyBuyBar, BundleOffer, dll). Pesan opsional.
export function showCartToast(message?: string): void {
  window.dispatchEvent(new CustomEvent(CART_TOAST_EVENT, { detail: { message } }))
}

// === Baca Cookie ===

// Membaca seluruh isi keranjang dari cookie browser. Mengembalikan array kosong bila belum ada/rusak.
export function getCart(): CartItem[] {
  if (typeof document === 'undefined') return [] // guard: jangan jalan saat SSR

  return decodeItems(readRawCookie(CART_COOKIE_NAME))
}

// Menghitung total jumlah item di keranjang (untuk badge angka di navbar)
export function getCartCount(): number {
  return getCart().reduce((total, item) => total + item.quantity, 0)
}

// === Store untuk useSyncExternalStore (React) ===
// Memungkinkan komponen membaca cookie keranjang secara reaktif tanpa setState di effect.

const EMPTY_CART: CartItem[] = [] // referensi stabil untuk snapshot SSR

// Cache snapshot agar getSnapshot mengembalikan referensi yang sama hingga keranjang berubah
// (syarat useSyncExternalStore — mencegah render berulang tanpa henti).
let snapshotCache: CartItem[] | null = null

// Snapshot keranjang di klien (dibuild dari cookie, lalu di-cache sampai ada perubahan)
export function getCartSnapshot(): CartItem[] {
  if (snapshotCache === null) snapshotCache = getCart()
  return snapshotCache
}

// Snapshot untuk SSR — selalu kosong karena cookie tak terbaca di server lewat path ini
export function getServerCartSnapshot(): CartItem[] {
  return EMPTY_CART
}

// Berlangganan perubahan keranjang; invalidasi cache lalu beri tahu React saat ada event.
export function subscribeCart(callback: () => void): () => void {
  const handler = () => {
    snapshotCache = null // paksa getCartSnapshot membangun referensi baru
    callback()
  }
  window.addEventListener(CART_UPDATED_EVENT, handler)
  return () => window.removeEventListener(CART_UPDATED_EVENT, handler)
}

// === Tulis Cookie ===

// Menambahkan produk SATUAN ke keranjang lalu menyimpannya kembali ke cookie.
// Baris dibedakan per (productId + variantId + paket): produk yang sama di dalam paket adalah baris
// TERSENDIRI dan tak pernah ikut bertambah di sini (aturannya di lib/cart-lines.ts).
// Jika baris satuan yang sama sudah ada, jumlahnya diakumulasi. Mengembalikan keranjang terbaru.
export function addToCart(item: CartItem): CartItem[] {
  const cart = addLooseItem(getCart(), item)
  writeCart(cart)
  // Catat pernah di-cart → dikecualikan dari rekomendasi "Dilihat Sebelumnya"
  markProductAddedToCart(item.productId)
  return cart
}

// Menambahkan SATU paket/combo ke keranjang (harga alokasi paket, ditandai comboId).
// Baris satuan produk yang sama TIDAK disentuh — dulu baris itu ditimpa jadi anggota paket dan
// barang satuan milik pembeli hilang diam-diam. Jumlah paket diatur lewat setComboCountInCart.
export function addComboToCart(
  comboId: string,
  items: { productId: string; quantity: number; price: number }[],
): CartItem[] {
  const cart = addCombo(getCart(), comboId, items)
  // Catat tiap produk combo pernah di-cart → dikecualikan dari rekomendasi "Dilihat Sebelumnya"
  for (const it of items) markProductAddedToCart(it.productId)
  writeCart(cart)
  return cart
}

// Mengubah jumlah paket (N): setiap anggota = jumlahnya per paket × N. N < 1 mengeluarkan paket.
export function setComboCountInCart(comboId: string, units: ComboUnit[], count: number): CartItem[] {
  const cart = setComboCount(getCart(), comboId, units, count)
  writeCart(cart)
  return cart
}

// Menghapus SEMUA produk yang termasuk sebuah combo (dicocokkan lewat comboId) dari keranjang.
// Dipakai saat user meng-uncheck sebuah paket combo. Mengembalikan keranjang terbaru.
export function removeComboFromCart(comboId: string): CartItem[] {
  const cart = getCart().filter((i) => i.comboId !== comboId)
  writeCart(cart)
  return cart
}

// Mengubah jumlah (quantity) satu baris SATUAN (produk + varian tertentu). Jumlah < 1 menghapus
// baris tsb. Anggota paket tak tersentuh — jumlahnya hanya berubah lewat setComboCountInCart.
export function updateQuantity(productId: string, quantity: number, variantId?: string): CartItem[] {
  const cart = updateLooseQuantity(getCart(), productId, quantity, variantId)
  writeCart(cart)
  return cart
}

// Menghapus satu baris SATUAN (produk + varian tertentu). Anggota paket dihapus lewat
// removeComboFromCart, karena paket hanya sah bila utuh. Mengembalikan keranjang terbaru.
export function removeFromCart(productId: string, variantId?: string): CartItem[] {
  const cart = removeLooseLine(getCart(), productId, variantId)
  writeCart(cart)
  return cart
}

// Menyimpan array keranjang ke cookie (base64) dan memberi tahu UI lain lewat custom event.
function writeCart(cart: CartItem[]): void {
  writeCookie(CART_COOKIE_NAME, cart)

  // Beri tahu komponen lain (mis. badge navbar) bahwa keranjang berubah
  window.dispatchEvent(new CustomEvent(CART_UPDATED_EVENT))
}

// Mengosongkan keranjang + snapshot checkout & promo (dipanggil setelah order berhasil dibuat).
// Menghapus ketiga cookie lalu memberi tahu UI (badge navbar, halaman checkout) agar ikut kosong.
export function clearCart(): void {
  if (typeof document === 'undefined') return
  for (const name of [CART_COOKIE_NAME, CHECKOUT_COOKIE_NAME, CHECKOUT_PROMO_COOKIE_NAME]) {
    document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`
  }
  snapshotCache = null
  // checkoutSnapshotCache diinvalidasi oleh handler subscribeCheckout saat event di-dispatch
  window.dispatchEvent(new CustomEvent(CART_UPDATED_EVENT))
  window.dispatchEvent(new CustomEvent(CHECKOUT_UPDATED_EVENT))
}

// === Item Checkout (snapshot pilihan dari keranjang) ===

// Menyimpan item yang dipilih user di keranjang ke cookie checkout, dipakai halaman /checkout.
export function setCheckoutItems(items: CartItem[]): void {
  if (typeof document === 'undefined') return
  writeCookie(CHECKOUT_COOKIE_NAME, items)
  checkoutSnapshotCache = null // invalidasi snapshot
  window.dispatchEvent(new CustomEvent(CHECKOUT_UPDATED_EVENT))
}

// Membaca item pilihan untuk checkout. Kosong bila user belum lewat halaman keranjang.
export function getCheckoutItems(): CartItem[] {
  if (typeof document === 'undefined') return []
  return decodeItems(readRawCookie(CHECKOUT_COOKIE_NAME))
}

// === Snapshot promo/combo untuk checkout ===

// Menyimpan ringkasan promo/combo yang tercapai saat menuju checkout (untuk diteruskan ke order nanti).
export function setCheckoutPromo(snapshot: CheckoutPromoSnapshot): void {
  if (typeof document === 'undefined') return
  writeCookie(CHECKOUT_PROMO_COOKIE_NAME, snapshot)
}


// Store useSyncExternalStore untuk item checkout (dibaca reaktif di halaman /checkout)
let checkoutSnapshotCache: CartItem[] | null = null

export function getCheckoutSnapshot(): CartItem[] {
  if (checkoutSnapshotCache === null) checkoutSnapshotCache = getCheckoutItems()
  return checkoutSnapshotCache
}

export function getServerCheckoutSnapshot(): CartItem[] {
  return EMPTY_CART
}

export function subscribeCheckout(callback: () => void): () => void {
  const handler = () => {
    checkoutSnapshotCache = null
    callback()
  }
  window.addEventListener(CHECKOUT_UPDATED_EVENT, handler)
  return () => window.removeEventListener(CHECKOUT_UPDATED_EVENT, handler)
}

// === Util ===

// Mengambil nilai mentah satu cookie berdasarkan nama, atau null bila tidak ada
function readRawCookie(name: string): string | null {
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${name}=`))
  return match ? match.split('=').slice(1).join('=') : null
}

// Menulis nilai JSON ke cookie sebagai base64 (string UTF-8 → bytes → biner → base64)
// agar nilai JSON aman dari masalah parsing cookie di sebagian browser.
function writeCookie(name: string, value: unknown): void {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
  document.cookie = `${name}=${btoa(binary)}; path=/; max-age=${CART_COOKIE_MAX_AGE}; SameSite=Lax`
}

// Mendekode nilai cookie base64 menjadi array CartItem; array kosong bila tidak ada/rusak.
function decodeItems(raw: string | null): CartItem[] {
  if (!raw) return []
  try {
    const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
    const parsed = JSON.parse(new TextDecoder().decode(bytes))
    return Array.isArray(parsed) ? (parsed as CartItem[]) : []
  } catch {
    // Cookie korup / format lama → anggap kosong agar tidak crash
    return []
  }
}
