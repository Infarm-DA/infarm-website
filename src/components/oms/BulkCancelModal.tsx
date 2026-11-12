'use client'

// src/components/oms/BulkCancelModal.tsx
// Konfirmasi + hasil "Batalkan terpilih" di halaman Pesanan OMS. Sebelum dikirim, admin melihat
// persis invoice mana yang akan dibatalkan dan mana yang dilewati beserta alasannya. Penilaian di
// sini hanya pratinjau — server menilai ulang dari database (lib/order-bulk-cancel.ts).

import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react'
import {
  BULK_CANCEL_BLOCKER_LABEL,
  MAX_BULK_CANCEL,
  bulkCancelBlocker,
} from '@/lib/order-bulk-cancel'
import type { Order } from '@/types/order'

type ResultRow =
  | { invoice: string; ok: true; order: Order; invoiceExpiry?: { attempted: boolean; ok?: boolean; needsManual?: boolean } }
  | { invoice: string; ok: false; reason: string }

type Props = {
  orders: Order[]
  onClose: () => void
  // Dipanggil dengan pesanan yang BERHASIL dibatalkan (versi terbaru dari server).
  onCancelled: (updated: Order[]) => void
}

// Modal konfirmasi pembatalan massal pesanan belum dibayar.
export default function BulkCancelModal({ orders, onClose, onCancelled }: Props) {
  const eligible = orders.filter((o) => bulkCancelBlocker(o) === null)
  const skipped = orders
    .map((o) => ({ o, blocker: bulkCancelBlocker(o) }))
    .filter((x): x is { o: Order; blocker: NonNullable<typeof x.blocker> } => x.blocker !== null)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<ResultRow[] | null>(null)

  const terlaluBanyak = eligible.length > MAX_BULK_CANCEL

  async function kirim() {
    if (busy || eligible.length === 0 || terlaluBanyak) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/oms/orders/bulk-cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoices: eligible.map((o) => o.orderId) }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; results?: ResultRow[] }
      if (!res.ok || !data.results) {
        setError(data.error ?? 'Gagal membatalkan pesanan. Coba lagi.')
        return
      }
      setResults(data.results)
      onCancelled(data.results.filter((r): r is Extract<ResultRow, { ok: true }> => r.ok).map((r) => r.order))
    } catch {
      setError('Gagal menghubungi server. Periksa koneksi lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  const berhasil = results?.filter((r) => r.ok) ?? []
  const gagal = results?.filter((r): r is Extract<ResultRow, { ok: false }> => !r.ok) ?? []
  // Tagihan yang tak berhasil ditutup — pesanannya tetap batal, tapi pembeli masih bisa membayar;
  // pembayaran seperti itu otomatis ditandai perlu refund (PR #131).
  const tagihanTerbuka = berhasil.filter(
    (r) => r.ok && r.invoiceExpiry?.attempted && r.invoiceExpiry.ok === false && r.invoiceExpiry.needsManual,
  )

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-cancel-title"
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-gray-100 px-5 py-4">
          <h3 id="bulk-cancel-title" className="text-base font-bold text-gray-900">
            {results ? 'Hasil pembatalan' : 'Batalkan pesanan terpilih'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Tutup"
            className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          {results ? (
            <>
              <p className="flex items-center gap-2 font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                {berhasil.length} pesanan dibatalkan, stok dikembalikan.
              </p>
              {tagihanTerbuka.length > 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Tagihan {tagihanTerbuka.map((r) => r.invoice).join(', ')} gagal ditutup di gateway. Bila
                  pembeli tetap membayar, pesanan otomatis ditandai perlu refund.
                </p>
              )}
              {gagal.length > 0 && (
                <div>
                  <p className="font-semibold text-gray-700">{gagal.length} dilewati:</p>
                  <ul className="mt-1 space-y-1 text-xs text-gray-600">
                    {gagal.map((r) => (
                      <li key={r.invoice}>
                        <span className="font-semibold">{r.invoice}</span> — {r.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <>
              {eligible.length > 0 ? (
                <div>
                  <p className="text-gray-700">
                    <span className="font-semibold">{eligible.length} pesanan belum dibayar</span> akan
                    dibatalkan. Stok & kuota promo dikembalikan, tagihan pembayarannya ditutup. Aksi ini
                    tidak bisa dibatalkan.
                  </p>
                  <ul className="mt-2 max-h-40 space-y-0.5 overflow-y-auto rounded-lg bg-gray-50 px-3 py-2 text-xs font-semibold text-gray-700">
                    {eligible.map((o) => (
                      <li key={o.orderId}>
                        {o.orderId} · {o.customerName}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-gray-700">Tidak ada pesanan terpilih yang bisa dibatalkan sekaligus.</p>
              )}

              {skipped.length > 0 && (
                <div>
                  <p className="font-semibold text-gray-700">{skipped.length} tidak ikut dibatalkan:</p>
                  <ul className="mt-1 space-y-1 text-xs text-gray-600">
                    {skipped.map(({ o, blocker }) => (
                      <li key={o.orderId}>
                        <span className="font-semibold">{o.orderId}</span> — {BULK_CANCEL_BLOCKER_LABEL[blocker]}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {terlaluBanyak && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Maksimal {MAX_BULK_CANCEL} pesanan sekali proses. Kurangi pilihan Anda.
                </p>
              )}
              {error && (
                <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {error}
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-100 px-5 py-4">
          {results ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              Selesai
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-40"
              >
                Kembali
              </button>
              <button
                type="button"
                onClick={kirim}
                disabled={busy || eligible.length === 0 || terlaluBanyak}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy ? 'Membatalkan…' : `Batalkan ${eligible.length} pesanan`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
