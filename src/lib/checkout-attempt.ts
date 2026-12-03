// src/lib/checkout-attempt.ts
// Kunci idempotensi percobaan checkout di sisi KLIEN (audit U3) — pasangan dari
// src/lib/order-create-idempotency.ts di server.
//
// ── Aturannya ──
// Satu kunci untuk satu ISI pesanan. Kunci yang sama dipakai lagi HANYA bila isi pesanannya sama
// persis DAN jawaban server sebelumnya tidak pasti (koneksi putus, 5xx, 409 ORDER_IN_PROGRESS) — di
// situ pesanan mungkin sudah tersimpan, dan server akan menjawab invoice yang sama alih-alih membuat
// pesanan kedua. Jawaban pasti (berhasil, atau ditolak 4xx) membuang kuncinya.
//
// sessionStorage, bukan cookie atau localStorage: kunci ini hanya bermakna untuk tab yang sedang
// checkout, harus selamat dari refresh (pembeli yang me-refresh setelah koneksi putus tetap
// mendapat pesanannya kembali), dan tak boleh terkirim ke server di setiap permintaan.

const STORAGE_KEY = 'infarm_checkout_attempt'

type StoredAttempt = { key: string; payload: string }

function baca(): StoredAttempt | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<StoredAttempt>
    return typeof v.key === 'string' && typeof v.payload === 'string' ? { key: v.key, payload: v.payload } : null
  } catch {
    return null
  }
}

function kunciBaru(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Peramban lama tanpa randomUUID: 128 bit dari getRandomValues, bentuknya tetap lolos pola server.
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// Kunci untuk isi pesanan ini: kunci lama bila isinya sama, kunci baru bila berbeda / belum ada.
// `payload` = JSON body permintaan TANPA kuncinya.
export function checkoutAttemptKeyFor(payload: string): string {
  const lama = baca()
  if (lama && lama.payload === payload) return lama.key
  const key = kunciBaru()
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ key, payload }))
  } catch {
    // Mode privat / penyimpanan penuh: kunci tetap dipakai untuk permintaan ini, hanya tak selamat
    // dari refresh. Perlindungan klik ganda & ulang tanpa refresh tetap berlaku.
  }
  return key
}

// Membuang kunci setelah jawaban PASTI dari server.
export function clearCheckoutAttemptKey(): void {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // tak ada yang perlu dibersihkan
  }
}

// true = jawaban server pasti (pesanan pasti dibuat, atau pasti ditolak) → kunci boleh dibuang.
// 5xx dan 409 ORDER_IN_PROGRESS tidak pasti: pesanan mungkin sudah atau sedang tersimpan.
export function isDefinitiveOrderResponse(status: number, code?: string): boolean {
  if (status >= 500) return false
  if (status === 409 && code === 'ORDER_IN_PROGRESS') return false
  return true
}
