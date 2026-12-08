// src/lib/courier-tracking-url.ts
// SATU PINTU tautan pelacakan publik milik kurir. Modul MURNI (tanpa fetch/DB).
//
// ── Kenapa perlu ──
// Riwayat scan per-peristiwa TIDAK tersedia lewat API Mengantar. Terverifikasi 2026-08-21: endpoint
// yang dipakai dashboard (`POST /api/order/advanced`) membalas `401 "user data not found 1"` bila
// dipanggil dari server kami, dan enam varian ber-API-key membalas 404/401. Jadi satu-satunya cara
// pembeli melihat riwayat lengkap adalah membukanya di situs kurir.
//
// Ini BUKAN pengganti permanen. Begitu Mengantar membuka endpoint tracking untuk API key, riwayat
// tampil di dalam situs kita (lihat src/lib/mengantar-tracking.ts) dan tautan ini turun pangkat
// menjadi pelengkap.

import { normalizeCourierKey } from '@/lib/courier-logo'

// Pola URL pelacakan publik per kurir. `{awb}` diganti nomor resi.
//
// Kunci = kode kurir yang SUDAH dinormalkan (lihat lib/courier-logo.ts), jadi 'JT' dari
// `courier.id` dan 'J&T' dari `orders.nama_ekspedisi` sama-sama cocok.
//
// Diuji di browser 7 Des 2026 dengan resi production (tak bisa diuji dari server: J&T membalas 418):
//   J&T — `?bills=` mengisi resi lalu langsung meminta 4 digit terakhir no. HP penerima/pengirim.
//         Pola lama `/track/{awb}` terbuka tapi kolomnya KOSONG — jangan dikembalikan.
//   SPX — `/track?{awb}` (tanpa nama parameter) langsung menampilkan perjalanan paket.
// 'SHOPEEEXPRESS' = label tampilan yang tersimpan di orders.nama_ekspedisi.
const TRACKING_URLS: Record<string, string> = {
  JT: 'https://jet.co.id/track?bills={awb}',
  SPX: 'https://spx.co.id/track?{awb}',
  SHOPEEEXPRESS: 'https://spx.co.id/track?{awb}',
}

// true bila situs kurir meminta 4 digit terakhir no. HP sebelum menampilkan perjalanan paket.
export function courierAsksPhoneDigits(courier: string | null | undefined): boolean {
  return Boolean(courier) && normalizeCourierKey(courier as string) === 'JT'
}

// URL pelacakan publik untuk sebuah resi, atau null bila kurirnya belum punya pola.
// Menerima `courier.id` ('JT'), `courier.name` ('J&T'), maupun `orders.nama_ekspedisi`.
export function courierTrackingUrl(
  courier: string | null | undefined,
  awb: string | null | undefined,
): string | null {
  const resi = awb?.trim()
  if (!courier || !resi) return null
  const pattern = TRACKING_URLS[normalizeCourierKey(courier)]
  if (!pattern) return null
  return pattern.replace('{awb}', encodeURIComponent(resi))
}
