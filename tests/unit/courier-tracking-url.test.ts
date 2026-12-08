// tests/unit/courier-tracking-url.test.ts
// Tautan cek resi di situs kurir — salah pola = pembeli mendarat di halaman dengan kolom kosong.
import { describe, expect, it } from 'vitest'
import { courierAsksPhoneDigits, courierTrackingUrl } from '@/lib/courier-tracking-url'
import { courierDisplayName } from '@/lib/mengantar-estimate'

describe('courierTrackingUrl', () => {
  it('J&T: resi lewat ?bills=', () => {
    for (const k of ['J&T', 'JT', courierDisplayName('JT')])
      expect(courierTrackingUrl(k, 'JO0331346895')).toBe('https://jet.co.id/track?bills=JO0331346895')
  })

  it('SPX: kode maupun label yang tersimpan di pesanan', () => {
    for (const k of ['spx', 'SPX', courierDisplayName('spx')])
      expect(courierTrackingUrl(k, ' SPXID06238905662C ')).toBe('https://spx.co.id/track?SPXID06238905662C')
  })

  it('tanpa resi atau kurir tak dikenal → null', () => {
    expect(courierTrackingUrl('J&T', '')).toBeNull()
    expect(courierTrackingUrl('J&T', undefined)).toBeNull()
    expect(courierTrackingUrl('Paxel', 'X1')).toBeNull()
    expect(courierTrackingUrl(null, 'X1')).toBeNull()
  })
})

describe('courierAsksPhoneDigits', () => {
  it('hanya J&T', () => {
    expect(courierAsksPhoneDigits('J&T')).toBe(true)
    expect(courierAsksPhoneDigits(courierDisplayName('spx'))).toBe(false)
    expect(courierAsksPhoneDigits(undefined)).toBe(false)
  })
})
