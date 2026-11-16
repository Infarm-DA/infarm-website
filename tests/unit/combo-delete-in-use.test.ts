// tests/unit/combo-delete-in-use.test.ts
// Fase 2 audit DB: paket/combo yang pernah terjual ditolak database (FK order_items.combo_id ON
// DELETE RESTRICT). Penolakan itu harus sampai ke admin sebagai "nonaktifkan saja", bukan
// "tidak ditemukan" atau galat umum.

import { describe, expect, it, vi } from 'vitest'

const state = { result: { data: null as unknown, error: null as { code?: string; message: string } | null } }

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => {
    const builder = {
      delete: () => builder,
      eq: () => builder,
      select: async () => state.result,
    }
    return { from: () => builder }
  },
}))

describe('deleteCombo', () => {
  it('ditolak FK (23503) → in-use', async () => {
    const { deleteCombo } = await import('@/lib/mock-db/combos')
    state.result = { data: null, error: { code: '23503', message: 'violates foreign key constraint' } }
    expect(await deleteCombo('c-1')).toBe('in-use')
  })

  it('tak ada baris terhapus → not-found', async () => {
    const { deleteCombo } = await import('@/lib/mock-db/combos')
    state.result = { data: [], error: null }
    expect(await deleteCombo('c-x')).toBe('not-found')
  })

  it('terhapus → deleted', async () => {
    const { deleteCombo } = await import('@/lib/mock-db/combos')
    state.result = { data: [{ id: 'c-2' }], error: null }
    expect(await deleteCombo('c-2')).toBe('deleted')
  })

  it('galat lain → error', async () => {
    const { deleteCombo } = await import('@/lib/mock-db/combos')
    state.result = { data: null, error: { code: '57014', message: 'timeout' } }
    expect(await deleteCombo('c-3')).toBe('error')
  })

  it('pesan untuk admin menyarankan menonaktifkan, bukan menghapus', async () => {
    const { COMBO_IN_USE_MESSAGE } = await import('@/lib/mock-db/combos')
    expect(COMBO_IN_USE_MESSAGE).toMatch(/Nonaktifkan/)
  })
})
