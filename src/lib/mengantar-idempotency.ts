// src/lib/mengantar-idempotency.ts
// Aturan header `idempotencyKey` pada POST /order Mengantar (fitur Mengantar Nov 2026). Murni, teruji unit.
//
// ── Kenapa perlu ──
// Booking menunggu jawaban Mengantar paling lama 12 detik. Lewat dari itu kita mencatat "Booking
// gagal" — padahal di sisi Mengantar order bisa SUDAH terbentuk (resi terbit, saldo terpotong),
// hanya jawabannya yang tak sampai. Tombol "Booking ulang" lalu membuat order KEDUA: dua resi, dua
// potongan saldo, dan resi pertama tak tercatat di mana pun. Kunci BOOKING di database tak bisa
// mencegahnya, karena ia tak tahu apa yang terjadi di Mengantar.
//
// Dengan header ini, Mengantar mengingat permintaan selama 24 jam: kunci + isi yang sama dikirim
// ulang → order lama dikembalikan (header `Idempotent-Replayed: true`), tak ada order baru.
//
// ── Kenapa kuncinya bukan sekadar nomor invoice ──
// Menurut dokumentasi Mengantar (api-public.mengantar.com/docs, bagian Idempotency Key):
//   - ditolak 4xx sebelum order terbentuk → kunci DILEPAS, boleh dipakai lagi;
//   - jawaban 200 (termasuk kurir menolak rute) dan galat 5xx DIINGAT dan diputar ulang;
//   - kunci sama + isi berbeda → 422 IDEMPOTENCY_KEY_REUSED;
//   - menghapus order TIDAK melepas kunci.
// Jadi setelah penolakan yang PASTI (tak ada order terbentuk), booking ulang dengan kunci yang sama
// hanya akan memutar ulang penolakan itu. Karena itu kunci = invoice + nomor percobaan
// (`orders.shipment_attempt`), dan nomornya HANYA naik bila kegagalannya pasti. Bila hasilnya tak
// pasti (timeout, 5xx), nomornya tetap — itulah kasus yang ingin dilindungi.

import type { ShipmentFailureReason } from '@/lib/mengantar-shipment'

// Batas panjang header menurut Mengantar.
export const IDEMPOTENCY_KEY_MAX_LENGTH = 50

// Kunci idempotensi untuk satu percobaan booking. Percobaan 0 = nomor invoice apa adanya (mudah
// dicari di dashboard Mengantar); percobaan berikutnya diberi akhiran `-u<n>`.
export function shipmentIdempotencyKey(invoice: string, attempt: number): string {
  const n = Number.isInteger(attempt) && attempt > 0 ? attempt : 0
  const akhiran = n > 0 ? `-u${n}` : ''
  // Invoice kita ±21 karakter, jauh di bawah batas. Dipotong dari depan bila kelak berubah format,
  // supaya akhiran percobaan (pembeda antar-kunci) tak pernah ikut terpotong.
  const dasar = invoice.trim().slice(0, IDEMPOTENCY_KEY_MAX_LENGTH - akhiran.length)
  return `${dasar}${akhiran}`
}

// Apakah kegagalan ini membuat kunci perlu diganti untuk percobaan berikutnya?
//
// true  → Mengantar PASTI tidak membuat order (ditolak 4xx, success:false, kurir menolak, sebagian
//         gagal). Kunci lama hanya akan memutar ulang penolakan, jadi nomor percobaan dinaikkan.
// false → hasilnya TAK PASTI (timeout, 5xx, respons tanpa resi, bentrok kunci) — order mungkin
//         sudah ada. Kunci WAJIB tetap supaya booking ulang mengembalikan order itu, bukan
//         membuat yang kedua. Juga false bila permintaan tak pernah terkirim (kunci belum terpakai).
export function shouldRotateIdempotencyKey(reason: ShipmentFailureReason): boolean {
  switch (reason) {
    case 'http-error':
    case 'partial-error':
    case 'courier-rejected':
      return true
    case 'network':
    case 'server-error':
    case 'no-awb':
    // Pesanan PASTI sudah ada (Belum Dibayar). Kunci tetap; Booking ulang pun diblokir — jalan
    // keluarnya membayar di dashboard Mengantar lalu "Cek resi di Mengantar" (MGT-91).
    case 'unpaid-balance':
    case 'idempotency-conflict':
    case 'not-configured':
    case 'blocked-environment':
    case 'no-pickup-time':
    case 'incomplete-order':
      return false
  }
}

// Penolakan khusus fitur idempotensi (409 sedang/tak tuntas diproses, 422 kunci dipakai dengan isi
// berbeda, 503 kunci tak bisa dicek). Ketiganya berarti order MUNGKIN sudah ada, jadi dipisah dari
// 'http-error' biasa yang aman untuk diulang dengan kunci baru.
export function isIdempotencyRejection(status: number, body: string): boolean {
  if (status !== 409 && status !== 422 && status !== 503) return false
  return /IDEMPOTENCY_/i.test(body)
}
