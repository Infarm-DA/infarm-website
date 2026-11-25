// tests/unit/product-image-payload.test.ts
// Batas ukuran foto di form produk OMS. Yang MAHAL kalau salah: Vercel menolak body di atas ±4,5 MB
// (413) sebelum route berjalan, dan OMS dulu hanya bilang "Gagal menyimpan perubahan" — PIC toko
// tak tahu harus berbuat apa (25 Nov 2026, 8 foto KV = 6,3 MB).

import { describe, expect, it } from 'vitest'
import {
  MAX_IMAGE_BYTES,
  MAX_INPUT_IMAGE_BYTES,
  MAX_SAVE_PAYLOAD_BYTES,
  newImagesPayloadBytes,
  validateImageFile,
  validateImagesPayload,
} from '@/lib/product-validation'

const dataUrl = (bytes: number) => `data:image/webp;base64,${'A'.repeat(bytes - 23)}`
const STORED = 'https://x.supabase.co/storage/v1/object/public/product-images/products/a.webp'

describe('newImagesPayloadBytes', () => {
  it('hanya menghitung foto BARU (data-URL), bukan URL yang sudah tersimpan', () => {
    expect(newImagesPayloadBytes([STORED, STORED])).toBe(0)
    expect(newImagesPayloadBytes([STORED, dataUrl(1000), dataUrl(500)])).toBe(1500)
  })
})

describe('validateImagesPayload', () => {
  it('muat → tanpa galat', () => {
    expect(validateImagesPayload([dataUrl(MAX_SAVE_PAYLOAD_BYTES)])).toBeUndefined()
  })

  it('kasus 25 Nov: 8 foto PNG mentah 6,3 MB (±8,4 MB base64) → galat yang menjelaskan jalan keluarnya', () => {
    const fotos = Array.from({ length: 8 }, () => dataUrl(1_100_000))
    const err = validateImagesPayload(fotos)
    expect(err).toMatch(/terlalu besar untuk disimpan sekaligus/)
    expect(err).toMatch(/simpan, lalu tambahkan sisanya/)
  })

  it('12 foto KV setelah dikecilkan ke WebP (±300 KB) muat dalam sekali simpan', () => {
    const fotos = Array.from({ length: 12 }, () => dataUrl(300_000))
    expect(validateImagesPayload(fotos)).toBeUndefined()
  })

  it('foto lama yang sudah tersimpan tak ikut membebani batas', () => {
    expect(validateImagesPayload([...Array(12).fill(STORED)])).toBeUndefined()
  })
})

describe('validateImageFile (berkas mentah sebelum dikecilkan)', () => {
  it('berkas 5 MB kini boleh dipilih — dikecilkan dulu sebelum dikirim', () => {
    expect(validateImageFile({ type: 'image/png', size: 5 * 1024 * 1024 })).toBeUndefined()
  })

  it('berkas di atas batas mentah ditolak', () => {
    expect(validateImageFile({ type: 'image/png', size: MAX_INPUT_IMAGE_BYTES + 1 })).toMatch(/maksimal 20MB/)
  })

  it('tipe di luar whitelist ditolak', () => {
    expect(validateImageFile({ type: 'image/gif', size: 1000 })).toMatch(/tidak didukung/)
  })

  it('batas per foto yang dikirim tetap 2MB (sama dengan server, SEC-019)', () => {
    expect(MAX_IMAGE_BYTES).toBe(2 * 1024 * 1024)
  })
})
