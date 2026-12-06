// src/lib/mengantar-order-lookup.ts
// Membaca SATU pesanan Mengantar lewat ORDER_ID (GET /order?order_id=). SERVER ONLY — API key
// Mengantar menjadi segmen path URL, jadi jangan pernah dipanggil dari klien.
//
// GET adalah operasi BACA: gratis, tanpa efek samping, tak melewati mengantarWriteHost() (penjaga
// itu khusus POST /order & POST /time). Dipakai tombol "Cek resi di Mengantar" untuk pesanan yang
// tertahan karena saldo Mengantar kurang (MGT-91).
//
// Sengaja TANPA cache (beda dengan lib/mengantar-proof.ts): yang ditanyakan justru apakah resinya
// BARU SAJA terbit setelah admin membayar di dashboard — jawaban lama tak berguna.

import 'server-only'

import { mengantarHost } from '@/lib/mengantar-host'
import { readMengantarOrderDoc, type MengantarOrderDoc } from '@/lib/mengantar-order-doc'

const LOG = '[mengantar-order-lookup]'
const REQUEST_TIMEOUT_MS = 10_000

export type MengantarOrderLookup =
  | { ok: true; doc: MengantarOrderDoc }
  | { ok: false; reason: 'not-configured' | 'not-found' | 'http-error' | 'bad-shape' }

// Pesanan Mengantar untuk ORDER_ID (orders.mengantar_order_id).
export async function lookupMengantarOrder(mengantarOrderId: string): Promise<MengantarOrderLookup> {
  const id = mengantarOrderId.trim()
  const key = process.env.MENGANTAR_API_KEY
  if (!key) return { ok: false, reason: 'not-configured' }

  const url = `${mengantarHost()}/api/public/${encodeURIComponent(key)}/order?order_id=${encodeURIComponent(id)}`
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    const text = await res.text()
    if (!res.ok) {
      // URL TIDAK dicatat: memuat API key.
      console.warn(`${LOG} order_id=${id} HTTP ${res.status}: ${text.slice(0, 200)}`)
      return { ok: false, reason: res.status === 404 ? 'not-found' : 'http-error' }
    }
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return { ok: false, reason: 'bad-shape' }
    }
    const doc = readMengantarOrderDoc(body)
    return doc ? { ok: true, doc } : { ok: false, reason: 'not-found' }
  } catch (err) {
    // Hanya nama galat: pesan fetch di sebagian runtime memuat URL — yang di sini berisi API key.
    console.warn(`${LOG} order_id=${id} gagal dihubungi: ${err instanceof Error ? err.name : 'unknown'}`)
    return { ok: false, reason: 'http-error' }
  }
}
