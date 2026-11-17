// src/lib/order-create-payload.ts
// Pemeriksaan BENTUK payload POST /api/orders/create (murni, tanpa database). Dipisah dari route
// (audit kerapian 16 Nov 2026) supaya bisa diuji unit; isinya tidak berubah.

import type { CreateOrderInput, OrderItem, OrderLogistics, OrderShippingAddress } from '@/types/order'

// Item keranjang seperti yang DIKIRIM klien. `comboId` hanya ada di payload masuk, tidak di
// OrderItem yang disimpan — order_items tak punya kolomnya, dan harga hasil alokasi combo sudah
// tersimpan di kolom price tiap baris.
export type IncomingItem = OrderItem & { comboId?: string }

// Membaca comboId sebuah item dengan aman (payload klien tak bisa dipercaya bentuknya).
export function comboIdOf(item: OrderItem): string | undefined {
  const raw = (item as IncomingItem).comboId
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined
}

// Bagian alamat yang tak diperiksa isValidPayload (provinsi, kota, …). Nilai bukan-string dijadikan
// kosong alih-alih diteruskan apa adanya ke RPC, dan panjangnya dibatasi supaya satu permintaan tak
// bisa menyimpan teks raksasa ke kolom yang ikut tampil di OMS dan label kurir.
const ALAMAT_MAX = 200
export function teksAlamat(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, ALAMAT_MAX) : ''
}

// `logistics` dari klien hanya nilai awal nama ekspedisi & jenis layanan (ditulis ulang oleh booking
// kurir setelah bayar). Diterima hanya bila kedua field berupa string; selain itu diabaikan, dan
// kolomnya kosong seperti pesanan yang dibuat tanpa field ini.
const LOGISTIK_MAX = 60
export function logistikDariBody(raw: unknown): OrderLogistics | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { courier, service } = raw as Record<string, unknown>
  if (typeof courier !== 'string' || typeof service !== 'string') return undefined
  const c = courier.trim().slice(0, LOGISTIK_MAX)
  const s = service.trim().slice(0, LOGISTIK_MAX)
  return c && s ? { courier: c, service: s } : undefined
}

// Validasi payload di server (jangan percaya input client mentah-mentah)
export function isValidPayload(body: unknown): body is CreateOrderInput {
  if (typeof body !== 'object' || body === null) return false
  const b = body as Record<string, unknown>

  const addr = b.address as Partial<OrderShippingAddress> | undefined
  const addressOk =
    typeof addr === 'object' &&
    addr !== null &&
    typeof addr.shippingAddress === 'string' &&
    typeof addr.destinationId === 'string' &&
    addr.destinationId.length > 0

  const itemsOk =
    Array.isArray(b.items) &&
    b.items.length > 0 &&
    b.items.every((item) => {
      const it = item as OrderItem
      return (
        typeof it.productId === 'string' &&
        typeof it.quantity === 'number' &&
        it.quantity >= 1 &&
        typeof it.price === 'number' &&
        (it.variantId === undefined || it.variantId === null || typeof it.variantId === 'string') &&
        // comboId opsional. Nilainya TIDAK dipercaya sebagai harga — ia hanya petunjuk paket mana
        // yang harus dicari ke DB (lihat priceOrderLines di lib/order-create-pricing.ts).
        ((item as IncomingItem).comboId === undefined ||
          typeof (item as IncomingItem).comboId === 'string')
      )
    })

  return (
    typeof b.customerName === 'string' &&
    b.customerName.trim().length > 0 &&
    (b.customerEmail === undefined || typeof b.customerEmail === 'string') &&
    (b.customerPhone === undefined || typeof b.customerPhone === 'string') &&
    typeof b.totalAmount === 'number' &&
    b.totalAmount >= 0 &&
    itemsOk &&
    addressOk
  )
}
