// src/lib/order-idempotency.ts
// Aturan MURNI kunci idempotensi pembuatan pesanan (audit U3): bentuk kunci, sidik isi permintaan,
// dan keputusan saat kunci sudah pernah dipakai. Tanpa I/O dan tanpa jam sistem (nowMs disuntikkan).
// Dipakai server (orders/create) — akses tabelnya di lib/mock-db/order-idempotency.ts.
//
// ── Celah yang SENGAJA dibiarkan ──
// Klaim yang lebih tua dari ORDER_IDEMPOTENCY_STALE_MS tanpa invoice dianggap milik permintaan yang
// mati dan boleh diambil alih. Bila permintaan itu mati TEPAT setelah RPC menyimpan pesanan tapi
// sebelum invoice dicatat (jendela beberapa milidetik), pengambilalihan membuat pesanan kedua.
// Menutupnya butuh kunci di dalam RPC create_order_with_items — risiko mengubah RPC jauh lebih besar
// daripada jendela ini (lihat migration 20261111130000).

// Kunci dari klien: UUID (crypto.randomUUID) atau string aman sejenis. Dibatasi supaya nilai acak
// panjang tak bisa dijadikan beban penyimpanan.
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/

// Batas klaim tanpa invoice dianggap mati. Jauh di atas maxDuration orders/create (30 dtk):
// permintaan yang masih hidup tak mungkin selama ini.
export const ORDER_IDEMPOTENCY_STALE_MS = 2 * 60_000

// Membaca kunci dari body. undefined = tak dikirim (klien lama); null = dikirim tapi bentuknya salah.
export function parseOrderIdempotencyKey(raw: unknown): string | undefined | null {
  if (raw === undefined || raw === null || raw === '') return undefined
  return typeof raw === 'string' && KEY_PATTERN.test(raw) ? raw : null
}

// Teks kanonik isi permintaan (tanpa kuncinya sendiri) — kunci objek diurutkan supaya urutan field
// JSON dari klien tak mengubah sidiknya. Di-hash server dengan SHA-256.
export function canonicalOrderRequest(body: Record<string, unknown>): string {
  const rest = { ...body }
  delete rest.idempotencyKey
  return stableStringify(rest)
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

// Baris tabel order_idempotency_keys yang relevan untuk keputusan.
export type OrderIdempotencyRow = {
  requestHash: string
  invoice: string | null
  claimedAt: string
}

export type OrderIdempotencyDecision =
  | { kind: 'REPLAY'; invoice: string } // pesanan sudah dibuat → jawab invoice yang sama
  | { kind: 'MISMATCH' } // kunci sama, isi beda → tolak 422
  | { kind: 'IN_PROGRESS' } // permintaan pertama masih berjalan → 409, coba sebentar lagi
  | { kind: 'TAKE_OVER' } // klaim basi tanpa invoice → boleh diambil alih

// Keputusan saat kunci sudah ada di tabel.
export function decideExistingOrderKey(
  row: OrderIdempotencyRow,
  requestHash: string,
  nowMs: number,
): OrderIdempotencyDecision {
  if (row.requestHash !== requestHash) return { kind: 'MISMATCH' }
  if (row.invoice) return { kind: 'REPLAY', invoice: row.invoice }
  const t = new Date(row.claimedAt).getTime()
  return Number.isFinite(t) && nowMs - t < ORDER_IDEMPOTENCY_STALE_MS ? { kind: 'IN_PROGRESS' } : { kind: 'TAKE_OVER' }
}
