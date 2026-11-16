// src/lib/buyer-contact-validation.ts
// Aturan MURNI identitas pembeli di POST /api/orders/create: no. telepon dan email WAJIB diisi dan
// berbentuk sah (audit U9, melanjutkan SEC-022).
//
// ── Kenapa wajib di server, bukan hanya di form ──
// Form checkout sudah mewajibkan keduanya, tapi endpoint ini publik dan bisa dipanggil langsung.
// Email adalah satu-satunya kunci pembeli tamu di /pesanan-saya (lacak, batalkan, ulas), dan
// no_telepon menjadi konfirmasi kedua saat membatalkan. Pesanan tanpa salah satunya lahir
// yatim: memotong stok, tapi pemiliknya tak pernah bisa menemukannya lagi.

import { isValidPhone } from '@/lib/phone'
import { isValidEmail } from '@/lib/email'

export type BuyerContactError = {
  error: string
  code: 'PHONE_REQUIRED' | 'PHONE_INVALID' | 'EMAIL_REQUIRED' | 'EMAIL_INVALID'
}

// null = keduanya lengkap & sah. Telepon diperiksa lebih dulu, mengikuti urutan field di form.
export function validateBuyerContact(phone: unknown, email: unknown): BuyerContactError | null {
  const phoneInput = typeof phone === 'string' ? phone.trim() : ''
  if (!phoneInput) return { error: 'Nomor telepon wajib diisi.', code: 'PHONE_REQUIRED' }
  if (!isValidPhone(phoneInput)) {
    return { error: 'Nomor telepon tidak valid. Contoh: 08123456789.', code: 'PHONE_INVALID' }
  }
  const emailInput = typeof email === 'string' ? email.trim() : ''
  if (!emailInput) return { error: 'Email wajib diisi.', code: 'EMAIL_REQUIRED' }
  if (!isValidEmail(emailInput)) {
    return { error: 'Email tidak valid. Contoh: nama@gmail.com', code: 'EMAIL_INVALID' }
  }
  return null
}
