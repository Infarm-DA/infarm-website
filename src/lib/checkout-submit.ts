// src/lib/checkout-submit.ts
// Aturan murni tombol "Bayar" di halaman checkout: menyusun isi POST /api/orders/create, menafsirkan
// jawabannya, dan memperbarui harga baris setelah 409 PRICE_CHANGED. Efeknya (toast, muat ulang,
// pindah halaman) tetap di app/checkout/page.tsx. Dipisah dari halaman itu (audit kerapian 16 Nov
// 2026) supaya bisa diuji unit; isi permintaan dan urutan penafsirannya tidak berubah.

import { priceChangedMessage, priceLineKey, type PriceChangedItem } from '@/lib/price-change'
import type { CheckoutItem } from '@/types/checkout'

// === Isi permintaan ===

// Bagian form alamat yang dikirim (bentuk AddressFormState di components/checkout/AddressForm).
export type CheckoutAddress = {
  recipientName: string
  phone: string
  email: string
  destination_id: string
  provinceName: string
  cityName: string
  districtName: string
  subdistrictName: string
  postalCode: string
  street: string
}

// Tarif kurir terpilih (bagian WarehouseShippingOption yang dikirim).
export type CheckoutCourier = { id: string; name: string; price: number; warehouseId: string }

// Penanda analitik dari cookie browser. Dibaca pemanggil SAAT tombol ditekan, bukan saat halaman
// dibuka: cookie GA4/Meta baru ditulis setelah skripnya selesai dimuat, dan pembeli yang langsung
// mendarat di checkout bisa menekan bayar sebelum itu. `undefined` otomatis hilang dari JSON.
export type CheckoutAnalyticsIds = {
  gaClientId?: string
  gaSessionId?: string
  metaFbp?: string
  metaFbc?: string
}

export type OrderPayloadInput = {
  address: CheckoutAddress
  orderItems: CheckoutItem[]
  expectedPromoIds: string[]
  total: number
  acceptedTotal: number | null
  courier: CheckoutCourier
  shippingWeight: number
  analytics: CheckoutAnalyticsIds
}

// Menyusun isi permintaan pesanan TANPA kunci idempotensi — kuncinya diturunkan dari isi ini
// (lib/checkout-attempt.ts, audit U3), jadi urutan & bentuk field di sini ikut menentukan kuncinya.
export function buildOrderPayload(input: OrderPayloadInput) {
  const { address, orderItems, expectedPromoIds, total, acceptedTotal, courier, shippingWeight, analytics } =
    input
  return {
    // Nilai sudah divalidasi (telepon = angka bersih 08xx, email sudah huruf kecil)
    customerName: address.recipientName.trim(),
    customerPhone: address.phone,
    // Disimpan ke orders.email. Inilah kunci yang dipakai pembeli untuk melacak pesanannya
    // di /pesanan-saya, jadi ia harus tersimpan persis seperti yang divalidasi di form —
    // jangan diubah bentuknya lagi di sini.
    customerEmail: address.email,
    items: orderItems.map((item) => ({
      productId: item.id,
      name: item.name,
      quantity: item.quantity,
      // Tak pernah ditagihkan — harga otoritatif diambil dari DB/varian (K-3). Hanya
      // dibandingkan: bila berbeda, server menolak 409 PRICE_CHANGED (lib/price-change.ts).
      price: item.price,
      variantId: item.variantId, // server pakai untuk harga & stok varian (Tahap 4)
      // Penanda paket. Server memakainya untuk MENCARI harga combo di DB lalu mengalokasikan
      // ulang sendiri — bukan untuk mempercayai harga di `price` (SEC-033).
      comboId: item.comboId,
    })),
    // Promo yang DITAMPILKAN ke pembeli. Bila salah satunya kuotanya habis, server menolak
    // (409 PROMO_QUOTA_EXHAUSTED) alih-alih menagih lebih mahal diam-diam — lib/promo-quota.ts
    expectedPromoIds,
    // Total yang DILIHAT pembeli. Server menghitung ulang dari harga DB + ongkir + diskon dan
    // menolak (409 PRICE_CHANGED) bila hasilnya berbeda — bukan menagih angka lain diam-diam.
    totalAmount: total,
    // Total baru yang SUDAH dilihat pembeli di pesan PRICE_CHANGED: server menerimanya bila sama
    // persis dengan total resminya, jadi pembeli paling banyak sekali melihat pesan itu.
    ...(acceptedTotal !== null ? { acceptedTotal } : {}),
    shippingCost: courier.price,
    // service = JENIS LAYANAN, bukan estimasi tiba. Dulu diisi estimatedDate sehingga
    // kolom jenis_layanan di OMS berisi "2-4 hari" — menyesatkan. Nilai final ditulis ulang
    // oleh booking kurir dengan SERVICE_CODE dari Mengantar (mis. 'REG'); ini hanya nilai
    // awal sebelum pembayaran sukses.
    logistics: { courier: courier.name, service: 'Reguler' },
    // Gudang asal tarif yang dipilih buyer + berat yang dipakai saat cek ongkir.
    // Server memverifikasi ulang gudang ini (aktif & stok cukup) dan, bila gagal, jatuh ke
    // opsi termurah berikutnya dari perbandingan ongkir yang masih tersimpan di server.
    warehouseId: courier.warehouseId,
    // Kode kurir ('JT', 'spx'): server mencocokkannya dengan tarif sah, lalu dipakai saat booking.
    courierId: courier.id,
    weight: shippingWeight,
    // client_id GA4 (cookie `_ga`): webhook pembayaran mengirim `purchase` atas nama pembeli ini —
    // event itu TAK BISA dikirim dari browser, karena VA/QRIS sering lunas berjam-jam kemudian.
    gaClientId: analytics.gaClientId,
    // session_id GA4 (cookie `_ga_<measurement-id>`). Tanpa ini SELURUH pendapatan mendarat di baris
    // "Unassigned" laporan Akuisisi traffic (terukur di produksi 24 Sep 2026).
    gaSessionId: analytics.gaSessionId,
    // Penanda Meta Pixel `_fbp` (browser) & `_fbc` (klik iklan): webhook mengirim `Purchase` ke
    // Meta atas nama browser ini lewat Conversions API.
    metaFbp: analytics.metaFbp,
    metaFbc: analytics.metaFbc,
    // Alamat terstruktur dari form + hasil search Mengantar
    address: {
      shippingAddress: address.street,
      provinsi: address.provinceName,
      kota: address.cityName,
      kecamatan: address.districtName,
      kelurahan: address.subdistrictName,
      kodepos: address.postalCode,
      destinationId: address.destination_id,
    },
  }
}

