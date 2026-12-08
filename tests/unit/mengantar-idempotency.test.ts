// tests/unit/mengantar-idempotency.test.ts
// Kunci idempotensi booking Mengantar: bentuk kunci & kapan kunci diganti.

import { describe, expect, it } from 'vitest'
import {
  IDEMPOTENCY_KEY_MAX_LENGTH,
  isIdempotencyRejection,
  shipmentIdempotencyKey,
  shouldRotateIdempotencyKey,
} from '@/lib/mengantar-idempotency'

describe('shipmentIdempotencyKey', () => {
  it('percobaan 0 = nomor invoice apa adanya', () => {
    expect(shipmentIdempotencyKey('INV-20261110-ABCD1234', 0)).toBe('INV-20261110-ABCD1234')
  })

  it('percobaan berikutnya diberi akhiran -u<n>', () => {
    expect(shipmentIdempotencyKey('INV-20261110-ABCD1234', 1)).toBe('INV-20261110-ABCD1234-u1')
    expect(shipmentIdempotencyKey('INV-20261110-ABCD1234', 12)).toBe('INV-20261110-ABCD1234-u12')
  })

  it('nilai percobaan tak sah dianggap 0', () => {
    expect(shipmentIdempotencyKey('INV-1', -3)).toBe('INV-1')
    expect(shipmentIdempotencyKey('INV-1', 1.5)).toBe('INV-1')
    expect(shipmentIdempotencyKey('INV-1', Number.NaN)).toBe('INV-1')
  })

  it('tak pernah melewati 50 karakter dan akhiran tak ikut terpotong', () => {
    const panjang = 'X'.repeat(80)
    const kunci = shipmentIdempotencyKey(panjang, 7)
    expect(kunci.length).toBe(IDEMPOTENCY_KEY_MAX_LENGTH)
    expect(kunci.endsWith('-u7')).toBe(true)
  })
})

describe('shouldRotateIdempotencyKey', () => {
  it('penolakan PASTI → kunci diganti', () => {
    expect(shouldRotateIdempotencyKey('http-error')).toBe(true)
    expect(shouldRotateIdempotencyKey('partial-error')).toBe(true)
    expect(shouldRotateIdempotencyKey('courier-rejected')).toBe(true)
  })

  it('hasil TAK PASTI → kunci dipertahankan (order mungkin sudah ada)', () => {
    expect(shouldRotateIdempotencyKey('network')).toBe(false)
    expect(shouldRotateIdempotencyKey('server-error')).toBe(false)
    expect(shouldRotateIdempotencyKey('no-awb')).toBe(false)
    // Saldo kurang (MGT-91): pesanannya PASTI sudah ada di Mengantar — kunci tak boleh diganti
    expect(shouldRotateIdempotencyKey('unpaid-balance')).toBe(false)
    expect(shouldRotateIdempotencyKey('idempotency-conflict')).toBe(false)
  })

  it('permintaan tak pernah terkirim → kunci belum terpakai, tak perlu diganti', () => {
    expect(shouldRotateIdempotencyKey('not-configured')).toBe(false)
    expect(shouldRotateIdempotencyKey('blocked-environment')).toBe(false)
    expect(shouldRotateIdempotencyKey('no-pickup-time')).toBe(false)
    expect(shouldRotateIdempotencyKey('incomplete-order')).toBe(false)
  })
})

describe('isIdempotencyRejection', () => {
  it('mengenali kode IDEMPOTENCY_* pada 409/422/503', () => {
    expect(isIdempotencyRejection(422, '{"code":"IDEMPOTENCY_KEY_REUSED"}')).toBe(true)
    expect(isIdempotencyRejection(409, '{"code":"IDEMPOTENCY_REQUEST_IN_PROGRESS"}')).toBe(true)
    expect(isIdempotencyRejection(409, '{"code":"IDEMPOTENCY_REQUEST_UNRESOLVED"}')).toBe(true)
    expect(isIdempotencyRejection(503, '{"code":"IDEMPOTENCY_UNAVAILABLE"}')).toBe(true)
  })

  it('penolakan biasa bukan bentrok idempotensi', () => {
    expect(isIdempotencyRejection(422, '{"message":"destination tidak valid"}')).toBe(false)
    expect(isIdempotencyRejection(400, 'IDEMPOTENCY_KEY_REUSED')).toBe(false)
    expect(isIdempotencyRejection(500, 'IDEMPOTENCY_UNAVAILABLE')).toBe(false)
  })
})
