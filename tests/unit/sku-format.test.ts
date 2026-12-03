// tests/unit/sku-format.test.ts
// Format SKU: huruf kapital, angka, "-", "+" (paket gabungan), "/" (ukuran seperti 5/8).
import { describe, expect, it } from 'vitest'
import { validateSkuFormat } from '@/lib/product-validation'

describe('validateSkuFormat', () => {
  it('menerima SKU biasa, paket gabungan "+", dan ukuran "/"', () => {
    expect(validateSkuFormat('BCA-TMT-ROSMATO')).toBeUndefined()
    expect(validateSkuFormat('NT-NPK10-1KG+NT-MIRACLE-130')).toBeUndefined()
    expect(validateSkuFormat('6POT-NETP-5CM+6GT-FLNL-225')).toBeUndefined()
    expect(validateSkuFormat('GT-SLG-DOF5/8')).toBeUndefined()
  })

  it('tetap menolak spasi, huruf kecil, dan tanda lain', () => {
    expect(validateSkuFormat('')).toBe('SKU tidak boleh kosong')
    expect(validateSkuFormat('GT SLG')).toBeDefined()
    expect(validateSkuFormat('nt-guano-1kg')).toBeDefined()
    expect(validateSkuFormat('GT_SLG')).toBeDefined()
    expect(validateSkuFormat('GT-SLG.5')).toBeDefined()
  })
})
