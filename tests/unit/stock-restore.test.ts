// tests/unit/stock-restore.test.ts
// Aturan murni stok yang gagal kembali saat pesanan batal (audit U4): bentuk isi kolom, pengurangan
// daftar stok, klaim percobaan ulang, dan alarm "Stok gagal kembali" di daftar masalah OMS.

import { describe, expect, it } from 'vitest'
import {
  STOCK_RESTORE_CLAIM_MS,
  isStockRestoreClaimed,
  parseStockRestorePending,
  pendingUnitCount,
  subtractStockItems,
} from '@/lib/stock-restore'
import { classifyOrderIssue, ORDER_ISSUE_ORDER, type OrderIssueInput } from '@/lib/order-issues'

const AT = '2026-11-11T03:00:00.000Z'

describe('parseStockRestorePending', () => {
  it('membaca isi kolom yang sah', () => {
    const p = parseStockRestorePending({
      warehouseId: 'wh-1',
      items: [{ productId: 'P1', quantity: 2 }, { productId: 'P2', variantId: 'V1', quantity: 1 }],
      attempts: 2,
      at: AT,
    })
    expect(p).toEqual({
      warehouseId: 'wh-1',
      items: [{ productId: 'P1', quantity: 2 }, { productId: 'P2', variantId: 'V1', quantity: 1 }],
      attempts: 2,
      at: AT,
    })
    expect(pendingUnitCount(p!)).toBe(3)
  })

  it('null, kosong, atau rusak → null (tak ada yang tertunda)', () => {
    expect(parseStockRestorePending(null)).toBeNull()
    expect(parseStockRestorePending('teks')).toBeNull()
    expect(parseStockRestorePending({ items: [], at: AT })).toBeNull()
    expect(parseStockRestorePending({ items: [{ productId: 'P1', quantity: 0 }], at: AT })).toBeNull()
    expect(parseStockRestorePending({ items: [{ productId: 'P1', quantity: 1 }] })).toBeNull()
  })

  it('item rusak dibuang, item sah dipertahankan; attempts tak sah → 1', () => {
    const p = parseStockRestorePending({
      items: [{ productId: '', quantity: 1 }, { productId: 'P1', quantity: 1 }, 'x'],
      attempts: -4,
      at: AT,
    })
    expect(p?.items).toEqual([{ productId: 'P1', quantity: 1 }])
    expect(p?.attempts).toBe(1)
  })
})

describe('subtractStockItems', () => {
  it('mengurangi per sel stok; sel yang habis dibuang', () => {
    const hasil = subtractStockItems(
      [
        { productId: 'P1', quantity: 3 },
        { productId: 'P2', quantity: 1 },
        { productId: 'P2', variantId: 'V1', quantity: 2 },
      ],
      [{ productId: 'P1', quantity: 1 }, { productId: 'P2', quantity: 1 }],
    )
    expect(hasil).toEqual([
      { productId: 'P1', quantity: 2 },
      { productId: 'P2', variantId: 'V1', quantity: 2 },
    ])
  })

  it('produk tanpa varian dan variannya tidak saling mengurangi', () => {
    expect(
      subtractStockItems([{ productId: 'P1', quantity: 2 }], [{ productId: 'P1', variantId: 'V1', quantity: 2 }]),
    ).toEqual([{ productId: 'P1', quantity: 2 }])
  })
})

describe('isStockRestoreClaimed', () => {
  const now = new Date(AT).getTime()
  it('klaim baru dihormati, klaim kedaluwarsa tidak', () => {
    const base = { items: [{ productId: 'P1', quantity: 1 }], attempts: 1, at: AT }
    expect(isStockRestoreClaimed(base, now)).toBe(false)
    expect(isStockRestoreClaimed({ ...base, claimedAt: AT }, now + 60_000)).toBe(true)
    expect(isStockRestoreClaimed({ ...base, claimedAt: AT }, now + STOCK_RESTORE_CLAIM_MS + 1)).toBe(false)
  })
})

describe('classifyOrderIssue — stok_gagal_kembali', () => {
  const now = new Date(AT).getTime()
  const batal: OrderIssueInput = {
    order_status: 'CANCELLED',
    status_pembayaran: 'FAILED',
    no_tracking: null,
    created_at: AT,
  }
  const tertunda = { items: [{ productId: 'P1', quantity: 2 }], attempts: 1, at: AT }

  it('pesanan batal dengan stok tertunda → alarm', () => {
    expect(classifyOrderIssue({ ...batal, stock_restore_pending: tertunda }, now)).toBe('stok_gagal_kembali')
  })

  it('kolom kosong/rusak → tak ada alarm (hilang sendiri begitu dikosongkan)', () => {
    expect(classifyOrderIssue({ ...batal, stock_restore_pending: null }, now)).toBeNull()
    expect(classifyOrderIssue(batal, now)).toBeNull()
  })

  it('uang pembeli lebih mendesak: perlu refund dilaporkan lebih dulu', () => {
    expect(
      classifyOrderIssue({ ...batal, refund_status: 'PERLU_REFUND', stock_restore_pending: tertunda }, now),
    ).toBe('perlu_refund')
  })

  it('urutan tampil ikut memuat jenis baru', () => {
    expect(ORDER_ISSUE_ORDER).toContain('stok_gagal_kembali')
  })
})
