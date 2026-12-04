// tests/unit/mengantar-order-doc.test.ts
// Penafsir dokumen pesanan Mengantar (jawaban POST /order & GET /order?order_id=) dan penanda kasus
// saldo kurang (MGT-91). Contoh respons = potongan jawaban sandbox asli 3 Des 2026 & contoh di
// dokumentasi resmi get-orders.md — data pribadi dibuang.

import { describe, expect, it } from 'vitest'
import {
  isUnpaidBalanceDoc,
  isUnpaidBalanceError,
  readMengantarOrderDoc,
  UNPAID_BALANCE_REASON,
} from '@/lib/mengantar-order-doc'

// Jawaban booking INV-20261203-4G9TAHDC saat saldo sandbox kurang Rp385 (MGT-91).
const BELUM_DIBAYAR = {
  success: true,
  data: [
    {
      assignee: null,
      COD_AMOUNT: 0,
      status: 'active',
      statusCategory: 'active',
      isDraft: false,
      isPaid: false,
      isPreviouslyUnPaid: false,
      history: [],
      _id: '6af6000000000000000000a1',
      ORDER_ID: '261203ULTHTK1',
      batch_id: '6af6000000000000000000b1',
      courier: 'JT',
    },
  ],
}

// Contoh "cari satu order lewat order_id" di dokumentasi resmi (sudah dibayar, resi terbit).
const SUDAH_DIBAYAR = {
  success: true,
  data: [
    {
      status: 'ON DELIVERY',
      isPaid: true,
      _id: '6af2b7d4ce96b86fe95800b2',
      ORDER_ID: '261110HX4B6V',
      cnote_no: 'SPXID06338721090A',
      SERVICE_CODE: 'STD',
    },
  ],
}

describe('readMengantarOrderDoc', () => {
  it('membaca identitas pesanan walau resinya belum ada', () => {
    expect(readMengantarOrderDoc(BELUM_DIBAYAR)).toEqual({
      isPaid: false,
      status: 'active',
      mengantarObjectId: '6af6000000000000000000a1',
      mengantarOrderId: '261203ULTHTK1',
      mengantarBatchId: '6af6000000000000000000b1',
    })
  })

  it('membaca resi & kode layanan pesanan yang sudah dibayar', () => {
    const doc = readMengantarOrderDoc(SUDAH_DIBAYAR)
    expect(doc?.trackingNumber).toBe('SPXID06338721090A')
    expect(doc?.serviceCode).toBe('STD')
    expect(doc?.isPaid).toBe(true)
    expect(doc?.mengantarOrderId).toBe('261110HX4B6V')
  })

  it('data berupa objek (bukan array) tetap terbaca; batch_id akar jadi cadangan', () => {
    const doc = readMengantarOrderDoc({ batch_id: 'akar', data: { isPaid: false, ORDER_ID: 'X1' } })
    expect(doc).toEqual({ isPaid: false, mengantarOrderId: 'X1', mengantarBatchId: 'akar' })
  })

  it('respons tanpa pesanan → null', () => {
    expect(readMengantarOrderDoc({ success: true, data: [] })).toBeNull()
    expect(readMengantarOrderDoc({ success: false, message: 'Invalid order_id' })).toBeNull()
    expect(readMengantarOrderDoc('bukan objek')).toBeNull()
    expect(readMengantarOrderDoc(null)).toBeNull()
  })
})

describe('isUnpaidBalanceDoc', () => {
  it('isPaid:false tanpa resi = saldo kurang', () => {
    expect(isUnpaidBalanceDoc(readMengantarOrderDoc(BELUM_DIBAYAR))).toBe(true)
  })

  it('sudah dibayar → bukan saldo kurang', () => {
    expect(isUnpaidBalanceDoc(readMengantarOrderDoc(SUDAH_DIBAYAR))).toBe(false)
  })

  it('isPaid tak ada di respons → BUKAN saldo kurang (tanpa bukti, tetap no-awb)', () => {
    expect(isUnpaidBalanceDoc(readMengantarOrderDoc({ data: [{ status: 'active', ORDER_ID: 'X' }] }))).toBe(false)
  })

  it('isPaid:false tapi resi sudah ada → bukan kasus ini', () => {
    expect(isUnpaidBalanceDoc({ isPaid: false, trackingNumber: 'JO1' })).toBe(false)
    expect(isUnpaidBalanceDoc(null)).toBe(false)
  })
})

describe('isUnpaidBalanceError', () => {
  it('mengenali awalan alasan yang ditulis shipment-booking (`${reason}: ${detail}`)', () => {
    expect(isUnpaidBalanceError(`${UNPAID_BALANCE_REASON}: pesanan Mengantar X Belum Dibayar`)).toBe(true)
  })

  it('galat lain & kosong → false', () => {
    expect(isUnpaidBalanceError('no-awb: tanpa cnote_no: {...}')).toBe(false)
    expect(isUnpaidBalanceError('http-error: 400')).toBe(false)
    expect(isUnpaidBalanceError(undefined)).toBe(false)
    expect(isUnpaidBalanceError(null)).toBe(false)
  })
})
