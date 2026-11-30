// tests/unit/admin-sesi-aktif.test.ts
// SEC-064: sesi OMS hanya berlaku selama AKUNNYA masih aktif, bukan sekadar selama tanda tangan
// cookie-nya sah. Yang MAHAL kalau salah: akun yang sudah dinonaktifkan (laptop hilang, karyawan
// keluar) tetap bisa membaca dan mengubah data toko sampai cookie-nya kedaluwarsa (30 hari).

import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = {
  id: string
  username: string
  name: string | null
  is_active: boolean | null
  role?: string
  boleh_refund?: boolean
}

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
const { requireAdmin, requireAdminRole, requireRefunder, getAdminIdentity } = await import('@/lib/oms-guard')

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
    expect(await getAdminById('admin-1')).toEqual({ id: 'admin-1', name: 'Admin', role: 'admin', canRefund: false })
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
    expect(await getAdminById('admin-1')).toEqual({ id: 'admin-1', name: 'a@infarm.id', role: 'admin', canRefund: false })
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

// Masukan tim FAT 26 Nov 2026: pengembalian dana (refund gateway & "Catat pengembalian") hanya
// untuk akun ber-izin boleh_refund — bukan untuk setiap akun berperan 'admin'.
describe('izin pengembalian dana (boleh_refund)', () => {
  it('boleh_refund true → canRefund true dan requireRefunder lolos', async () => {
    state.row = { ...AKTIF, boleh_refund: true }
    expect((await getAdminById('admin-1'))?.canRefund).toBe(true)
    expect(await requireRefunder()).toBeNull()
  })

  it('admin TANPA izin → 403 FORBIDDEN_REFUND', async () => {
    state.row = { ...AKTIF, boleh_refund: false }
    const res = await requireRefunder()
    expect(res?.status).toBe(403)
    expect((await res?.json())?.code).toBe('FORBIDDEN_REFUND')
  })

  it('kolom boleh_refund belum di-migrate → tak boleh refund, tapi peran staff TETAP terbaca', async () => {
    state.firstError = { code: '42703', message: 'column boleh_refund does not exist' }
    state.row = { ...AKTIF, role: 'staff' }
    const identity = await getAdminById('admin-1')
    expect(identity).toEqual({ id: 'admin-1', name: 'Admin', role: 'staff', canRefund: false })
    expect(selects[1]).toContain('role')
    expect(selects[1]).not.toContain('boleh_refund')
  })

  it('tanpa sesi → 401; lintas situs → 403 tanpa menyentuh database', async () => {
    state.sessionAdminId = null
    expect((await requireRefunder())?.status).toBe(401)
    state.sessionAdminId = 'admin-1'
    state.fetchSite = 'cross-site'
    expect((await requireRefunder())?.status).toBe(403)
    expect(selects).toHaveLength(0)
  })
})
