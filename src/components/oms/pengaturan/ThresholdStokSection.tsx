'use client'

// src/components/oms/pengaturan/ThresholdStokSection.tsx
// Seksi Threshold Stok: ambang "stok menipis" dalam persen per gudang.
// Dipecah dari src/app/oms/dashboard/pengaturan/page.tsx (audit PR 7, 16 Nov 2026) — isi tak berubah.

import { useEffect, useState } from 'react'
import { Info } from 'lucide-react'
import {
  DEFAULT_LOW_STOCK_PERCENT,
  MAX_LOW_STOCK_PERCENT,
  MIN_LOW_STOCK_PERCENT,
} from '@/lib/low-stock'
import { SettingCard, SaveButton } from './SettingCard'

// === Section 2: Threshold Stok Menipis ===

export function ThresholdStokSection({
  canEdit,
  onSaved,
}: {
  canEdit: boolean
  onSaved: (msg: string) => void
}) {
  const [value, setValue] = useState<number | ''>('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    fetch('/api/settings/low-stock-percent', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { lowStockPercent?: number }) => {
        if (active && typeof data.lowStockPercent === 'number') setValue(data.lowStockPercent)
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
    if (value === '' || value < MIN_LOW_STOCK_PERCENT || value > MAX_LOW_STOCK_PERCENT) {
      setError(`Ambang harus ${MIN_LOW_STOCK_PERCENT}–${MAX_LOW_STOCK_PERCENT}%.`)
      return
    }
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/settings/low-stock-percent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lowStockPercent: Number(value) }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        lowStockPercent?: number
        error?: string
      }
      if (!res.ok) {
        setError(data.error ?? 'Gagal menyimpan pengaturan.')
        return
      }
      if (typeof data.lowStockPercent === 'number') setValue(data.lowStockPercent)
      onSaved('Ambang stok menipis tersimpan.')
    } catch {
      setError('Gagal menyimpan pengaturan. Periksa koneksi lalu coba lagi.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingCard
      title="Ambang Stok Menipis"
      description="Stok di satu gudang ditandai “Stok Menipis” bila sisanya di bawah persentase ini dari stok terakhir kali gudang itu diisi."
    >
      <div className="mt-4">
        <label htmlFor="low-stock" className="mb-1.5 block text-sm font-medium text-gray-700">
          Ambang Stok Menipis (%)
        </label>
        <div className="relative">
          <input
            id="low-stock"
            type="text"
            inputMode="numeric"
            value={value}
            disabled={loading || saving || !canEdit}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, 2)
              setValue(digits === '' ? '' : Number(digits))
              setError('')
            }}
            placeholder={loading ? 'Memuat…' : String(DEFAULT_LOW_STOCK_PERCENT)}
            className="w-full rounded-xl border border-gray-300 py-2.5 pl-3 pr-9 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20 disabled:bg-gray-50 disabled:text-gray-500"
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-gray-400">
            %
          </span>
        </div>
        {error && <p className="mt-1 text-xs font-medium text-red-600">{error}</p>}
      </div>

      <div className="mt-4 flex gap-2 rounded-xl bg-orange-50 px-3 py-2.5 text-xs leading-relaxed text-orange-700">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>
          Dihitung <strong>per gudang</strong>. Contoh: Gudang A terakhir diisi jadi 100 pcs dan
          ambangnya {value === '' ? DEFAULT_LOW_STOCK_PERCENT : value}% → ditandai menipis saat
          sisanya di bawah {value === '' ? DEFAULT_LOW_STOCK_PERCENT : value} pcs. Berlaku di kartu
          &amp; filter “Stok Menipis” halaman Produk dan widget “Stok Rendah” di Dashboard. Stok yang
          belum pernah diisi lewat OMS belum punya patokan, jadi hanya ditandai saat habis.
        </p>
      </div>

      {canEdit && (
        <SaveButton
          saving={saving}
          disabled={loading || saving || value === ''}
          onClick={() => void handleSave()}
        />
      )}
    </SettingCard>
  )
}
