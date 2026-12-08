// src/lib/mengantar-pay-unpaid.ts
// Membayar pesanan Mengantar yang Belum Dibayar (saldo kurang saat booking, MGT-91) lewat
// POST /order/pay-unpaid. SERVER ONLY — API key menjadi segmen path URL.
//
// ⚠️ PANGGILAN TULIS BERBAYAR: memotong saldo Mengantar sebesar ongkir pesanan itu dan menerbitkan
// resi. Karena itu WAJIB lewat mengantarWriteHost() (host produksi hanya dari deployment produksi)
// dan hanya dipicu tombol admin yang dikonfirmasi (POST /api/oms/shipments/pay-unpaid).
//
// Kenapa aman dari tagihan ganda (dokumentasi resmi pay-unpaid.md): pesanan dalam batch yang sudah
// dibayar "dilewati dan tidak pernah ditagih dua kali"; saldo kurang → "tidak ada yang dibayar".
// Endpoint ini TIDAK PERNAH membuat pesanan baru — beda dengan Booking ulang (POST /order).

import 'server-only'

import { mengantarWriteHost } from '@/lib/mengantar-host'
import { parsePayUnpaidResponse, type PayUnpaidResult } from '@/lib/mengantar-pay-unpaid-response'

const LOG = '[mengantar-pay-unpaid]'
const REQUEST_TIMEOUT_MS = 20_000

export type PayUnpaidCallResult =
  | PayUnpaidResult
  | { ok: false; reason: 'blocked-environment' | 'not-configured' | 'network'; message: string }

// Membayar satu batch Mengantar. `courier` = kode kurir Mengantar ('JT' / 'spx'), `batchId` = _id
// batch (orders.mengantar_batch_id) dari jawaban booking.
export async function payUnpaidBatch(courier: string, batchId: string): Promise<PayUnpaidCallResult> {
  const writeHost = mengantarWriteHost()
  if (!writeHost.allowed) {
    console.warn(`${LOG} batch ${batchId} DIBATALKAN — ${writeHost.reason}`)
    return { ok: false, reason: 'blocked-environment', message: writeHost.reason }
  }
  const key = process.env.MENGANTAR_API_KEY
  if (!key) return { ok: false, reason: 'not-configured', message: 'Kunci API Mengantar belum dipasang di server ini.' }

  const url = `${writeHost.host.replace(/\/+$/, '')}/api/public/${encodeURIComponent(key)}/order/pay-unpaid`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courier, batch_id: batchId }),
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await res.text()
    let body: unknown = null
    try {
      body = JSON.parse(text)
    } catch {
      // badan bukan JSON → ditafsirkan sebagai penolakan oleh parser
    }
    const hasil = parsePayUnpaidResponse(res.status, body)
    // URL TIDAK dicatat: memuat API key.
    console.log(
      `${LOG} batch ${batchId} kurir=${courier}: HTTP ${res.status} → ${hasil.ok ? `dibayar, resi ${hasil.trackingNumbers.join(',') || '(kosong)'}` : hasil.reason}`,
    )
    return hasil
  } catch (e) {
    // Timeout = hasil TAK PASTI (mungkin sudah terbayar). Aman diulang: batch yang sudah lunas
    // dilewati Mengantar, jadi percobaan berikutnya tak menagih dua kali.
    return {
      ok: false,
      reason: 'network',
      message: `Gagal menghubungi Mengantar (${e instanceof Error ? e.name : 'unknown'}). Tekan "Cek resi" atau coba lagi — tak akan ditagih dua kali.`,
    }
  }
}
