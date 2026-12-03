'use client'

// src/components/oms/pengaturan/MinimumBelanjaSection.tsx
// Seksi Minimum Belanja: minimum total belanja per pesanan.
// Dipecah dari src/app/oms/dashboard/pengaturan/page.tsx (audit PR 7, 16 Nov 2026) — isi tak berubah.

import { useEffect, useState } from 'react'
import { Info } from 'lucide-react'
import { formatRupiah } from '@/lib/format'
import { SettingCard, SaveButton } from './SettingCard'

// === Section 3: Minimum Total Belanja ===

export function MinimumBelanjaSection({
  canEdit,
  onSaved,
}: {
  canEdit: boolean
  onSaved: (msg: string) => void
}) {
  const [amount, setAmount] = useState<number | ''>('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    fetch('/api/settings/min-order')
      .then((res) => res.json())
      .then((data: { minOrderAmount?: number }) => {
        if (active && typeof data.minOrderAmount === 'number') setAmount(data.minOrderAmount)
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
    if (amount === '' || amount < 0) {
      setError('Isi nilai minimum yang valid.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/settings/min-order', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ minOrderAmount: Number(amount) }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        minOrderAmount?: number
        error?: string
      }
      if (!res.ok) {
        setError(data.error ?? 'Gagal menyimpan pengaturan.')
        return
      }
      if (typeof data.minOrderAmount === 'number') setAmount(data.minOrderAmount)
      onSaved('Pengaturan tersimpan.')
    } catch {
      setError('Gagal menyimpan pengaturan. Periksa koneksi lalu coba lagi.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingCard
      title="Minimum Total Belanja"
      description="Pembeli tidak bisa melanjutkan ke pembayaran bila subtotal barang (belum termasuk ongkir) masih di bawah nilai ini."
    >
      <div className="mt-4">
        <label htmlFor="min-order" className="mb-1.5 block text-sm font-medium text-gray-700">
          Minimum Total Belanja (Rp)
        </label>
        <input
          id="min-order"
          type="text"
          inputMode="numeric"
          value={amount}
          disabled={loading || saving || !canEdit}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '')
            setAmount(digits === '' ? '' : Number(digits))
            setError('')
          }}
          placeholder={loading ? 'Memuat…' : '15000'}
          className="w-full rounded-xl border border-gray-300 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20 disabled:bg-gray-50 disabled:text-gray-500"
        />
        {amount !== '' && (
          <p className="mt-1 text-xs font-medium text-emerald-700">{formatRupiah(Number(amount))}</p>
        )}
        {error && <p className="mt-1 text-xs font-medium text-red-600">{error}</p>}
      </div>

      {/* Konteks angka: kenapa jangan terlalu rendah */}
      <div className="mt-4 flex gap-2 rounded-xl bg-orange-50 px-3 py-2.5 text-xs leading-relaxed text-orange-700">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>
          Disarankan minimal {formatRupiah(15000)}. Payment gateway menolak transaksi di bawah ±
          {formatRupiah(10000)}, dan diskon promo masih bisa menurunkan total tagihan setelah
          subtotal terpenuhi.
        </p>
      </div>

      {canEdit && (
        <SaveButton
          saving={saving}
          disabled={loading || saving || amount === ''}
          onClick={() => void handleSave()}
        />
      )}
    </SettingCard>
  )
}
