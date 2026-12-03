// src/lib/mengantar-webhook.ts
// Aturan webhook status paket Mengantar: verifikasi tanda tangan, kesegaran waktu, dan pembacaan
// isi kiriman. Fungsi MURNI (tanpa DB/jaringan) — teruji unit; route-nya di
// src/app/api/webhooks/mengantar/route.ts.
//
// ── Kontrak (docs resmi: https://api-public.mengantar.com/docs/id/webhook.md) ──
// POST JSON { cnote_no, order_id, courier, service_code, status_category }
// Header: x-signature (hex), x-timestamp (milidetik), x-environment: sandbox (hanya sandbox).
// Tanda tangan = HMAC-SHA256( "{x-timestamp}.{isi mentah}", Webhook Secret ), heksadesimal.
// Isi MENTAH, persis byte yang diterima — bukan JSON yang di-parse lalu di-serialisasi ulang
// (urutan kunci & spasi bisa berubah dan tanda tangannya tak akan cocok lagi).
// Mengantar menunggu jawaban 2xx paling lama 5 detik, mencoba ulang 3× (±1, 5, 15 detik), dan
// MENJEDA pengiriman bila 20 kiriman berturut-turut gagal dalam 24 jam.
//
// ── Kenapa tanda tangan WAJIB, walau dokumentasi menyebutnya opsional ──
// Endpoint ini terbuka ke internet dan menulis status pesanan. Tanpa verifikasi, siapa pun yang
// tahu URL-nya bisa menandai pesanan orang lain "diterima" — membuka hak ulasan, mengubah tampilan
// di /track, dan mengacaukan OMS.

import { createHmac, timingSafeEqual } from 'node:crypto'

// Kiriman yang lebih tua (atau lebih jauh di masa depan) dari ini ditolak, supaya kiriman sah yang
// tersadap tak bisa diputar ulang kelak. 5 menit mengikuti contoh kode di dokumentasi Mengantar;
// cukup longgar untuk percobaan ulang mereka (paling lambat ±15 detik) dan selisih jam server.
export const WEBHOOK_MAX_AGE_MS = 5 * 60 * 1000

// Batas ukuran isi kiriman (byte). Isi yang sah hanya lima field pendek; batas ini menolak kiriman
// raksasa sebelum dihitung tanda tangannya.
export const WEBHOOK_MAX_BODY_BYTES = 16 * 1024

// Tanda tangan HMAC-SHA256 heksadesimal untuk satu kiriman.
export function signMengantarWebhook(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')
}

// Apakah tanda tangan kiriman ini sah. Dibandingkan waktu-konstan supaya selisih waktu jawaban tak
// membocorkan berapa karakter tebakan yang sudah benar.
export function verifyMengantarSignature(
  secret: string,
  timestamp: string | null,
  rawBody: string,
  signature: string | null,
): boolean {
  if (!secret || !timestamp || !signature) return false
  const expected = Buffer.from(signMengantarWebhook(secret, timestamp, rawBody), 'hex')
  const sig = signature.trim().toLowerCase()
  // Bukan heksadesimal 64 karakter → pasti salah. Dicek sebelum Buffer.from, yang diam-diam
  // membuang karakter tak sah dan bisa menghasilkan buffer berpanjang lain.
  if (!/^[0-9a-f]{64}$/.test(sig)) return false
  const given = Buffer.from(sig, 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

// Apakah x-timestamp (milidetik) masih dalam jendela WEBHOOK_MAX_AGE_MS dari `nowMs`.
export function isFreshMengantarTimestamp(timestamp: string | null, nowMs: number): boolean {
  if (!timestamp || !/^\d{10,16}$/.test(timestamp.trim())) return false
  const ts = Number(timestamp.trim())
  return Number.isFinite(ts) && Math.abs(nowMs - ts) <= WEBHOOK_MAX_AGE_MS
}

// Isi kiriman yang dipakai sistem kita.
export type MengantarWebhookPayload = {
  trackingNumber: string // cnote_no — kunci pencarian pesanan (orders.no_tracking)
  mengantarOrderId: string | null // order_id Mengantar (bukan nomor invoice kita)
  courier: string | null
  statusCategory: string // dinormalkan huruf kapital, spasi tunggal
}

// Membaca isi kiriman. null bila bentuknya tak dikenali (bukan objek, tanpa resi atau status).
export function parseMengantarWebhook(body: unknown): MengantarWebhookPayload | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const b = body as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const trackingNumber = str(b.cnote_no)
  const statusCategory = str(b.status_category).toUpperCase().replace(/\s+/g, ' ')
  if (!trackingNumber || !statusCategory) return null
  return {
    trackingNumber,
    mengantarOrderId: str(b.order_id) || null,
    courier: str(b.courier) || null,
    statusCategory,
  }
}

// Status pembatalan dari kurir. Dokumentasi: sebagian kurir mengirim CANCELED, sebagian CANCELLED.
// Pembatalan TIDAK diterapkan otomatis — membatalkan pesanan berarti mengembalikan stok & dana,
// keputusan yang tetap milik admin. Route hanya mencatatnya di log.
export function isCourierCancellation(statusCategory: string): boolean {
  return statusCategory === 'CANCELED' || statusCategory === 'CANCELLED'
}
