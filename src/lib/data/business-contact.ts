// src/lib/data/business-contact.ts
// Kontak tim sales untuk halaman Business & Partnership (/business-partnership). Satu sumber agar
// penggantian nomor/email cukup di satu tempat. Murni — tanpa akses server, aman diimpor di mana saja.

import { isValidPhone, normalizePhone } from '@/lib/phone'
import { isValidEmail, normalizeEmail } from '@/lib/email'

// Nomor telepon tim sales, format lokal '08…' (boleh bertanda hubung/spasi, mis. '0812-3456-7890').
//
// KOSONG = belum dikonfigurasi: kartu nomor itu tampil "Segera tersedia" tanpa tombol. Jangan isi
// dengan nomor contoh — nomor dummy yang terlihat asli akan dihubungi calon mitra sungguhan.
export const SALES_PHONES: { label: string; nomor: string }[] = [
  { label: 'Tim Sales 1', nomor: '' },
  { label: 'Tim Sales 2', nomor: '' },
]

// Email tim sales. KOSONG = kartu email tampil "Segera tersedia".
export const SALES_EMAIL = ''

// Pesan pembuka WhatsApp — calon mitra tinggal melengkapi, tim sales langsung tahu konteksnya.
const WA_PESAN_MITRA =
  'Halo Tim Sales Infarm, saya tertarik bermitra dengan infarm.\n\n' +
  'Nama:\nKota:\nJenis kemitraan (Reseller / Corporate / Pembelian partai besar):\n\n' +
  'Terima kasih.'

export type SalesPhoneLinks = {
  tampil: string // nomor yang ditampilkan, mis. '0812-3456-7890'
  tel: string // tautan telepon, mis. 'tel:+6281234567890'
  wa: string // tautan WhatsApp dengan pesan pembuka
}

// Menyusun tautan telepon & WhatsApp dari nomor lokal. Null bila nomor kosong atau tak valid —
// pemanggil menampilkan "Segera tersedia" alih-alih tombol yang menuju nomor salah.
export function salesPhoneLinks(nomor: string): SalesPhoneLinks | null {
  if (!isValidPhone(nomor)) return null
  const n = normalizePhone(nomor)
  const intl = `62${n.slice(1)}`
  return {
    tampil: formatNomorTampil(n),
    tel: `tel:+${intl}`,
    wa: `https://wa.me/${intl}?text=${encodeURIComponent(WA_PESAN_MITRA)}`,
  }
}

// Tautan mailto berisi subjek. Null bila email kosong atau tak valid.
export function salesEmailLink(email: string): string | null {
  if (!email || !isValidEmail(email)) return null
  const subjek = encodeURIComponent('Kemitraan infarm')
  return `mailto:${normalizeEmail(email)}?subject=${subjek}`
}

// '081234567890' → '0812-3456-7890' (kelompok 4 digit, sisa di akhir) agar mudah dibaca & diketik.
function formatNomorTampil(n: string): string {
  return n.match(/.{1,4}/g)?.join('-') ?? n
}
