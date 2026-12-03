// tests/unit/service-environment.test.ts
// Ringkasan lingkungan untuk OMS (tab Koneksi + label header): yang tampil HARUS sama dengan
// penentu lingkungan yang dipakai kode bayar/kurir, dan isi kunci tak pernah ikut keluar.
import { describe, expect, it } from 'vitest'
import { describeServiceEnvironment } from '@/lib/service-environment'

const SANDBOX_PREVIEW = {
  NODE_ENV: 'production',
  VERCEL_ENV: 'preview',
  PAYMENT_PROVIDER: 'midtrans',
  MIDTRANS_SERVER_KEY: 'Mid-server-RAHASIA-sandbox',
  MIDTRANS_ENABLED_PAYMENTS: 'other_qris,gopay,shopeepay,ovo,dana,bca_va,echannel',
  MENGANTAR_BASE_URL: 'https://sandbox.mengantar.com',
  MENGANTAR_API_KEY: 'kunci-rahasia-mengantar',
}

const LIVE_PRODUCTION = {
  ...SANDBOX_PREVIEW,
  VERCEL_ENV: 'production',
  MIDTRANS_SERVER_KEY: 'Mid-server-RAHASIA-live',
  MIDTRANS_IS_PRODUCTION: 'true',
  MENGANTAR_BASE_URL: 'https://app.mengantar.com',
}

describe('describeServiceEnvironment', () => {
  it('preview dengan kunci sandbox → semuanya SANDBOX dan label tampil', () => {
    const env = describeServiceEnvironment(SANDBOX_PREVIEW)
    expect(env.deployment).toBe('preview')
    expect(env.payment).toMatchObject({ provider: 'midtrans', mode: 'sandbox' })
    expect(env.courier).toMatchObject({ mode: 'sandbox', host: 'sandbox.mengantar.com', apiKeySet: true })
    expect(env.showBanner).toBe(true)
  })

  it('production sungguhan → semuanya PRODUCTION dan label hilang', () => {
    const env = describeServiceEnvironment(LIVE_PRODUCTION)
    expect(env.payment.mode).toBe('production')
    expect(env.courier.mode).toBe('production')
    expect(env.showBanner).toBe(false)
  })

  it('deployment production yang masih memakai kunci sandbox → label TETAP tampil', () => {
    const env = describeServiceEnvironment({ ...LIVE_PRODUCTION, MIDTRANS_IS_PRODUCTION: '' })
    expect(env.deployment).toBe('production')
    expect(env.payment.mode).toBe('sandbox')
    expect(env.showBanner).toBe(true)
  })

  it('MIDTRANS_IS_PRODUCTION=true di preview → DIBLOKIR, sama dengan penjaga kode bayar', () => {
    const env = describeServiceEnvironment({ ...SANDBOX_PREVIEW, MIDTRANS_IS_PRODUCTION: 'true' })
    expect(env.payment.mode).toBe('diblokir')
  })

  it('host produksi Mengantar di preview → DIBLOKIR (booking ditolak mengantarWriteHost)', () => {
    const env = describeServiceEnvironment({ ...SANDBOX_PREVIEW, MENGANTAR_BASE_URL: 'https://app.mengantar.com' })
    expect(env.courier.mode).toBe('diblokir')
  })

  it('MENGANTAR_BASE_URL kosong → host bawaan produksi ditandai', () => {
    const { MENGANTAR_BASE_URL: _omit, ...rest } = SANDBOX_PREVIEW
    void _omit
    const env = describeServiceEnvironment(rest)
    expect(env.courier).toMatchObject({ host: 'app.mengantar.com', hostFromDefault: true, mode: 'diblokir' })
  })

  it('kunci kosong → BELUM DIATUR', () => {
    const env = describeServiceEnvironment({ ...SANDBOX_PREVIEW, MIDTRANS_SERVER_KEY: '', MENGANTAR_API_KEY: '' })
    expect(env.payment.mode).toBe('belum-diatur')
    expect(env.courier.apiKeySet).toBe(false)
  })

  it('metode bayar diberi label; kartu kredit ditandai di luar kesepakatan 20 Nov', () => {
    const env = describeServiceEnvironment({
      ...SANDBOX_PREVIEW,
      MIDTRANS_ENABLED_PAYMENTS: 'other_qris, credit_card ,echannel,bsi_va,seabank_va',
    })
    expect(env.payment.methods).toEqual([
      { code: 'other_qris', label: 'QRIS', agreed: true },
      { code: 'credit_card', label: 'Kartu kredit', agreed: false },
      { code: 'echannel', label: 'VA Mandiri (Bill)', agreed: true },
      { code: 'bsi_va', label: 'VA BSI', agreed: true },
      { code: 'seabank_va', label: 'VA SeaBank', agreed: true },
    ])
  })

  it('daftar metode kosong → null (semua metode aktif di akun tampil)', () => {
    const env = describeServiceEnvironment({ ...SANDBOX_PREVIEW, MIDTRANS_ENABLED_PAYMENTS: '' })
    expect(env.payment.methods).toBeNull()
  })

  it('isi kunci TIDAK PERNAH ikut dalam ringkasan', () => {
    const json = JSON.stringify(describeServiceEnvironment(LIVE_PRODUCTION))
    expect(json).not.toContain('RAHASIA')
    expect(json).not.toContain('kunci-rahasia-mengantar')
  })
})
