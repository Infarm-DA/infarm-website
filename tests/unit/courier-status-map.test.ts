// tests/unit/courier-status-map.test.ts
// Kosakata status kurir → tahap (COURIER_STATUS_MAP). Tahap 3 membuka hak ulasan pembeli selama
// 14 hari, jadi status yang BUKAN "sudah diterima" tak boleh pernah sampai ke sana.
// Termasuk seluruh status_category webhook Mengantar yang disebut dokumentasi.

import { describe, expect, it } from 'vitest'
import { hasPickupFailure, isDeliveredByCourier, mapCourierEvent, planStatusAdvance } from '@/lib/tracking'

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

  it('scan hub J&T "Diterima Oleh DC_…" BUKAN diterima pembeli', () => {
    for (const s of [
      'Paket Telah Diterima Oleh DC_SUKOLILO',
      'Paket telah diterima oleh SUB_GATEWAY',
      'Paket telah diterima di TH_SURABAYA',
    ]) {
      expect(mapCourierEvent(s), s).toEqual({ step: 2, label: 'Tiba di hub transit' })
      expect(isDeliveredByCourier([s]), s).toBe(false)
    }
    expect(planStatusAdvance('Diproses', ['Paket Telah Diterima Oleh DC_SUKOLILO'])).toEqual(['Dikirim'])
  })

  it('bukti terima pembeli tetap diterima', () => {
    expect(isDeliveredByCourier(['Paket telah diterima oleh Budi Santoso'])).toBe(true)
    expect(isDeliveredByCourier(['Paket telah diterima oleh: YBS'])).toBe(true)
  })

  it('tak pernah menaikkan ke Selesai, dan tak menyentuh pesanan Dibatalkan', () => {
    expect(planStatusAdvance('Dikirim', ['DELIVERED'])).toEqual([])
    expect(planStatusAdvance('Dibatalkan', ['DELIVERED'])).toEqual([])
  })
})

describe('penjemputan gagal', () => {
  const SPX = 'Pesanan gagal di-pick up . Segera jadwalkan ulang pick up pesanan.'

  it('teks asli SPX dan variannya terdeteksi', () => {
    for (const s of [SPX, 'Penundaan Penjemputan', 'PICKUP FAILED', 'Paket gagal dijemput kurir', 'Failed to pick up']) {
      expect(hasPickupFailure([s]), s).toBe(true)
    }
    expect(mapCourierEvent(SPX)).toEqual({ step: 1, label: 'Penjemputan gagal' })
  })

  it('kabar normal tidak terdeteksi gagal', () => {
    for (const s of [
      'Pengirim telah mengatur pengiriman. Menunggu pesanan diserahkan ke pihak jasa kirim.',
      'Pesanan dikirim dari lokasi transit Kenjeran First Mile Hub.',
      'Pesanan tiba di lokasi transit Kenjeran First Mile Hub.',
      'PENDING PICKUP',
      'PICKED UP',
      'Manifes',
    ]) {
      expect(hasPickupFailure([s]), s).toBe(false)
    }
  })

  it('gagal pickup tidak menggerakkan status maupun tanggal terima', () => {
    expect(planStatusAdvance('Diproses', [SPX])).toEqual([])
    expect(isDeliveredByCourier([SPX])).toBe(false)
  })
})
