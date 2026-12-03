// tests/unit/photo-order.test.ts
// Urutan foto produk OMS (src/lib/photo-order.ts).
//
// Yang MAHAL kalau salah: foto hilang/terduplikasi saat digeser (galeri produk di toko rusak),
// atau foto utama berganti tanpa disengaja.

import { describe, expect, it } from 'vitest'
import { isReorderOnly, moveItem } from '@/lib/photo-order'

const slides = ['s1', 's2', 's3', 's4', 's5', 'kv-baru']

describe('moveItem', () => {
  it('KV baru di posisi terakhir dipindah ke slide 5', () => {
    expect(moveItem(slides, 5, 4)).toEqual(['s1', 's2', 's3', 's4', 'kv-baru', 's5'])
  })

  it('memindah ke posisi 1 menjadikannya foto utama', () => {
    expect(moveItem(slides, 2, 0)).toEqual(['s3', 's1', 's2', 's4', 's5', 'kv-baru'])
  })

  it('memindah ke belakang', () => {
    expect(moveItem(slides, 0, 2)).toEqual(['s2', 's3', 's1', 's4', 's5', 'kv-baru'])
  })

  it('indeks sama atau di luar jangkauan → urutan tetap, isi tak hilang', () => {
    expect(moveItem(slides, 3, 3)).toEqual(slides)
    expect(moveItem(slides, -1, 2)).toEqual(slides)
    expect(moveItem(slides, 0, 6)).toEqual(slides)
  })

  it('tidak mengubah array asal', () => {
    const asal = [...slides]
    moveItem(asal, 5, 0)
    expect(asal).toEqual(slides)
  })
})

describe('isReorderOnly', () => {
  it('foto sama, urutan beda → true', () => {
    expect(isReorderOnly(slides, moveItem(slides, 5, 4))).toBe(true)
  })

  it('urutan sama → false', () => {
    expect(isReorderOnly(slides, [...slides])).toBe(false)
  })

  it('foto ditambah, dihapus, atau diganti → false', () => {
    expect(isReorderOnly(slides, [...slides, 'x'])).toBe(false)
    expect(isReorderOnly(slides, slides.slice(1))).toBe(false)
    expect(isReorderOnly(['a', 'b'], ['b', 'c'])).toBe(false)
  })

  it('foto kembar dihitung per kemunculan', () => {
    expect(isReorderOnly(['a', 'a', 'b'], ['a', 'b', 'a'])).toBe(true)
    expect(isReorderOnly(['a', 'a', 'b'], ['a', 'b', 'b'])).toBe(false)
  })
})
