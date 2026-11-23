// tests/unit/admin-sesi-aktif.test.ts
// SEC-064: sesi OMS hanya berlaku selama AKUNNYA masih aktif, bukan sekadar selama tanda tangan
// cookie-nya sah. Yang MAHAL kalau salah: akun yang sudah dinonaktifkan (laptop hilang, karyawan
// keluar) tetap bisa membaca dan mengubah data toko sampai cookie-nya kedaluwarsa (30 hari).

import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; username: string; name: string | null; is_active: boolean | null; role?: string }

const state = {
  row: null as Row | null,
  error: null as { code?: string; message: string } | null,
  // Galat untuk panggilan PERTAMA saja (mensimulasikan kolom role belum di-migrate).
  firstError: null as { code?: string; message: string } | null,
  sessionAdminId: 'admin-1' as string | null,
  fetchSite: 'same-origin' as string | null,
}

const selects: string[] = []
const from = vi.fn(() => ({
  select: (cols: string) => {
    selects.push(cols)
    return {
      eq: () => ({
        maybeSingle: async () => {
          if (selects.length === 1 && state.firstError) return { data: null, error: state.firstError }
          return { data: state.error ? null : state.row, error: state.error }
        },
      }),
    }
  },
}))

vi.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from }) }))
vi.mock('@/lib/oms-auth', () => ({
  OMS_SESSION_COOKIE: 'oms_session',
  verifySessionToken: async () => state.sessionAdminId,
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'token' }) }),
  headers: async () => ({ get: (k: string) => (k === 'sec-fetch-site' ? state.fetchSite : null) }),
}))

const { getAdminById } = await import('@/lib/mock-db/admins')
const { requireAdmin, requireAdminRole, getAdminIdentity } = await import('@/lib/oms-guard')

const AKTIF: Row = { id: 'admin-1', username: 'a@infarm.id', name: 'Admin', is_active: true, role: 'admin' }

beforeEach(() => {
  state.row = { ...AKTIF }
  state.error = null
  state.firstError = null
  state.sessionAdminId = 'admin-1'
  state.fetchSite = 'same-origin'
  selects.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('getAdminById', () => {
  it('akun aktif → identitas', async () => {
    expect(await getAdminById('admin-1')).toEqual({ id: 'admin-1', name: 'Admin', role: 'admin' })
  })

  it('akun NONAKTIF → null', async () => {
    state.row = { ...AKTIF, is_active: false }
    expect(await getAdminById('admin-1')).toBeNull()
  })

  it('is_active NULL → null (status tak jelas tidak dianggap aktif)', async () => {
    state.row = { ...AKTIF, is_active: null }
    expect(await getAdminById('admin-1')).toBeNull()
  })

  it('akun sudah dihapus → null', async () => {
    state.row = null
    expect(await getAdminById('admin-1')).toBeNull()
  })

  it('galat database → null (gagal-tertutup)', async () => {
    state.error = { message: 'koneksi putus' }
    expect(await getAdminById('admin-1')).toBeNull()
  })

  it('kolom role belum di-migrate → jalur cadangan TETAP memeriksa is_active', async () => {
    state.firstError = { code: '42703', message: 'column role does not exist' }
    state.row = { id: 'admin-1', username: 'a@infarm.id', name: null, is_active: false }
    expect(await getAdminById('admin-1')).toBeNull()
    expect(selects[1]).toContain('is_active')

    selects.length = 0
    state.row = { id: 'admin-1', username: 'a@infarm.id', name: null, is_active: true }
    expect(await getAdminById('admin-1')).toEqual({ id: 'admin-1', name: 'a@infarm.id', role: 'admin' })
  })
})

describe('requireAdmin', () => {
  it('sesi sah + akun aktif → lolos', async () => {
    expect(await requireAdmin()).toBeNull()
  })

  it('sesi sah tapi akun NONAKTIF → 401 (dulu lolos)', async () => {
    state.row = { ...AKTIF, is_active: false }
    expect((await requireAdmin())?.status).toBe(401)
  })

  it('sesi sah tapi akun sudah dihapus → 401', async () => {
    state.row = null
    expect((await requireAdmin())?.status).toBe(401)
  })

  it('tanpa sesi → 401 tanpa menyentuh database', async () => {
    state.sessionAdminId = null
    expect((await requireAdmin())?.status).toBe(401)
    expect(selects).toHaveLength(0)
  })

  it('lintas situs → 403 sebelum database disentuh', async () => {
    state.fetchSite = 'cross-site'
    expect((await requireAdmin())?.status).toBe(403)
    expect(selects).toHaveLength(0)
  })
})

describe('requireAdminRole & getAdminIdentity', () => {
  it('akun nonaktif berperan admin → 401, bukan lolos', async () => {
    state.row = { ...AKTIF, is_active: false }
    expect((await requireAdminRole('x'))?.status).toBe(401)
    expect(await getAdminIdentity()).toBeNull()
  })
})
