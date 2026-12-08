// src/lib/data/business-contact.ts
// Kontak tim sales untuk halaman Business & Partnership (/business-partnership). Satu sumber agar
// penggantian nomor cukup di satu tempat. Murni — tanpa akses server, aman diimpor di mana saja.

import { isValidPhone, normalizePhone } from '@/lib/phone'

// Nomor telepon tim sales, format lokal '08…' (boleh bertanda hubung/spasi, mis. '0812-3456-7890').
//
// KOSONG = belum dikonfigurasi: admin itu tampil "Segera tersedia" tanpa tombol. Jangan isi
// dengan nomor contoh — nomor dummy yang terlihat asli akan dihubungi calon mitra sungguhan.
export const SALES_PHONES: { label: string; nomor: string }[] = [
  { label: 'Admin 1', nomor: '081216444934' },
  { label: 'Admin 2', nomor: '' },
]

// Pesan pembuka WhatsApp — calon mitra tinggal melengkapi, tim sales langsung tahu konteksnya.
const WA_PESAN_MITRA =
  'Halo Tim Infarm, saya tertarik bermitra dengan infarm.\n\n' +
  'Nama:\nKota:\nJenis kemitraan (Reseller/Mitra atau Corporate/Pembelian Partai Besar):\n\n' +
  'Terima kasih.'

export type SalesPhoneLinks = {
  tampil: string // nomor yang ditampilkan, TANPA strip agar bisa langsung disalin ke WhatsApp
  wa: string // tautan WhatsApp dengan pesan pembuka
}

// Menyusun nomor tampil & tautan WhatsApp dari nomor lokal. Null bila nomor kosong atau tak valid —
// pemanggil menampilkan "Segera tersedia" alih-alih tombol yang menuju nomor salah.
export function salesPhoneLinks(nomor: string): SalesPhoneLinks | null {
  if (!isValidPhone(nomor)) return null
  const n = normalizePhone(nomor)
  const intl = `62${n.slice(1)}`
  return {
    tampil: n,
    wa: `https://wa.me/${intl}?text=${encodeURIComponent(WA_PESAN_MITRA)}`,
  }
}
