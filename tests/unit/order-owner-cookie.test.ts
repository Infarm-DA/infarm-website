// tests/unit/order-owner-cookie.test.ts
// Tiket pemilik pesanan (SEC-063): hanya browser pembuat pesanan yang mendapat tombol batal langsung
// di halaman sukses. Salah di sisi longgar = orang lain bisa membatalkan pesanan cukup dengan nomor
// invoice; salah di sisi ketat = pembeli asli kehilangan tombol batalnya.

import { beforeAll, describe, expect, it } from 'vitest'
import {
  ORDER_OWNER_COOKIE,
  ORDER_OWNER_MAX_ENTRIES,
  addOrderOwnerEntry,
  parseOrderOwnerCookie,
  readOrderOwnerCookieHeader,
} from '@/lib/order-owner-cookie'

const A = 'INV-20261119-AAAAAAAA'
const B = 'INV-20261119-BBBBBBBB'

describe('isi cookie tiket pemilik', () => {
  it('menambah di depan, membuang duplikat, memangkas ke batas', () => {
    let v = addOrderOwnerEntry(undefined, A, 'tok.a.1111111111')
    v = addOrderOwnerEntry(v, B, 'tok.b.2222222222')
    v = addOrderOwnerEntry(v, A, 'tok.a.3333333333') // A dibuat ulang → naik ke depan, token baru
    expect([...parseOrderOwnerCookie(v).entries()]).toEqual([
      [A, 'tok.a.3333333333'],
      [B, 'tok.b.2222222222'],
    ])
    for (let i = 0; i < 10; i++) v = addOrderOwnerEntry(v, `INV-20261119-X000000${i}`, `tok.x.${i}000000000`)
    expect(parseOrderOwnerCookie(v).size).toBe(ORDER_OWNER_MAX_ENTRIES)
  })

  it('entri rusak atau berisi karakter asing dilewati, bukan melempar', () => {
    const m = parseOrderOwnerCookie(`${A}~tok.a.1111111111|sampah|INV-X~<script>|~|${B}~TOKEN BESAR`)
    expect([...m.keys()]).toEqual([A])
  })

  it('membaca cookie dari header Cookie mentah', () => {
    const v = addOrderOwnerEntry(undefined, A, 'tok.a.1111111111')
    const header = `_ga=GA1.1.1; ${ORDER_OWNER_COOKIE}=${encodeURIComponent(v)}; infarm_email=x%40y.id`
    expect(readOrderOwnerCookieHeader(header)).toBe(v)
    expect(readOrderOwnerCookieHeader('_ga=1')).toBeUndefined()
    expect(readOrderOwnerCookieHeader(null)).toBeUndefined()
  })
})

describe('ownerCancelToken (verifikasi tanda tangan)', () => {
  beforeAll(() => {
    process.env.ORDER_CANCEL_SECRET = 'rahasia-uji-tiket-pemilik'
  })

  it('tiket sah untuk invoice itu → token; invoice lain / token palsu / tanpa tiket → null', async () => {
    const { generateCancelToken, ownerCancelToken } = await import('@/lib/order-token')
    const v = addOrderOwnerEntry(undefined, A, generateCancelToken(A))
    expect(ownerCancelToken(v, A)).toMatch(/^[a-z0-9]+\.[a-f0-9]+\.[a-f0-9]+$/)
    expect(ownerCancelToken(v, B)).toBeNull() // pengunjung yang hanya tahu invoice B
    expect(ownerCancelToken(undefined, A)).toBeNull() // browser lain, tanpa tiket
    // Tiket yang ditempa: token milik A ditempel pada invoice B → tanda tangan tak cocok.
    const palsu = addOrderOwnerEntry(undefined, B, generateCancelToken(A))
    expect(ownerCancelToken(palsu, B)).toBeNull()
  })
})
