// tests/unit/mengantar-pay-unpaid-response.test.ts
// Penafsiran jawaban POST /order/pay-unpaid Mengantar. Contoh = dokumentasi resmi
// api-public.mengantar.com/docs/id/pay-unpaid.md (dibaca 4 Des 2026), bukan panggilan berbayar.

import { describe, expect, it } from 'vitest'
import { parsePayUnpaidResponse } from '@/lib/mengantar-pay-unpaid-response'

describe('parsePayUnpaidResponse', () => {
  it('J&T: resi di akar respons', () => {
    expect(parsePayUnpaidResponse(200, { success: true, data: 1, cnote_no: ['JJ6000001923'] })).toEqual({
      ok: true,
      trackingNumbers: ['JJ6000001923'],
    })
  })

  it('SPX: resi di dalam data', () => {
    expect(parsePayUnpaidResponse(200, { success: true, data: { cnote_no: ['SPXID0001'], count: 1 } })).toEqual({
      ok: true,
      trackingNumbers: ['SPXID0001'],
    })
  })

  it('J&T batch yang sudah lunas: 200 tanpa resi = tak ada yang dibayar', () => {
    expect(parsePayUnpaidResponse(200, { success: true, data: 0, cnote_no: [] })).toEqual({ ok: true, trackingNumbers: [] })
  })

  it('saldo masih kurang', () => {
    const r = parsePayUnpaidResponse(400, { success: false, message: 'balance is not enough' })
    expect(r).toMatchObject({ ok: false, reason: 'balance-not-enough' })
  })

  it('SPX tanpa tagihan tersisa', () => {
    expect(parsePayUnpaidResponse(400, { success: false, message: 'no unpaid orders in this batch' })).toMatchObject({
      ok: false,
      reason: 'nothing-to-pay',
    })
  })

  it('batch tak ditemukan & API key tak berhak', () => {
    expect(parsePayUnpaidResponse(400, { success: false, message: 'batch not found' })).toMatchObject({ reason: 'batch-not-found' })
    expect(parsePayUnpaidResponse(403, { success: false, message: 'Not allowed' })).toMatchObject({ reason: 'not-allowed' })
  })

  it('jawaban lain (bukan JSON, galat server) → ditolak tanpa menebak', () => {
    expect(parsePayUnpaidResponse(500, null)).toMatchObject({ ok: false, reason: 'rejected' })
    expect(parsePayUnpaidResponse(400, { success: false, message: 'Invalid courier' })).toMatchObject({ reason: 'rejected' })
  })
})
