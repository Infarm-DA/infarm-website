// src/lib/order-owner-cookie.ts
// "Tiket pemilik pesanan": cookie httpOnly yang dititipkan ke browser PEMBUAT pesanan, berisi token
// pembatalan bertanda tangan untuk pesanan itu. Menutup SEC-063.
//
// ── Kenapa perlu ──
// Halaman /checkout/success?invoice=X dulu menerbitkan token pembatalan untuk SIAPA PUN yang membuka
// alamatnya — cukup tahu nomor invoice (yang bisa didapat lewat pencarian email /pesanan-saya), orang
// lain bisa membatalkan pesanan yang belum dibayar atau yang belum beresi tanpa mengisi apa pun.
// Sekarang token itu hanya ada di browser yang membuat pesanan (dititipkan POST /api/orders/create);
// pengunjung lain diarahkan ke /track, yang meminta email + nomor telepon pesanan.
//
// Isi cookie memakai token pembatalan yang SAMA dengan tautan /order-cancellation (lib/order-token.ts:
// HMAC atas nomor invoice + masa berlaku 7 hari), jadi tak ada rahasia atau format baru — dan cookie
// yang dipalsukan tetap gagal di verifyCancelToken.
//
// Murni (tanpa I/O & tanpa secret) supaya bisa diuji unit; penerbitan & verifikasi token tetap di
// order-token.ts yang server-only.

export const ORDER_OWNER_COOKIE = 'infarm_order_owner'

// Pesanan terakhir yang diingat per browser. Cookie tetap kecil (±5 × 80 byte) — pembeli yang membuat
// lebih dari ini dalam 7 hari tetap bisa membatalkan pesanan lamanya lewat /track.
export const ORDER_OWNER_MAX_ENTRIES = 5

// Umur cookie = umur token pembatalan; token di dalamnya tetap memeriksa kedaluwarsanya sendiri.
export const ORDER_OWNER_MAX_AGE_SEC = 7 * 24 * 60 * 60

// Nomor invoice & token tak pernah memuat '~' atau '|', jadi keduanya aman sebagai pemisah.
const PEMISAH_ENTRI = '|'
const PEMISAH_PASANGAN = '~'
const POLA_INVOICE = /^INV-[A-Z0-9-]{4,40}$/
const POLA_TOKEN = /^[a-z0-9.]{10,80}$/

// Mengambil nilai cookie ORDER_OWNER_COOKIE dari header `Cookie` mentah (Route Handler menerima
// Request biasa, bukan NextRequest).
export function readOrderOwnerCookieHeader(cookieHeader: string | null | undefined): string | undefined {
  if (!cookieHeader) return undefined
  for (const bagian of cookieHeader.split(';')) {
    const i = bagian.indexOf('=')
    if (i < 0) continue
    if (bagian.slice(0, i).trim() === ORDER_OWNER_COOKIE) {
      try {
        return decodeURIComponent(bagian.slice(i + 1).trim())
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

// Membaca isi cookie menjadi peta invoice → token. Entri rusak dilewati, bukan melempar.
export function parseOrderOwnerCookie(value: string | undefined | null): Map<string, string> {
  const hasil = new Map<string, string>()
  if (!value) return hasil
  for (const entri of value.split(PEMISAH_ENTRI)) {
    const [invoice, token] = entri.split(PEMISAH_PASANGAN)
    if (!invoice || !token || !POLA_INVOICE.test(invoice) || !POLA_TOKEN.test(token)) continue
    if (!hasil.has(invoice)) hasil.set(invoice, token)
  }
  return hasil
}

// Menambahkan tiket pesanan baru di DEPAN (terbaru), membuang duplikat invoice yang sama, dan
// memangkas ke ORDER_OWNER_MAX_ENTRIES. Mengembalikan nilai cookie yang siap ditulis.
export function addOrderOwnerEntry(value: string | undefined | null, invoice: string, token: string): string {
  const lama = parseOrderOwnerCookie(value)
  lama.delete(invoice)
  const entri = [[invoice, token], ...lama.entries()].slice(0, ORDER_OWNER_MAX_ENTRIES)
  return entri.map(([inv, tok]) => `${inv}${PEMISAH_PASANGAN}${tok}`).join(PEMISAH_ENTRI)
}
