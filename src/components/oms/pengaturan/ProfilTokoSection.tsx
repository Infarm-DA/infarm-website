'use client'

// src/components/oms/pengaturan/ProfilTokoSection.tsx
// Seksi Profil Toko: nama & deskripsi toko (store_settings), daftar gudang sebagai info.
// Dipecah dari src/app/oms/dashboard/pengaturan/page.tsx (audit PR 7, 16 Nov 2026) — isi tak berubah.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Lock, Warehouse } from 'lucide-react'
import { SettingCard, SaveButton } from './SettingCard'

// Batas yang sama dengan validasi server (lib/mock-db/settings.ts) — dipakai untuk maxLength
// & penghitung karakter. Server tetap memvalidasi ulang; ini hanya membantu admin sebelum submit.
const STORE_NAME_MAX = 100
const STORE_DESCRIPTION_MAX = 500

type WarehouseRow = {
  id: string
  nama: string
  alamat?: string
  mengantarOriginId?: string
  isDefault: boolean
}

// === Section 1: Profil Toko ===

export function ProfilTokoSection({
  canEdit,
  onSaved,
}: {
  canEdit: boolean
  onSaved: (msg: string) => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    Promise.all([
      fetch('/api/settings/store-profile', { cache: 'no-store' }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch('/api/warehouses/list', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([profile, wh]: [{ name?: string; description?: string } | null, { warehouses?: WarehouseRow[] } | null]) => {
        if (!active) return
        if (profile) {
          setName(profile.name ?? '')
          setDescription(profile.description ?? '')
        }
        setWarehouses(wh?.warehouses ?? [])
      })
      .catch(() => {
        if (active) setError('Gagal memuat pengaturan.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function handleSave() {
    if (name.trim().length < 2) {
      setError('Nama toko minimal 2 karakter.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/settings/store-profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? 'Gagal menyimpan pengaturan.')
        return
      }
      onSaved('Profil toko tersimpan.')
    } catch {
      setError('Gagal menyimpan pengaturan. Periksa koneksi lalu coba lagi.')
    } finally {
      setSaving(false)
    }
  }

  // Gudang default = asal pengiriman yang dipakai cek ongkir
  const defaultWarehouse = warehouses.find((w) => w.isDefault)

  return (
    <SettingCard
      title="Profil Toko"
      description="Identitas toko yang dipakai di tampilan internal OMS. Perubahan berlaku seketika."
    >
      <div className="mt-4 space-y-4">
        <div>
          <label htmlFor="store-name" className="mb-1.5 block text-sm font-medium text-gray-700">
            Nama Toko
          </label>
          <input
            id="store-name"
            type="text"
            value={name}
            maxLength={STORE_NAME_MAX}
            disabled={loading || saving || !canEdit}
            onChange={(e) => {
              setName(e.target.value)
              setError('')
            }}
            placeholder={loading ? 'Memuat…' : 'infarm'}
            className="w-full rounded-xl border border-gray-300 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20 disabled:bg-gray-50 disabled:text-gray-500"
          />
        </div>

        <div>
          <label htmlFor="store-desc" className="mb-1.5 block text-sm font-medium text-gray-700">
            Deskripsi Toko
          </label>
          <textarea
            id="store-desc"
            rows={3}
            value={description}
            maxLength={STORE_DESCRIPTION_MAX}
            disabled={loading || saving || !canEdit}
            onChange={(e) => {
              setDescription(e.target.value)
              setError('')
            }}
            placeholder={loading ? 'Memuat…' : 'Sayuran & kebutuhan berkebun segar dari infarm.'}
            className="w-full resize-y rounded-xl border border-gray-300 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20 disabled:bg-gray-50 disabled:text-gray-500"
          />
          <p className="mt-1 text-right text-xs text-gray-400">
            {description.length}/{STORE_DESCRIPTION_MAX}
          </p>
        </div>

        {/* Alamat gudang — READ-ONLY di sini.
            Sumber kebenarannya tabel `warehouses`, bukan store_settings. Menyalinnya ke sini
            akan membuat dua tempat menyimpan alamat yang sama, dan cepat atau lambat keduanya
            berbeda — kesalahan yang sama seperti env WAREHOUSE_MODE yang sudah dibuang. */}
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
          <div className="flex items-center gap-2">
            <Warehouse className="h-4 w-4 text-gray-500" aria-hidden />
            <p className="text-sm font-semibold text-gray-800">Alamat Gudang (Asal Pengiriman)</p>
            <Lock className="h-3.5 w-3.5 text-gray-400" aria-hidden />
          </div>

          {loading ? (
            <p className="mt-2 text-sm text-gray-500">Memuat…</p>
          ) : defaultWarehouse ? (
            <div className="mt-2 space-y-1 text-sm text-gray-600">
              <p className="font-medium text-gray-800">{defaultWarehouse.nama}</p>
              <p>{defaultWarehouse.alamat || 'Alamat belum diisi.'}</p>
              <p className="font-mono text-xs text-gray-500">
                Origin ID Mengantar: {defaultWarehouse.mengantarOriginId || '(kosong)'}
              </p>
            </div>
          ) : (
            <p className="mt-2 text-sm text-gray-500">Belum ada gudang default.</p>
          )}

          <p className="mt-3 text-xs leading-relaxed text-gray-500">
            Alamat & origin ID dikelola di halaman Gudang supaya hanya ada satu sumber data —
            angka yang sama dipakai cek ongkir dan pemilihan gudang pemenuh pesanan.{' '}
            <Link
              href="/oms/dashboard/gudang"
              className="font-semibold text-brand-primary hover:underline"
            >
              Kelola gudang →
            </Link>
          </p>
        </div>

        {error && <p className="text-xs font-medium text-red-600">{error}</p>}
      </div>

      {canEdit && (
        <SaveButton saving={saving} disabled={loading || saving} onClick={() => void handleSave()} />
      )}
    </SettingCard>
  )
}
