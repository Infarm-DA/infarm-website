// tests/unit/order-expiry-race.test.ts
// expireOrder ASLI melawan balapan: dua penutupan serentak hanya boleh mengembalikan stok sekali, dan
// pesanan yang Lunas di sela baca-tulis tak boleh tertimpa Dibatalkan. Sebelum perbaikan penulisannya
// tanpa syarat status.
//
// Supabase diganti tiruan dalam memori (pola refund-settle-race): syarat WHERE dinilai SAAT UPDATE
// dijalankan seperti di Postgres, sedangkan objek `order` yang dipegang pemanggil bisa basi.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order } from '@/types/order'

const { row, restoreStock, releasePromoQuota, recordOrderStockChanges, fakeClient, ctl } = vi.hoisted(() => {
  const row: Record<string, unknown> = {}
  const ctl = { failWrite: false }
  const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

  function fakeClient() {
    return {
      from: () => {
        const eqs: [string, unknown][] = []
        const neqs: [string, unknown][] = []
        let patch: Record<string, unknown> | null = null
        const cocok = () =>
          eqs.every(([c, v]) => row[c] === v) && neqs.every(([c, v]) => row[c] !== v)
        const builder = {
          select: () => builder,
          update: (p: Record<string, unknown>) => {
            patch = p
            return builder
          },
          eq: (c: string, v: unknown) => {
            eqs.push([c, v])
            return builder
          },
          neq: (c: string, v: unknown) => {
            neqs.push([c, v])
            return builder
          },
          maybeSingle: async () => {
            await yieldTurn()
            if (patch && ctl.failWrite) return { data: null, error: { code: 'X', message: 'gagal' } }
            if (!cocok()) return { data: null, error: null }
            if (patch) Object.assign(row, patch)
            return { data: { ...row }, error: null }
          },
        }
        return builder
      },
    }
  }

  return {
    row,
    ctl,
    fakeClient,
    restoreStock: vi.fn(async () => [] as { productId: string; quantity: number }[]),
    releasePromoQuota: vi.fn(async () => undefined),
    recordOrderStockChanges: vi.fn(async () => undefined),
  }
})

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createAdminClient: fakeClient }))
vi.mock('@/lib/mock-db/products', () => ({ restoreStock }))
vi.mock('@/lib/mock-db/promotions', () => ({ releasePromoQuota }))
vi.mock('@/lib/stock-audit', () => ({ recordOrderStockChanges }))

const INVOICE = 'INV-UJI-EXPIRE'
// Objek yang dipegang pemanggil: dibaca saat pesanan masih menunggu pembayaran.
const orderBasi = {
  orderId: INVOICE,
  status: 'Menunggu Pembayaran',
  paymentStatus: 'Menunggu',
  items: [{ productId: 'p1', quantity: 3 }],
} as unknown as Order

beforeEach(() => {
  vi.clearAllMocks()
  ctl.failWrite = false
  Object.assign(row, {
    id: 'uuid',
    nomor_invoice: INVOICE,
    status_pembayaran: 'PENDING',
    order_status: 'PENDING',
  })
})

describe('expireOrder — balapan', () => {
  it('jalur normal: ditutup dan stok kembali sekali', async () => {
    const { expireOrder } = await import('@/lib/order-expiry')

    const hasil = await expireOrder(orderBasi, INVOICE, 'cron')

    expect(hasil).toEqual({ ok: true, released: true })
    expect(row.status_pembayaran).toBe('FAILED')
    expect(row.order_status).toBe('CANCELLED')
    expect(restoreStock).toHaveBeenCalledTimes(1)
    expect(releasePromoQuota).toHaveBeenCalledTimes(1)
  })

  it('dua penutupan serentak: stok, kuota, dan mutasi hanya sekali', async () => {
    const { expireOrder } = await import('@/lib/order-expiry')

    const hasil = await Promise.all([
      expireOrder(orderBasi, INVOICE, 'webhook'),
      expireOrder(orderBasi, INVOICE, 'cron'),
    ])

    expect(hasil.filter((h) => h.ok && h.released)).toHaveLength(1)
    expect(hasil).toContainEqual({ ok: true, released: false, reason: 'ALREADY_CANCELLED' })
    expect(restoreStock).toHaveBeenCalledTimes(1)
    expect(releasePromoQuota).toHaveBeenCalledTimes(1)
    expect(recordOrderStockChanges).toHaveBeenCalledTimes(1)
  })

  it('Lunas di sela baca-tulis: status tak tertimpa, stok tak kembali', async () => {
    const { expireOrder } = await import('@/lib/order-expiry')
    row.status_pembayaran = 'PAID'
    row.order_status = 'PROCESSING'

    const hasil = await expireOrder(orderBasi, INVOICE, 'cron')

    expect(hasil).toEqual({ ok: true, released: false, reason: 'ALREADY_PAID' })
    expect(row.status_pembayaran).toBe('PAID')
    expect(row.order_status).toBe('PROCESSING')
    expect(restoreStock).not.toHaveBeenCalled()
    expect(releasePromoQuota).not.toHaveBeenCalled()
  })

  it('dibatalkan pembeli di sela baca-tulis: stok tak kembali dua kali', async () => {
    const { expireOrder } = await import('@/lib/order-expiry')
    row.order_status = 'CANCELLED'

    const hasil = await expireOrder(orderBasi, INVOICE, 'webhook')

    expect(hasil).toEqual({ ok: true, released: false, reason: 'ALREADY_CANCELLED' })
    expect(restoreStock).not.toHaveBeenCalled()
  })

  it('galat database: SAVE_FAILED supaya dicoba lagi, stok tak disentuh', async () => {
    const { expireOrder } = await import('@/lib/order-expiry')
    ctl.failWrite = true

    const hasil = await expireOrder(orderBasi, INVOICE, 'webhook')

    expect(hasil).toEqual({ ok: false, reason: 'SAVE_FAILED' })
    expect(restoreStock).not.toHaveBeenCalled()
  })
})
