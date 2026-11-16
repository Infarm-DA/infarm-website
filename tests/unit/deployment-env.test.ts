// tests/unit/deployment-env.test.ts
// Penjaga API berbayar membaca jenis deployment lewat satu pintu. Yang dijaga: di luar Vercel
// bawaannya MENOLAK (dulu "VERCEL_ENV kosong" dianggap produksi), dan di Vercel APP_ENV tak bisa
// mengubah preview menjadi produksi.

import { describe, expect, it } from 'vitest'
import { deploymentEnv, isProductionDeployment } from '@/lib/deployment-env'

describe('deploymentEnv', () => {
  it('di Vercel, VERCEL_ENV yang menentukan', () => {
    expect(deploymentEnv({ VERCEL_ENV: 'production' })).toBe('production')
    expect(deploymentEnv({ VERCEL_ENV: 'preview' })).toBe('preview')
    expect(deploymentEnv({ VERCEL_ENV: 'development' })).toBe('development')
  })

  it('APP_ENV=production yang terwariskan ke preview Vercel diabaikan', () => {
    expect(deploymentEnv({ VERCEL_ENV: 'preview', APP_ENV: 'production' })).toBe('preview')
  })

  it('di luar Vercel, APP_ENV yang menentukan', () => {
    expect(deploymentEnv({ APP_ENV: 'production' })).toBe('production')
    expect(deploymentEnv({ APP_ENV: ' Preview ' })).toBe('preview')
  })

  it('tak ada keterangan atau nilai tak dikenal → development (menolak)', () => {
    expect(deploymentEnv({})).toBe('development')
    expect(deploymentEnv({ APP_ENV: 'prod' })).toBe('development')
    expect(deploymentEnv({ VERCEL_ENV: 'aneh', APP_ENV: 'production' })).toBe('development')
  })
})

describe('isProductionDeployment', () => {
  it('produksi Vercel tetap produksi tanpa env tambahan', () => {
    expect(isProductionDeployment({ NODE_ENV: 'production', VERCEL_ENV: 'production' })).toBe(true)
  })

  it('preview Vercel bukan produksi', () => {
    expect(isProductionDeployment({ NODE_ENV: 'production', VERCEL_ENV: 'preview' })).toBe(false)
  })

  it('next start di laptop (tanpa VERCEL_ENV/APP_ENV) kini DITOLAK — dulu diizinkan', () => {
    expect(isProductionDeployment({ NODE_ENV: 'production' })).toBe(false)
  })

  it('VPS sendiri cukup APP_ENV=production', () => {
    expect(isProductionDeployment({ NODE_ENV: 'production', APP_ENV: 'production' })).toBe(true)
  })

  it('next dev tak pernah produksi', () => {
    expect(isProductionDeployment({ NODE_ENV: 'development', APP_ENV: 'production' })).toBe(false)
  })
})
