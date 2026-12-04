// src/lib/mengantar-pay-unpaid-response.ts
// Menafsirkan jawaban POST /order/pay-unpaid Mengantar ("Pay unpaid"). Murni — tanpa I/O — supaya
// bisa diuji dengan contoh dari dokumentasi resmi (api-public.mengantar.com/docs/id/pay-unpaid.md).
//
// Bentuk sukses berbeda per kurir:
//   JNE/SiCepat/Sap/iDexpress/JT → { success: true, data: <jumlah>, cnote_no: ["JJ…"] }
//   lion/anteraja/pos/spx        → { success: true, data: { cnote_no: ["…"], count: 1 } }
// Penolakan (400): "balance is not enough", "batch not found", "Invalid courier",
// "no unpaid orders in this batch" (khusus lion/anteraja/pos/spx). JT dengan batch yang sudah lunas
// menjawab 200 dengan data 0 & cnote_no kosong — "tak ada yang dibayar", bukan galat.

export type PayUnpaidResult =
  | { ok: true; trackingNumbers: string[] } // kosong = tak ada yang dibayar (batch sudah lunas)
  | {
      ok: false
      reason: 'balance-not-enough' | 'batch-not-found' | 'nothing-to-pay' | 'not-allowed' | 'rejected'
      message: string
    }

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function resiList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : []
}

// Menafsirkan status HTTP + badan jawaban Pay unpaid.
export function parsePayUnpaidResponse(status: number, body: unknown): PayUnpaidResult {
  const root = asRecord(body)
  const message = typeof root?.message === 'string' ? root.message : ''

  if (status >= 200 && status < 300 && root?.success === true) {
    const dataObj = asRecord(root.data)
    const resi = dataObj ? resiList(dataObj.cnote_no) : resiList(root.cnote_no)
    return { ok: true, trackingNumbers: resi }
  }

  if (/balance is not enough/i.test(message)) {
    return { ok: false, reason: 'balance-not-enough', message: 'Saldo Mengantar masih kurang. Isi saldo dulu, lalu coba lagi.' }
  }
  if (/no unpaid orders/i.test(message)) {
    return { ok: false, reason: 'nothing-to-pay', message: 'Tidak ada tagihan tersisa di Mengantar — pesanan ini kemungkinan sudah dibayar.' }
  }
  if (/batch not found/i.test(message)) {
    return { ok: false, reason: 'batch-not-found', message: 'Batch pesanan tidak ditemukan di Mengantar (mungkin sudah dihapus).' }
  }
  if (status === 403 || /not allowed/i.test(message)) {
    return { ok: false, reason: 'not-allowed', message: 'API key Mengantar tidak berhak membayar pesanan (hak akses "Create order").' }
  }
  return {
    ok: false,
    reason: 'rejected',
    message: `Mengantar menolak pembayaran (${status}${message ? `: ${message.slice(0, 120)}` : ''}).`,
  }
}
