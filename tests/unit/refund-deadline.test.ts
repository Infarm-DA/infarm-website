// tests/unit/refund-deadline.test.ts
// Tenggat refund otomatis di kartu Pengembalian Dana: yang mahal kalau salah adalah kartu yang bilang
// "masih aman" padahal gateway sudah menolak — admin baru tahu saat uangnya terlambat dikembalikan.

import { describe, expect, it } from 'vitest'
import { refundDeadline, REFUND_WINDOW_DAYS } from '@/lib/refund-deadline'

const DAY = 86_400_000
const ORDER = '2026-11-05T03:00:00.000Z'
const at = (days: number) => Date.parse(ORDER) + days * DAY

describe('refundDeadline', () => {
  it('DANA Midtrans: tenggat sementara, aman di awal, segera menjelang batas, lewat sesudahnya', () => {
    const win = REFUND_WINDOW_DAYS.midtrans.DANA ?? 0
    const awal = refundDeadline({ gateway: 'midtrans', paymentMethod: 'DANA', orderDate: ORDER, nowMs: at(0) })
    expect(awal).toMatchObject({ state: 'aman', provisional: true, windowDays: win, daysLeft: win })
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'DANA', orderDate: ORDER, nowMs: at(win - 1) })?.state).toBe('segera')
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'DANA', orderDate: ORDER, nowMs: at(win) + 1 })?.state).toBe('lewat')
  })

  it('pesanan DANA 13 hari (ditolak 418 pada uji 18 Nov) terbaca lewat', () => {
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'dana', orderDate: ORDER, nowMs: at(13) })?.state).toBe('lewat')
  })

  it('channel tanpa angka di gateway itu → null (kartu diam, tidak menebak)', () => {
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'GOPAY', orderDate: ORDER })).toBeNull()
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'BCA', orderDate: ORDER })).toBeNull()
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: '', orderDate: ORDER })).toBeNull()
  })

  it('kode kanal Xendit v3 dinormalisasi; angka Xendit bukan sementara', () => {
    const r = refundDeadline({ gateway: 'xendit', paymentMethod: 'ID_OVO', orderDate: ORDER, nowMs: at(1) })
    expect(r).toMatchObject({ windowDays: 14, provisional: false, state: 'aman' })
  })

  it('tanggal pesanan rusak → null', () => {
    expect(refundDeadline({ gateway: 'midtrans', paymentMethod: 'DANA', orderDate: 'bukan-tanggal' })).toBeNull()
  })
})
