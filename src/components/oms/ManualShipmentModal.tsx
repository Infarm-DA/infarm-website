'use client'

// src/components/oms/ManualShipmentModal.tsx
// Form "Catat resi manual" untuk pesanan yang dibooking di luar sistem (dashboard Mengantar).
// Menyimpan lewat POST /api/oms/shipments/manual — validasi diulang di server.

import { useState } from 'react'
import { X, Loader2 } from 'lucide-react'
import { validateManualShipment, type ManualShipmentInput } from '@/lib/shipment-actions'
import type { Order } from '@/types/order'

type ManualShipmentModalProps = {
  order: Order
  onClose: () => void
  onSaved: (input: ManualShipmentInput) => void // dipanggil setelah tersimpan (perbarui baris + toast)
}

// Nama kurir yang dikenali sistem (lib/mengantar-estimate.ts). Ditawarkan lewat datalist, bukan
// dipaksa: nama lain tetap boleh, tapi pembatalan penjemputan otomatis mengandalkan nama ini.
const SARAN_KURIR = ['J&T', 'Shopee Express']

const INPUT_CLASS =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100'

export default function ManualShipmentModal({ order, onClose, onSaved }: ManualShipmentModalProps) {
  const [courier, setCourier] = useState(order.logistics?.courier ?? '')
  const [service, setService] = useState(order.logistics?.service ?? '')
  const [trackingNumber, setTrackingNumber] = useState('')
  const [pickupDate, setPickupDate] = useState('')
  const [mengantarObjectId, setMengantarObjectId] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function handleSave() {
    const isian = { courier, service, trackingNumber, pickupDate, mengantarObjectId }
    const cek = validateManualShipment(isian)
    if (!cek.ok) {
      setError(cek.error)
      return
    }

    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/oms/shipments/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice: order.orderId, ...cek.value }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? 'Gagal menyimpan resi.')
        return
      }
      onSaved(cek.value)
    } catch {
      setError('Gagal menghubungi server. Coba lagi.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button type="button" aria-label="Tutup modal" onClick={onClose} className="absolute inset-0 bg-gray-900/50" />

      <div className="relative z-10 flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
          <h3 className="text-lg font-bold text-gray-900">Catat Resi Manual</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-lg p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <p className="text-sm text-gray-600">
            Untuk <span className="font-semibold text-emerald-700">{order.orderId}</span> yang sudah Anda booking
            sendiri di dashboard Mengantar. Status pesanan tetap <strong>Diproses</strong> sampai kurir memindai paket.
          </p>

          <div>
            <label htmlFor="manual-courier" className="mb-1 block text-xs font-medium text-gray-600">
              Nama Ekspedisi <span className="text-red-500">*</span>
            </label>
            <input
              id="manual-courier"
              type="text"
              list="manual-courier-saran"
              value={courier}
              onChange={(e) => setCourier(e.target.value)}
              placeholder="mis. J&T"
              className={INPUT_CLASS}
            />
            <datalist id="manual-courier-saran">
              {SARAN_KURIR.map((k) => (
                <option key={k} value={k} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="manual-service" className="mb-1 block text-xs font-medium text-gray-600">
              Jenis Layanan <span className="text-red-500">*</span>
            </label>
            <input
              id="manual-service"
              type="text"
              value={service}
              onChange={(e) => setService(e.target.value)}
              placeholder="mis. EZ, Standard"
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label htmlFor="manual-tracking" className="mb-1 block text-xs font-medium text-gray-600">
              No. Resi <span className="text-red-500">*</span>
            </label>
            <input
              id="manual-tracking"
              type="text"
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              placeholder="mis. JX1234567890"
              className={`${INPUT_CLASS} font-mono`}
            />
          </div>
          <div>
            <label htmlFor="manual-pickup" className="mb-1 block text-xs font-medium text-gray-600">
              Tanggal Jemput <span className="text-gray-400">(opsional)</span>
            </label>
            <input
              id="manual-pickup"
              type="date"
              value={pickupDate}
              onChange={(e) => setPickupDate(e.target.value)}
              className={INPUT_CLASS}
            />
            <p className="mt-1 text-[11px] text-gray-500">Dipakai alarm &quot;jadwal jemput terlewat&quot;.</p>
          </div>
          <div>
            <label htmlFor="manual-objectid" className="mb-1 block text-xs font-medium text-gray-600">
              ID Mengantar (_id) <span className="text-gray-400">(opsional)</span>
            </label>
            <input
              id="manual-objectid"
              type="text"
              value={mengantarObjectId}
              onChange={(e) => setMengantarObjectId(e.target.value)}
              placeholder="24 karakter, mis. 6ac344e96e4ade8c8bc457e5"
              className={`${INPUT_CLASS} font-mono`}
            />
            <p className="mt-1 text-[11px] text-gray-500">
              Tanpa ID ini, penjemputan tak bisa dihapus otomatis bila pesanan dibatalkan.
            </p>
          </div>

          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>

        <div className="flex justify-end gap-3 border-t border-gray-100 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-600 transition hover:bg-gray-50"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ? 'Menyimpan…' : 'Simpan Resi'}
          </button>
        </div>
      </div>
    </div>
  )
}
