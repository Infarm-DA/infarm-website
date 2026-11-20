// src/app/api/webhooks/xendit/route.ts
// Webhook Xendit — DIPENSIUNKAN PERMANEN (SEC-057, 20 Nov 2026). Selalu membalas 410 Gone.
//
// ── Kenapa dikunci di kode, bukan cukup menghapus env ──
// Xendit tidak menandatangani body callback; satu-satunya pagar adalah header statis
// `x-callback-token`, dan versi lama route ini mempercayai status & nominal di payload begitu token
// cocok. Pemegang token bisa menandai pesanan apa pun Lunas (termasuk pesanan Midtrans), lalu kurir
// terbooking dan barang terkirim tanpa bayar. Toko sudah pindah penuh ke Midtrans (21 Okt 2026) dan
// env Xendit dihapus dari Vercel (10 Nov 2026), sehingga pintu ini tertutup — TAPI hanya selama env
// itu tak pernah dipasang lagi. Penolakan di kode menutupnya tanpa syarat.
//
// Bila Xendit kelak dipakai lagi: JANGAN mengembalikan versi lama. Bangun ulang dengan membaca ulang
// status sesi dari API Xendit (GET /sessions/{id}) sebelum menandai Lunas — pola sama dengan webhook
// Midtrans — dan tolak pesanan yang bukan terbitan Xendit (providerOfOrder). Versi lama ada di riwayat
// Git (sebelum commit ini) sebagai rujukan.
//
// Efek bayar (tandai Lunas, booking kurir, GA4/Meta) tetap ada di lib/payment-settlement.ts dan
// dipakai webhook Midtrans; logika itu tak terhapus oleh pensiunnya route ini.

import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

const LOG = '[xendit-webhook]'

// 410 Gone (bukan 404/500): menyatakan endpoint ini sengaja ditiadakan, dan bila dashboard Xendit
// masih mengirim callback, log Vercel menunjukkannya dengan jelas.
export async function POST() {
  console.warn(`${LOG} callback ditolak: webhook Xendit sudah dipensiunkan (SEC-057)`)
  return NextResponse.json(
    { error: 'Webhook Xendit tidak dipakai lagi.', code: 'XENDIT_RETIRED' },
    { status: 410 },
  )
}
