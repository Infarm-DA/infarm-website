// src/lib/order-create-idempotency.ts
// Penjaga idempotensi POST /api/orders/create (audit U3) — SERVER ONLY. Aturan murninya di
// lib/order-idempotency.ts, akses tabelnya di lib/mock-db/order-idempotency.ts; berkas ini merangkai
// keduanya menjadi dua titik yang dipanggil route: SEBELUM pekerjaan mahal, dan SEBELUM menyimpan.

import 'server-only'
import { NextResponse } from 'next/server'
import {
  canonicalOrderRequest,
  decideExistingOrderKey,
  parseOrderIdempotencyKey,
  type OrderIdempotencyDecision,
} from '@/lib/order-idempotency'
import {
  claimOrderIdempotencyKey,
  hashOrderRequest,
  readOrderIdempotencyKey,
  takeOverOrderIdempotencyKey,
} from '@/lib/mock-db/order-idempotency'

const LOG = '[order-idempotency]'

export type OrderKeyContext = { key: string; requestHash: string }

// Membaca kunci dari body. `context` null = klien tak mengirim kunci (perilaku lama, tanpa
// perlindungan); `response` terisi = kuncinya rusak dan permintaan harus ditolak.
export function orderKeyContext(
  body: Record<string, unknown>,
): { context: OrderKeyContext | null } | { response: NextResponse } {
  const key = parseOrderIdempotencyKey(body.idempotencyKey)
  if (key === null) {
    return {
      response: NextResponse.json(
        { error: 'Kunci pesanan tidak valid. Muat ulang halaman lalu coba lagi.', code: 'IDEMPOTENCY_KEY_INVALID' },
        { status: 422 },
      ),
    }
  }
  if (key === undefined) return { context: null }
  return { context: { key, requestHash: hashOrderRequest(canonicalOrderRequest(body)) } }
}

// Jawaban untuk kunci yang sudah dipakai. TAKE_OVER tak punya jawaban — pemanggil melanjutkan.
function responseFor(decision: OrderIdempotencyDecision): NextResponse | null {
  switch (decision.kind) {
    case 'REPLAY':
      // Hanya nomor invoice — cukup untuk checkout melanjutkan ke pembayaran, dan tak membocorkan
      // isi pesanan kepada siapa pun yang (mustahil) menebak kunci acak orang lain.
      return NextResponse.json({ success: true, invoice: decision.invoice, replayed: true }, { status: 200 })
    case 'MISMATCH':
      return NextResponse.json(
        {
          error: 'Isi pesanan berubah sejak percobaan sebelumnya. Muat ulang halaman lalu coba lagi.',
          code: 'IDEMPOTENCY_KEY_REUSED',
        },
        { status: 422 },
      )
    case 'IN_PROGRESS':
      return NextResponse.json(
        {
          error: 'Pesanan Anda sedang diproses. Tunggu beberapa detik lalu tekan Bayar lagi.',
          code: 'ORDER_IN_PROGRESS',
        },
        { status: 409 },
      )
    case 'TAKE_OVER':
      return null
  }
}

// Titik 1 — SEBELUM pekerjaan mahal (cek ongkir Mengantar, baca stok): permintaan ulang untuk
// pesanan yang sudah dibuat langsung dijawab invoice-nya. null = lanjutkan.
export async function replayIfKnown(context: OrderKeyContext | null, nowMs: number = Date.now()) {
  if (!context) return null
  const row = await readOrderIdempotencyKey(context.key)
  if (row === null || row === 'UNAVAILABLE') return null
  const decision = decideExistingOrderKey(row, context.requestHash, nowMs)
  if (decision.kind === 'REPLAY') {
    console.log(`${LOG} permintaan ulang dijawab invoice ${decision.invoice}`)
  }
  return responseFor(decision)
}

// Titik 2 — tepat SEBELUM saveOrder: klaim kunci. `claimed: true` = pemanggil WAJIB memanggil
// completeOrderIdempotencyKey (berhasil) atau releaseOrderIdempotencyKey (gagal) sesudahnya.
export async function claimOrderKey(
  context: OrderKeyContext | null,
  nowMs: number = Date.now(),
): Promise<{ response: NextResponse } | { claimed: boolean }> {
  if (!context) return { claimed: false }

  const hasil = await claimOrderIdempotencyKey(context.key, context.requestHash)
  if (hasil === 'CLAIMED') return { claimed: true }
  if (hasil === 'UNAVAILABLE') return { claimed: false } // tabel belum ada → perilaku lama

  // Kunci sudah ada: permintaan kembar yang tiba bersamaan, atau ulangan setelah titik 1 terlewati.
  const row = await readOrderIdempotencyKey(context.key)
  if (row === 'UNAVAILABLE' || row === null) {
    // Baru saja dilepas permintaan lain yang gagal — anggap masih sibuk; pembeli cukup menekan lagi.
    return { response: responseFor({ kind: 'IN_PROGRESS' })! }
  }
  const decision = decideExistingOrderKey(row, context.requestHash, nowMs)
  if (decision.kind !== 'TAKE_OVER') return { response: responseFor(decision)! }

  if (await takeOverOrderIdempotencyKey(context.key, row.claimedAt)) {
    console.warn(`${LOG} klaim basi diambil alih (klaim lama ${row.claimedAt})`)
    return { claimed: true }
  }
  return { response: responseFor({ kind: 'IN_PROGRESS' })! }
}
