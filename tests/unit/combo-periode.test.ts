// tests/unit/combo-periode.test.ts
// Periode berlaku paket combo: status Terjadwal/Berlaku/Berakhir (types/combo.ts) dan validasi
// tanggal di server (lib/combo-validation.ts).

import { describe, expect, it } from 'vitest'
import { comboPeriodStatus, isComboLive } from '@/types/combo'
import { validateComboInput } from '@/lib/combo-validation'

// 23 Nov 2026 12.00 WIB
const SEKARANG = Date.parse('2026-11-23T05:00:00Z')

describe('comboPeriodStatus & isComboLive', () => {
  it('tanpa periode selalu berlaku (paket lama tak berubah perilaku)', () => {
    expect(comboPeriodStatus({ startAt: null, endAt: null }, SEKARANG)).toBe('running')
    expect(isComboLive({ isActive: true, startAt: null, endAt: null }, SEKARANG)).toBe(true)
  })

  it('belum mulai = terjadwal, sudah lewat berakhir = berakhir', () => {
    expect(comboPeriodStatus({ startAt: '2026-11-24T00:00:00+07:00', endAt: null }, SEKARANG)).toBe(
      'scheduled',
    )
    expect(comboPeriodStatus({ startAt: null, endAt: '2026-11-22T23:59:59+07:00' }, SEKARANG)).toBe('ended')
  })

  it('hari mulai & hari berakhir sendiri masih berlaku (batas WIB inklusif)', () => {
    const satuHari = { startAt: '2026-11-23T00:00:00+07:00', endAt: '2026-11-23T23:59:59+07:00' }
    expect(comboPeriodStatus(satuHari, SEKARANG)).toBe('running')
  })

  it('paket nonaktif tidak tayang walau periodenya berjalan', () => {
    expect(isComboLive({ isActive: false, startAt: null, endAt: null }, SEKARANG)).toBe(false)
  })

  it('tanggal rusak diabaikan, bukan menyembunyikan paket diam-diam', () => {
    expect(comboPeriodStatus({ startAt: 'bukan-tanggal', endAt: null }, SEKARANG)).toBe('running')
  })
})

describe('validateComboInput — periode', () => {
  const dasar = {
    name: 'Paket Uji',
    isActive: true,
    items: [
      { productId: 'a', name: 'A', unitPrice: 10_000, quantity: 1, isPrimary: true, dealPrice: 8_000 },
      { productId: 'b', name: 'B', unitPrice: 20_000, quantity: 1, isPrimary: false, dealPrice: 17_000 },
    ],
  }

  it('periode kosong disimpan sebagai null', () => {
    const r = validateComboInput(dasar)
    expect(r.ok && r.value.startAt === null && r.value.endAt === null).toBe(true)
  })

  it('mulai saja atau berakhir saja diterima (masing-masing opsional)', () => {
    expect(validateComboInput({ ...dasar, startAt: '2026-12-01T00:00:00+07:00' }).ok).toBe(true)
    expect(validateComboInput({ ...dasar, endAt: '2026-12-31T23:59:59+07:00' }).ok).toBe(true)
  })

  it('tanggal dinormalkan ke ISO UTC', () => {
    const r = validateComboInput({ ...dasar, startAt: '2026-12-01T00:00:00+07:00' })
    expect(r.ok && r.value.startAt).toBe('2026-11-30T17:00:00.000Z')
  })

  it('berakhir sebelum/sama dengan mulai, dan tanggal tak terbaca, ditolak', () => {
    expect(
      validateComboInput({ ...dasar, startAt: '2026-12-10T00:00:00+07:00', endAt: '2026-12-01T23:59:59+07:00' }),
    ).toEqual({ ok: false, error: 'Tanggal berakhir harus setelah tanggal mulai.' })
    expect(validateComboInput({ ...dasar, startAt: 'besok' })).toEqual({
      ok: false,
      error: 'Tanggal periode paket tidak valid.',
    })
    expect(validateComboInput({ ...dasar, endAt: 12345 })).toMatchObject({ ok: false })
  })

  it('periode satu hari (mulai & berakhir di tanggal yang sama) diterima', () => {
    expect(
      validateComboInput({ ...dasar, startAt: '2026-12-01T00:00:00+07:00', endAt: '2026-12-01T23:59:59+07:00' }).ok,
    ).toBe(true)
  })
})
