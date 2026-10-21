'use client'

// src/components/oms/ComboPerformancePanel.tsx
// Panel "Performa Paket" di halaman OMS Paket & Combo (permintaan tim sales 2026-10-21): paket
// mana yang laku, omzetnya, dan produk mana yang terjual lewat paket vs dibeli satuan.
// Data dari GET /api/combos/performance; aturan hitung di lib/combo-performance.ts.

import { Fragment, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { formatRupiah } from '@/lib/format'
import type { ComboPerformance } from '@/lib/combo-performance'

type Periode = '7' | '30' | '90' | 'semua'

const PERIODE: { key: Periode; label: string }[] = [
  { key: '7', label: '7 hari' },
  { key: '30', label: '30 hari' },
  { key: '90', label: '90 hari' },
  { key: 'semua', label: 'Semua' },
]

// Tanggal YYYY-MM-DD (WIB), digeser n hari dari hari ini.
function tanggalWib(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })
}

function formatTanggal(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' })
}

export default function ComboPerformancePanel() {
  const [periode, setPeriode] = useState<Periode>('30')
  const [data, setData] = useState<ComboPerformance[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const qs =
      periode === 'semua' ? '' : `?dari=${tanggalWib(-(Number(periode) - 1))}&sampai=${tanggalWib(0)}`
    fetch(`/api/combos/performance${qs}`, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<{ performance: ComboPerformance[] }>) : null))
      .then((json) => {
        if (!active) return
        if (json) setData(json.performance)
        else setFailed(true)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [periode])

  const totalPaket = data?.reduce((s, p) => s + p.paketTerjual, 0) ?? 0
  const totalOmzet = data?.reduce((s, p) => s + p.omzet, 0) ?? 0

  return (
    <section className="mt-8 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-gray-900">Performa Paket</h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Hanya pesanan Lunas yang tidak dibatalkan · dihitung per jumlah paket · omzet tanpa ongkir
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1">
          {PERIODE.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => {
                if (p.key === periode) return
                // Kosongkan angka lama supaya periode baru tak tampil dengan data periode sebelumnya.
                setData(null)
                setFailed(false)
                setPeriode(p.key)
              }}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                periode === p.key ? 'bg-emerald-600 text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {failed ? (
        <div className="p-8 text-center text-sm text-red-600">Gagal memuat performa paket. Coba muat ulang halaman.</div>
      ) : !data ? (
        <div className="p-8 text-center text-sm text-gray-400">Memuat performa…</div>
      ) : data.length === 0 ? (
        <div className="p-8 text-center text-sm text-gray-400">Belum ada paket.</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-px border-b border-gray-200 bg-gray-200">
            <div className="bg-white px-5 py-3">
              <p className="text-xs text-gray-500">Paket terjual</p>
              <p className="text-xl font-bold text-gray-900">{totalPaket}</p>
            </div>
            <div className="bg-white px-5 py-3">
              <p className="text-xs text-gray-500">Omzet paket</p>
              <p className="text-xl font-bold text-gray-900">{formatRupiah(totalOmzet)}</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-5 py-3">Paket</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">Paket terjual</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">Pesanan</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">Omzet</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right">Porsi omzet</th>
                  <th className="whitespace-nowrap px-4 py-3">Terakhir terjual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.map((p) => {
                  const isOpen = open === p.comboId
                  return (
                    <Fragment key={p.comboId}>
                      <tr className="cursor-pointer hover:bg-gray-50/70" onClick={() => setOpen(isOpen ? null : p.comboId)}>
                        <td className="px-5 py-3">
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            className="flex items-center gap-1.5 text-left font-medium text-gray-900"
                          >
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                            ) : (
                              <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
                            )}
                            {p.name}
                          </button>
                          {!p.exists ? (
                            <span className="ml-6 text-xs text-gray-400">sudah dihapus</span>
                          ) : !p.isActive ? (
                            <span className="ml-6 text-xs text-gray-400">nonaktif</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-gray-900">{p.paketTerjual}</td>
                        <td className="px-4 py-3 text-right text-gray-600">{p.pesanan}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right text-gray-900">{formatRupiah(p.omzet)}</td>
                        <td className="px-4 py-3 text-right text-gray-600">
                          {totalOmzet > 0 ? `${Math.round((p.omzet / totalOmzet) * 100)}%` : '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">{formatTanggal(p.terakhirTerjual)}</td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-gray-50/60">
                          <td colSpan={6} className="px-5 pb-4 pt-1">
                            <table className="w-full text-left text-xs">
                              <thead className="text-gray-500">
                                <tr>
                                  <th className="py-2 pl-6 font-semibold">Produk di paket</th>
                                  <th className="py-2 text-right font-semibold">Terjual lewat paket</th>
                                  <th className="py-2 text-right font-semibold">Terjual satuan</th>
                                  <th className="py-2 pr-1 text-right font-semibold">Porsi lewat paket</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-200/70 text-gray-700">
                                {p.produk.map((pr) => (
                                  <tr key={pr.productId}>
                                    <td className="py-2 pl-6">{pr.name}</td>
                                    <td className="py-2 text-right">{pr.viaCombo}</td>
                                    <td className="py-2 text-right">{pr.satuan}</td>
                                    <td className="py-2 pr-1 text-right">
                                      {pr.viaCombo + pr.satuan > 0 ? `${pr.porsiCombo}%` : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <p className="mt-2 pl-6 text-[11px] text-gray-400">
                              &ldquo;Terjual satuan&rdquo; = dibeli di luar paket mana pun (hadiah promo tidak dihitung).
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
