// src/lib/order-payload-limits.ts
// Batas MURNI isi permintaan POST /api/orders/create (audit U8): jumlah barang wajib bilangan bulat
// dan berbatas, teks identitas & alamat berbatas panjang.
//
// ── Kenapa ──
// Pemeriksaan bentuk lama hanya menuntut `quantity >= 1`. Jumlah 1,5 lolos sampai fungsi database
// (kolom integer) lalu berakhir 500; jumlah 10 juta lolos sampai pemeriksaan stok. Nama & alamat
// tanpa batas bisa dipakai menyimpan teks raksasa yang ikut ke email, OMS, dan label kurir.
// Angkanya sengaja longgar — jauh di atas pesanan wajar — supaya tak pernah menghalangi pembeli
// sungguhan, hanya menolak isi yang mustahil.

export const ORDER_LIMITS = {
  maxItemLines: 100,
  maxQuantityPerLine: 9999,
  maxNameLength: 100,
  maxAddressLength: 500,
  maxRegionLength: 100, // provinsi, kota, kecamatan, kelurahan
  maxPostalCodeLength: 10,
} as const

type PayloadShape = {
  customerName?: unknown
  items?: unknown
  address?: unknown
}

function terlaluPanjang(v: unknown, max: number): boolean {
  return typeof v === 'string' && v.trim().length > max
}

// Pesan untuk pembeli bila ada yang melewati batas; null = aman. Dipanggil SETELAH pemeriksaan
// tipe (isValidPayload), jadi di sini cukup menilai angka & panjang.
export function orderPayloadLimitError(body: PayloadShape): string | null {
  const items = Array.isArray(body.items) ? (body.items as { quantity?: unknown }[]) : []
  if (items.length > ORDER_LIMITS.maxItemLines) {
    return `Maksimal ${ORDER_LIMITS.maxItemLines} jenis barang dalam satu pesanan.`
  }
  for (const it of items) {
    const q = it.quantity
    if (typeof q !== 'number' || !Number.isInteger(q) || q < 1) {
      return 'Jumlah barang harus bilangan bulat, minimal 1.'
    }
    if (q > ORDER_LIMITS.maxQuantityPerLine) {
      return `Jumlah per barang maksimal ${ORDER_LIMITS.maxQuantityPerLine}. Hubungi kami untuk pembelian grosir.`
    }
  }

  if (terlaluPanjang(body.customerName, ORDER_LIMITS.maxNameLength)) {
    return `Nama maksimal ${ORDER_LIMITS.maxNameLength} karakter.`
  }

  const addr = (typeof body.address === 'object' && body.address !== null ? body.address : {}) as Record<
    string,
    unknown
  >
  if (terlaluPanjang(addr.shippingAddress, ORDER_LIMITS.maxAddressLength)) {
    return `Alamat maksimal ${ORDER_LIMITS.maxAddressLength} karakter.`
  }
  for (const key of ['provinsi', 'kota', 'kecamatan', 'kelurahan'] as const) {
    if (terlaluPanjang(addr[key], ORDER_LIMITS.maxRegionLength)) {
      return 'Data wilayah alamat tidak valid. Pilih ulang alamat dari pencarian.'
    }
  }
  if (terlaluPanjang(addr.kodepos, ORDER_LIMITS.maxPostalCodeLength)) {
    return 'Kode pos tidak valid. Pilih ulang alamat dari pencarian.'
  }
  return null
}
