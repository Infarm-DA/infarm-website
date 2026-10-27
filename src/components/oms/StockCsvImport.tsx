'use client'

// src/components/oms/StockCsvImport.tsx
// Tombol "Unduh template" + "Unggah CSV" di halaman Kelola Stok Gudang, beserta dialog pratinjaunya.
//
// Alurnya sengaja dua langkah, mengikuti prinsip halaman itu (angka stok terlalu mahal untuk salah):
//   1. Unggah → server menyusun PRATINJAU dari stok terkini (dryRun) — belum ada yang tersimpan.
//   2. Admin membaca rekap sebelum → sesudah, galat & peringatan per baris → "Simpan N perubahan".
// Galat sekecil apa pun mengunci tombol simpan: file diperbaiki dulu, tak ada impor setengah jalan.
// Penjagaan sebenarnya di server (POST /api/warehouses/stock/import, requireStockEditor).

import { useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, Check, Download, FileUp, Loader2, X } from 'lucide-react'
import type { ImportIssue, ImportPlan, PlannedChange } from '@/lib/stock-csv'

export default function StockCsvImport({
  canEdit,
  disabled,
  onImported,
}: {
  canEdit: boolean
  disabled: boolean
  onImported: (message: string) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [csv, setCsv] = useState('')
  const [fileName, setFileName] = useState('')
  const [plan, setPlan] = useState<ImportPlan | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  function close() {
    if (saving) return
    setPlan(null)
    setCsv('')
    setFileName('')
    setError('')
    if (fileRef.current) fileRef.current.value = ''
  }

  async function handleFile(file: File | undefined) {
    if (!file) return
    setError('')
    setLoading(true)
    try {
      const text = await file.text()
      const res = await fetch('/api/warehouses/stock/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv: text, dryRun: true }),
      })
      const data = (await res.json().catch(() => ({}))) as ImportPlan & { error?: string }
      if (!res.ok) {
        setError(data.error ?? 'Gagal membaca file.')
        setPlan(null)
        return
      }
      setCsv(text)
      setFileName(file.name)
      setPlan(data)
    } catch {
      setError('Gagal membaca file. Periksa koneksi lalu coba lagi.')
    } finally {
      setLoading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function handleSave() {
    if (!plan) return
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/warehouses/stock/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv, dryRun: false }),
      })
      const data = (await res.json().catch(() => ({}))) as Partial<ImportPlan> & {
        error?: string
        savedCount?: number
      }
      if (!res.ok) {
        setError(data.error ?? 'Gagal menyimpan stok.')
        // Galat baru dari server (mis. stok berubah di antara pratinjau & simpan) → tampilkan.
        if (data.changes && data.errors) setPlan(data as ImportPlan)
        if (typeof data.savedCount === 'number' && data.savedCount > 0) onImported('')
        return
      }
      setSaving(false)
      close()
      onImported(`${data.savedCount ?? 0} stok diperbarui dari ${fileName}.`)
    } catch {
      setError('Gagal menyimpan. Periksa koneksi lalu coba lagi.')
    } finally {
      setSaving(false)
    }
  }

  const blocked = Boolean(plan && (plan.errors.length > 0 || plan.changes.length === 0))

  return (
    <>
      <div className="flex flex-none gap-2">
        <a
          href="/api/warehouses/stock/template"
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm font-semibold text-gray-700 transition hover:border-emerald-500 hover:text-emerald-700"
          title="Berisi semua SKU & stok saat ini (kolom stok_sekarang). Isi jumlah_masuk untuk barang datang — baris yang dibiarkan kosong tidak diubah. Koreksi stok (opname, rusak) ubah langsung di tabel."
        >
          <Download className="h-4 w-4" />
          Unduh template
        </a>
        {canEdit && (
          <>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={disabled || loading}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              title={disabled ? 'Selesaikan pengeditan baris dulu' : 'Unggah template yang sudah diisi'}
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
              Unggah CSV
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
          </>
        )}
      </div>

      {/* Galat sebelum dialog terbuka (file tak terbaca, bukan CSV, dsb.) */}
      {error && !plan && (
        <div className="fixed bottom-5 left-1/2 z-50 w-[min(92vw,32rem)] -translate-x-1/2">
          <div className="flex items-start gap-3 rounded-xl bg-red-700 px-4 py-3 text-sm text-white shadow-lg">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none" />
            <p className="min-w-0 flex-1">{error}</p>
            <button type="button" onClick={() => setError('')} aria-label="Tutup" className="flex-none text-white/70 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {plan && (
        <>
          <div className="fixed inset-0 z-40 bg-black/40" onClick={close} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="impor-stok-judul"
              className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl bg-white shadow-xl"
            >
              <div className="flex items-start justify-between gap-3 border-b border-gray-100 p-5">
                <div className="min-w-0">
                  <h2 id="impor-stok-judul" className="text-base font-bold text-gray-900">
                    Pratinjau impor stok
                  </h2>
                  <p className="mt-0.5 truncate text-sm text-gray-500">{fileName} — belum ada yang disimpan</p>
                </div>
                <button
                  type="button"
                  onClick={close}
                  disabled={saving}
                  aria-label="Tutup"
                  className="rounded-lg p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600 disabled:opacity-40"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
                <div className="flex flex-wrap gap-2 text-xs font-semibold">
                  <Chip className="bg-emerald-50 text-emerald-700">{plan.changes.length} perubahan</Chip>
                  {plan.errors.length > 0 && <Chip className="bg-red-50 text-red-700">{plan.errors.length} galat</Chip>}
                  {plan.warnings.length > 0 && (
                    <Chip className="bg-amber-50 text-amber-700">{plan.warnings.length} peringatan</Chip>
                  )}
                  <Chip className="bg-gray-100 text-gray-600">{plan.unchanged} tidak berubah</Chip>
                  <Chip className="bg-gray-100 text-gray-600">{plan.skipped} baris kosong dilewati</Chip>
                </div>

                {error && (
                  <p className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 flex-none" />
                    {error}
                  </p>
                )}

                <IssueList
                  issues={plan.errors}
                  tone="error"
                  title="Galat — perbaiki di file lalu unggah ulang"
                />
                <IssueList issues={plan.warnings} tone="warning" title="Peringatan — tetap bisa disimpan" />

                {plan.changes.length > 0 && <ChangeTable changes={plan.changes} />}
              </div>

              <div className="flex flex-col gap-3 border-t border-gray-100 p-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-gray-500">
                  Jumlah masuk ditambahkan ke stok saat disimpan, jadi pesanan yang masuk di sela waktu
                  tidak tertimpa. Semua perubahan tercatat di Riwayat Mutasi.
                </p>
                <div className="flex flex-none justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={saving || loading}
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-40"
                  >
                    Pilih file lain
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={saving || blocked}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    Simpan {plan.changes.length} perubahan
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  )
}

function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={`rounded-full px-2.5 py-1 ${className}`}>{children}</span>
}

