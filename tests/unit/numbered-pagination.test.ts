// tests/unit/numbered-pagination.test.ts
// pageItems: daftar tombol pager bernomor OMS (halaman Produk).
import { describe, expect, it } from 'vitest'
import { pageItems } from '@/components/oms/NumberedPagination'

describe('pageItems', () => {
  it('≤ 9 halaman → semua nomor, tanpa "…" (sama dengan halaman Pesanan)', () => {
    expect(pageItems(1, 1)).toEqual([1])
    expect(pageItems(3, 9)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('banyak halaman, aktif di awal → 1–5 … terakhir', () => {
    expect(pageItems(1, 30)).toEqual([1, 2, 3, 4, 5, 'gap', 30])
    expect(pageItems(4, 30)).toEqual([1, 2, 3, 4, 5, 'gap', 30])
  })

  it('aktif di tengah → 1 … tetangga … terakhir', () => {
    expect(pageItems(15, 30)).toEqual([1, 'gap', 14, 15, 16, 'gap', 30])
  })

  it('aktif di akhir → 1 … 5 nomor terakhir', () => {
    expect(pageItems(30, 30)).toEqual([1, 'gap', 26, 27, 28, 29, 30])
    expect(pageItems(27, 30)).toEqual([1, 'gap', 26, 27, 28, 29, 30])
  })

  it('selalu memuat halaman aktif, pertama, dan terakhir', () => {
    for (let c = 1; c <= 24; c++) {
      const items = pageItems(c, 24)
      expect(items).toContain(c)
      expect(items[0]).toBe(1)
      expect(items[items.length - 1]).toBe(24)
    }
  })
})
