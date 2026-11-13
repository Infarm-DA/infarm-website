// tests/unit/buyer-contact-validation.test.ts
// Audit U9: pesanan baru WAJIB membawa no. telepon & email yang sah — di server, bukan hanya di form.
// Tanpa email, pesanan tak pernah bisa ditemukan pemiliknya di /pesanan-saya.

import { describe, expect, it } from 'vitest'
import { validateBuyerContact } from '@/lib/buyer-contact-validation'

const HP = '081234567890'
const EMAIL = 'pembeli@gmail.com'

describe('validateBuyerContact', () => {
  it('telepon & email sah → lolos', () => {
    expect(validateBuyerContact(HP, EMAIL)).toBeNull()
    expect(validateBuyerContact(` ${HP} `, ` ${EMAIL} `)).toBeNull()
  })

  it('telepon kosong / tak dikirim → PHONE_REQUIRED', () => {
    expect(validateBuyerContact(undefined, EMAIL)?.code).toBe('PHONE_REQUIRED')
    expect(validateBuyerContact('   ', EMAIL)?.code).toBe('PHONE_REQUIRED')
  })

  it('email kosong / tak dikirim → EMAIL_REQUIRED (dulu lolos, pesanan jadi tak terlacak)', () => {
    expect(validateBuyerContact(HP, undefined)?.code).toBe('EMAIL_REQUIRED')
    expect(validateBuyerContact(HP, '')?.code).toBe('EMAIL_REQUIRED')
  })

  it('bentuk salah → *_INVALID', () => {
    expect(validateBuyerContact('12345', EMAIL)?.code).toBe('PHONE_INVALID')
    expect(validateBuyerContact(HP, 'bukan-email')?.code).toBe('EMAIL_INVALID')
  })

  it('tipe selain string diperlakukan kosong, bukan error 500', () => {
    expect(validateBuyerContact(81234567890, EMAIL)?.code).toBe('PHONE_REQUIRED')
    expect(validateBuyerContact(HP, { email: EMAIL })?.code).toBe('EMAIL_REQUIRED')
  })
})