// === Jawaban server ===

// Bentuk JSON jawaban /api/orders/create yang dibaca checkout.
export type OrderCreateResponse = {
  invoice?: string
  error?: string
  code?: string
  items?: PriceChangedItem[]
  newTotal?: number
  replayed?: boolean // true = pesanan ini sudah dibuat percobaan sebelumnya (kunci idempotensi)
}

// Apa yang harus dilakukan halaman checkout atas sebuah jawaban.
export type OrderCreateOutcome =
  // Percobaan sebelumnya (atau klik kembar) masih diproses server — tombol bayar boleh aktif lagi.
  | { kind: 'in-progress'; message: string }
  // Harga/total berubah sejak halaman dibuka — perbarui harga, tampilkan pesan menetap.
  | { kind: 'price-changed'; message: string; items: PriceChangedItem[]; newTotal: number | null }
  // Ongkir tak lagi berlaku untuk gudang yang sanggup — muat ulang tarif.
  | { kind: 'shipping-changed'; reason: 'SHIPPING_CHANGED' | 'SHIPPING_MISMATCH' }
  // Kuota promo yang ditampilkan sudah habis — muat ulang promo.
  | { kind: 'promo-quota'; message: string }
  // Domain email tak bisa menerima surat — arahkan ke field email.
  | { kind: 'email-domain'; message: string }
  // Ditolak karena hal lain (mis. stok tidak cukup) — toast pesan server.
  | { kind: 'failed'; message: string }
  // Pesanan tersimpan.
  | { kind: 'created'; invoice: string; replayed: boolean }

// Menafsirkan jawaban /api/orders/create. Urutan pemeriksaannya sama dengan sebelum dipindah.
export function interpretOrderCreateResponse(
  status: number,
  ok: boolean,
  data: OrderCreateResponse,
): OrderCreateOutcome {
  if (status === 409 && data.code === 'ORDER_IN_PROGRESS') {
    return {
      kind: 'in-progress',
      message: data.error ?? 'Pesanan Anda sedang diproses. Tunggu beberapa detik lalu tekan Bayar lagi.',
    }
  }
  if (status === 409 && data.code === 'PRICE_CHANGED') {
    const items = Array.isArray(data.items) ? data.items : []
    return {
      kind: 'price-changed',
      message: data.error ?? priceChangedMessage(items.length > 0),
      items,
      newTotal: typeof data.newTotal === 'number' ? data.newTotal : null,
    }
  }
  if (status === 409 && (data.code === 'SHIPPING_CHANGED' || data.code === 'SHIPPING_MISMATCH')) {
    return { kind: 'shipping-changed', reason: data.code }
  }
  if (status === 409 && data.code === 'PROMO_QUOTA_EXHAUSTED') {
    return {
      kind: 'promo-quota',
      message: data.error ?? 'Kuota promo sudah habis, total pembayaranmu berubah.',
    }
  }
  if (status === 422 && data.code === 'EMAIL_DOMAIN_NOT_FOUND') {
    return {
      kind: 'email-domain',
      message: data.error ?? 'Domain email tidak ditemukan. Periksa kembali penulisan email Anda.',
    }
  }
  if (!ok || !data.invoice) {
    return { kind: 'failed', message: data.error ?? 'Gagal memproses pesanan. Silakan coba lagi.' }
  }
  return { kind: 'created', invoice: data.invoice, replayed: data.replayed === true }
}

// Harga baris checkout setelah 409 PRICE_CHANGED: baris yang berubah memakai harga baru dari
// server, sisanya apa adanya. Dicocokkan per produk + varian + paket (priceLineKey).
export function applyChangedPrices<T extends { productId: string; variantId?: string | null; comboId?: string | null; price: number }>(
  lines: T[],
  changed: PriceChangedItem[],
): T[] {
  const hargaBaru = new Map(changed.map((it) => [priceLineKey(it), it.newPrice]))
  return lines.map((line) => {
    const baru = hargaBaru.get(priceLineKey(line))
    return baru === undefined ? line : { ...line, price: baru }
  })
}