function IssueList({ issues, tone, title }: { issues: ImportIssue[]; tone: 'error' | 'warning'; title: string }) {
  if (issues.length === 0) return null
  const styles =
    tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-800'
  const Icon = tone === 'error' ? AlertCircle : AlertTriangle
  return (
    <div className={`rounded-xl border px-3 py-2.5 text-sm ${styles}`}>
      <p className="flex items-center gap-1.5 font-semibold">
        <Icon className="h-4 w-4" />
        {title}
      </p>
      <ul className="mt-1.5 max-h-40 space-y-0.5 overflow-y-auto text-xs">
        {issues.map((issue, i) => (
          <li key={`${issue.line}-${i}`}>
            <span className="font-semibold">Baris {issue.line}:</span> {issue.message}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ChangeTable({ changes }: { changes: PlannedChange[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
          <tr>
            <th className="px-3 py-2 font-semibold">Produk</th>
            <th className="px-3 py-2 font-semibold">Gudang</th>
            <th className="px-3 py-2 font-semibold">Isian</th>
            <th className="px-3 py-2 text-right font-semibold">Stok</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {changes.map((c) => {
            const delta = c.stokAfter - c.stokBefore
            return (
              <tr key={`${c.line}`}>
                <td className="px-3 py-2">
                  <p className="font-medium text-gray-800">
                    {c.productName}
                    {c.variantName && <span className="text-gray-500"> · {c.variantName}</span>}
                  </p>
                  <p className="font-mono text-xs text-gray-400">{c.sku}</p>
                </td>
                <td className="px-3 py-2 text-gray-700">{c.warehouseName}</td>
                <td className="px-3 py-2 text-gray-600">
                  {c.mode === 'masuk' ? `Masuk +${c.value}` : `Stok akhir ${c.value}`}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                  <span className="text-gray-400 line-through">{c.stokBefore}</span>{' '}
                  <span className="font-bold text-gray-900">{c.stokAfter}</span>{' '}
                  <span className={`text-xs font-semibold ${delta > 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {delta > 0 ? `+${delta}` : delta}
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
