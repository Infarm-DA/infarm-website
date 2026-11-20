// tests/unit/oms-search-query.test.ts
// Pengurai search bar OMS: jenis pencarian menentukan siapa boleh mencari (nama & HP khusus admin),
// jadi salah tebak bukan sekadar hasil kosong — bisa membuka data pribadi ke peran yang salah.

import { describe, expect, it } from 'vitest'
import { OMS_SEARCH_PARTIAL_MIN, parseOmsSearchQuery } from '@/lib/oms-search-query'

describe('parseOmsSearchQuery', () => {
  it('nomor invoice utuh, potongan, dan daftar tempelan → orders', () => {
    expect(parseOmsSearchQuery('#INV-20261119-GK8RF44F')).toEqual({ kind: 'orders', tokens: ['INV-20261119-GK8RF44F'] })
    expect(parseOmsSearchQuery('GK8RF44F')).toEqual({ kind: 'orders', tokens: ['GK8RF44F'] })
    expect(parseOmsSearchQuery('2348b')).toEqual({ kind: 'orders', tokens: ['2348b'] })
    expect(parseOmsSearchQuery('INV-1-AAAA1111, INV-2-BBBB2222')).toEqual({
      kind: 'orders',
      tokens: ['INV-1-AAAA1111', 'INV-2-BBBB2222'],
    })
  })

  it('nama huruf saja → name (seperti sebelumnya)', () => {
    expect(parseOmsSearchQuery('Budi Santoso')).toEqual({ kind: 'name', name: 'Budi Santoso' })
    expect(parseOmsSearchQuery('Bu').kind).toBe('invalid')
  })

  it('nama yang memuat angka → name, bukan nomor invoice (dulu selalu kosong)', () => {
    expect(parseOmsSearchQuery('testing 60')).toEqual({ kind: 'name', name: 'testing 60' })
    expect(parseOmsSearchQuery('Budi 2')).toEqual({ kind: 'name', name: 'Budi 2' })
  })

  it('daftar resi numerik & nomor HP tetap dikenali seperti sebelumnya', () => {
    expect(parseOmsSearchQuery('JO6150937642 JO6140538519').kind).toBe('orders')
    expect(parseOmsSearchQuery('0812 3456 7890')).toEqual({ kind: 'phone', phone: '081234567890' })
  })

  it('karakter wildcard tak lolos sebagai potongan nomor', () => {
    expect(parseOmsSearchQuery('%%%%').kind).toBe('invalid')
    expect(parseOmsSearchQuery('IN_V').kind).toBe('invalid')
    expect(OMS_SEARCH_PARTIAL_MIN).toBe(4)
  })
})
