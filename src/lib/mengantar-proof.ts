// src/lib/mengantar-proof.ts
// Mengambil BUKTI PENGIRIMAN satu pesanan dari Mengantar (GET /order?order_id=). SERVER ONLY —
// API key Mengantar menjadi segmen path URL, jadi jangan pernah dipanggil dari klien.
//
// GET adalah operasi BACA: gratis, tanpa efek samping, tak melewati mengantarWriteHost().
// Penguraian ada di lib/delivery-proof.ts (murni, teruji).

import 'server-only'

import { mengantarHost } from '@/lib/mengantar-host'
import { parseDeliveryProofs, type DeliveryProofItem } from '@/lib/delivery-proof'

const LOG = '[mengantar-proof]'
const REQUEST_TIMEOUT_MS = 6_000

// Tautan foto J&T bertanda tangan dan kedaluwarsa (masa berlakunya tak terdokumentasi). 10 menit
// cukup menahan admin yang membuka-tutup modal berulang tanpa menyajikan tautan yang sudah mati.
const CACHE_TTL_MS = 10 * 60 * 1000
const cache = new Map<string, { at: number; result: DeliveryProofResult }>()

export type DeliveryProofResult =
  | { ok: true; items: DeliveryProofItem[] }
  | { ok: false; reason: 'not-configured' | 'http-error' | 'bad-shape' }

// Bukti pengiriman untuk ORDER_ID Mengantar (orders.mengantar_order_id). Hasil sukses di-cache
// singkat; kegagalan tidak, supaya percobaan berikutnya langsung bertanya lagi.
export async function fetchDeliveryProof(mengantarOrderId: string): Promise<DeliveryProofResult> {
  const id = mengantarOrderId.trim()
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.result

  const key = process.env.MENGANTAR_API_KEY
  if (!key) return { ok: false, reason: 'not-configured' }

  const url = `${mengantarHost()}/api/public/${encodeURIComponent(key)}/order?order_id=${encodeURIComponent(id)}`
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    const text = await res.text()
    if (!res.ok) {
      // URL TIDAK dicatat: memuat API key.
      console.warn(`${LOG} order_id=${id} HTTP ${res.status}: ${text.slice(0, 200)}`)
      return { ok: false, reason: 'http-error' }
    }
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return { ok: false, reason: 'bad-shape' }
    }
    const result: DeliveryProofResult = { ok: true, items: parseDeliveryProofs(body) }
    cache.set(id, { at: Date.now(), result })
    return result
  } catch (err) {
    console.warn(`${LOG} order_id=${id} gagal dihubungi:`, err instanceof Error ? err.message : err)
    return { ok: false, reason: 'http-error' }
  }
}
