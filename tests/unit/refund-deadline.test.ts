// tests/unit/refund-deadline.test.ts
// Tenggat refund otomatis di kartu Pengembalian Dana: yang mahal kalau salah adalah kartu yang bilang
// "masih aman" padahal gateway sudah menolak — admin baru tahu saat uangnya terlambat dikembalikan.

import { describe, expect, it } from 'vitest'
import { refundDeadline } from '@/lib/refund-deadline'

const DAY = 86_400_000
const ORDER = '2026-11-05T03:00:00.000Z'
const at = (days: number) => Date.parse(ORDER) + days * DAY

describe('refundDeadline', () => {
  it('DANA Midtrans 45 hari (tabel resmi): aman, segera menjelang batas, lewat sesudahnya', () => {
    const awal = refundDeadline({ gateway: 'midtrans', paymentMethod: 'DANA', orderDate: ORDER, nowMs: at(13) })
    expect(awal).toMatchObject({ state: 'aman', windowDays: 45, daysLeft: 32 })
    expect(awal?.catatan).toBeUndefined()
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'DANA', orderDate: ORDER, nowMs: at(44) })?.state).toBe('segera')
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'dana', orderDate: ORDER, nowMs: at(45) + 1 })?.state).toBe('lewat')
  })

  it('QRIS Midtrans memakai batas terpendek 7 hari dan membawa catatan', () => {
    const r = refundDeadline({ gateway: 'midtrans', paymentMethod: 'QRIS', orderDate: ORDER, nowMs: at(8) })
    expect(r).toMatchObject({ state: 'lewat', windowDays: 7 })
    expect(r?.catatan).toMatch(/terpendek/)
  })

  it('angka Midtrans lain sesuai tabel resmi', () => {
    const w = (m: string) => refundDeadline({ gateway: 'midtrans', paymentMethod: m, orderDate: ORDER })?.windowDays
    expect([w('GOPAY'), w('SHOPEEPAY'), w('OVO'), w('CREDIT_CARD'), w('KREDIVO'), w('AKULAKU')]).toEqual([45, 365, 7, 180, 14, 180])
  })

  it('transfer bank / metode kosong → null (kartu diam, tidak menebak)', () => {
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'BCA_VIRTUAL_ACCOUNT', orderDate: ORDER })).toBeNull()
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: '', orderDate: ORDER })).toBeNull()
  })

  it('kode kanal Xendit v3 dinormalisasi', () => {
    const r = refundDeadline({ gateway: 'xendit', paymentMethod: 'ID_OVO', orderDate: ORDER, nowMs: at(1) })
    expect(r).toMatchObject({ windowDays: 14, state: 'aman' })
  })

  it('tanggal pesanan rusak → null', () => {
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'DANA', orderDate: 'bukan-tanggal' })).toBeNull()
  })
})
