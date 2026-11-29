// tests/unit/courier-status-map.test.ts
// Kosakata status kurir → tahap (COURIER_STATUS_MAP). Tahap 3 membuka hak ulasan pembeli selama
// 14 hari, jadi status yang BUKAN "sudah diterima" tak boleh pernah sampai ke sana.
// Termasuk seluruh status_category webhook Mengantar yang disebut dokumentasi.

import { describe, expect, it } from 'vitest'
import { isDeliveredByCourier, mapCourierEvent, planStatusAdvance } from '@/lib/tracking'

describe('status_category webhook Mengantar', () => {
  it('DELIVERED = diterima', () => {
    expect(isDeliveredByCourier(['DELIVERED'])).toBe(true)
  })

  it('UNDELIVERED BUKAN diterima, walau memuat kata "delivered"', () => {
    expect(mapCourierEvent('UNDELIVERED')).toEqual({ step: 2, label: 'Pengantaran gagal' })
    expect(isDeliveredByCourier(['UNDELIVERED'])).toBe(false)
  })

  it('PICKED UP & ON DELIVERY menaikkan Diproses → Dikirim', () => {
    expect(planStatusAdvance('Diproses', ['PICKED UP'])).toEqual(['Dikirim'])
    expect(planStatusAdvance('Diproses', ['ON DELIVERY'])).toEqual(['Dikirim'])
  })

  it('status lain tak menggerakkan apa pun', () => {
    for (const s of ['PENDING PICKUP', 'PICKUP FAILED', 'RTS', 'ACTIVE', 'WAITING NEXT PROCESS', 'ERROR']) {
      expect(planStatusAdvance('Diproses', [s]), s).toEqual([])
      expect(isDeliveredByCourier([s]), s).toBe(false)
    }
  })

  it('tak pernah menaikkan ke Selesai, dan tak menyentuh pesanan Dibatalkan', () => {
    expect(planStatusAdvance('Dikirim', ['DELIVERED'])).toEqual([])
    expect(planStatusAdvance('Dibatalkan', ['DELIVERED'])).toEqual([])
  })
})
