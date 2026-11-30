// tests/unit/business-contact.test.ts
// Tautan kontak tim sales halaman Business & Partnership: nomor/email kosong atau tak valid wajib
// menghasilkan null (kartu "Segera tersedia"), bukan tautan ke nomor yang salah.

import { describe, expect, it } from 'vitest'
import { salesEmailLink, salesPhoneLinks } from '@/lib/data/business-contact'

describe('salesPhoneLinks', () => {
  it('menyusun tampilan, tel, dan wa.me dari nomor lokal bertanda hubung', () => {
    const l = salesPhoneLinks('0812-3456-7890')
    expect(l).not.toBeNull()
    expect(l!.tampil).toBe('0812-3456-7890')
    expect(l!.tel).toBe('tel:+6281234567890')
    expect(l!.wa.startsWith('https://wa.me/6281234567890?text=')).toBe(true)
  })

  it('null untuk nomor kosong atau tak diawali 08', () => {
    expect(salesPhoneLinks('')).toBeNull()
    expect(salesPhoneLinks('6281234567890')).toBeNull()
    expect(salesPhoneLinks('0812')).toBeNull()
  })
})

describe('salesEmailLink', () => {
  it('mailto dengan subjek untuk email valid', () => {
    expect(salesEmailLink('Sales@Infarm.co.id')).toBe('mailto:sales@infarm.co.id?subject=Kemitraan%20infarm')
  })

  it('null untuk email kosong atau malformed', () => {
    expect(salesEmailLink('')).toBeNull()
    expect(salesEmailLink('bukan-email')).toBeNull()
  })
})
