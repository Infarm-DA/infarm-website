// tests/unit/ga-path-guard.test.ts
// Saklar ga-disable: GA4 tak boleh mengirim hit dari OMS walau skripnya sudah termuat di toko
// (temuan 23 Okt 2026: 11 tayangan /oms/dashboard/* tercatat di GA4).

import { describe, expect, it } from 'vitest'
import { applyGaDisable, isGaExcludedPath } from '@/lib/ga-path-guard'

const ID = 'G-TEST123'

describe('isGaExcludedPath', () => {
  it('OMS & maintenance dikecualikan', () => {
    expect(isGaExcludedPath('/oms/login')).toBe(true)
    expect(isGaExcludedPath('/oms/dashboard/gudang/stok')).toBe(true)
    expect(isGaExcludedPath('/maintenance')).toBe(true)
  })
  it('halaman toko tetap dilacak', () => {
    for (const p of ['/', '/produk/abc', '/keranjang', '/checkout', '/pesanan-saya', '/login/oms']) {
      expect(isGaExcludedPath(p)).toBe(false)
    }
  })
})

describe('applyGaDisable', () => {
  it('toko → OMS → toko: saklar menyala lalu mati lagi', () => {
    const win: Record<string, unknown> = {}
    applyGaDisable(win, ID, '/produk/abc')
    expect(win[`ga-disable-${ID}`]).toBe(false)
    applyGaDisable(win, ID, '/oms/dashboard/orders')
    expect(win[`ga-disable-${ID}`]).toBe(true)
    applyGaDisable(win, ID, '/')
    expect(win[`ga-disable-${ID}`]).toBe(false)
  })
  it('tanpa ID atau tanpa window → tidak melakukan apa pun', () => {
    const win: Record<string, unknown> = {}
    applyGaDisable(win, '', '/oms')
    applyGaDisable(undefined, ID, '/oms')
    expect(Object.keys(win)).toHaveLength(0)
  })
})
