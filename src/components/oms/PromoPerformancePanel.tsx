'use client'

// src/components/oms/PromoPerformancePanel.tsx
// Panel "Performa Promo" di halaman OMS Promosi (2026-10-21): berapa pesanan memakai tiap promo,
// omzetnya, biaya promonya, rata-rata belanja dibanding pesanan tanpa promo, dan pembeli baru.
// Data dari GET /api/promotions/performance; aturan hitung di lib/promo-performance.ts.
// Bentuk & periode sengaja sama dengan ComboPerformancePanel.

import { useEffect, useState } from 'react'
import { formatRupiah } from '@/lib/format'
import { PROMOTION_TYPE_LABELS, type PromotionType } from '@/types/promotion'
import type { PromoPerformanceSummary } from '@/lib/promo-performance'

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

const typeLabel = (t: string) => PROMOTION_TYPE_LABELS[t as PromotionType] ?? t

export default function PromoPerformancePanel() {
  const [periode, setPeriode] = useState<Periode>('30')
  const [data, setData] = useState<PromoPerformanceSummary | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    const qs =
      periode === 'semua' ? '' : `?dari=${tanggalWib(-(Number(periode) - 1))}&sampai=${tanggalWib(0)}`
    fetch(`/api/promotions/performance${qs}`, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<PromoPerformanceSummary>) : null))
      .then((json) => {
        if (!active) return
        if (json) setData(json)
        else setFailed(true)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [periode])

  return (
    <section className="mt-8 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-gray-900">Performa Promo</h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Hanya pesanan Lunas yang tidak dibatalkan · omzet tanpa ongkir · beda dari kolom Kuota, yang ikut
            menghitung pesanan belum dibayar
          </p>
        </div>
        <div className="inline-flex shrink-0 rounded-lg border border-gray-200 bg-white p-1">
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
        <div className="p-8 text-center text-sm text-red-600">Gagal memuat performa promo. Coba muat ulang halaman.</div>
      ) : !data ? (
        <div className="p-8 text-center text-sm text-gray-400">Memuat performa…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-px border-b border-gray-200 bg-gray-200 sm:grid-cols-3">
            <div className="bg-white px-5 py-3">
              <p className="text-xs text-gray-500">Pesanan pakai promo</p>
              <p className="text-xl font-bold text-gray-900">
                {data.pesananDenganPromo}
                <span className="ml-1 text-xs font-normal text-gray-400">
                  dari {data.pesananDenganPromo + data.pesananTanpaPromo}
                </span>
              </p>
            </div>
            <div className="bg-white px-5 py-3">
              <p className="text-xs text-gray-500">Total biaya promo</p>
              <p className="text-xl font-bold text-gray-900">{formatRupiah(data.totalBiaya)}</p>
            </div>
            <div className="col-span-2 bg-white px-5 py-3 sm:col-span-1">
              <p className="text-xs text-gray-500">Rata-rata belanja tanpa promo</p>
              <p className="text-xl font-bold text-gray-900">
                {data.rataBelanjaTanpaPromo === null ? '—' : formatRupiah(data.rataBelanjaTanpaPromo)}
              </p>
            </div>
          </div>
          {data.promos.length === 0 ? (
            <div className="p-8 text-center text-sm text-gray-400">Belum ada promo.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="px-5 py-3">Promo</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Pesanan</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Omzet pesanan</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Biaya promo</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Biaya ÷ omzet</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Rata-rata belanja</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Pembeli baru</th>
                    <th className="whitespace-nowrap px-4 py-3">Terakhir dipakai</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {data.promos.map((p) => (
                    <tr key={p.promoId} className="hover:bg-gray-50/70">
                      <td className="px-5 py-3">
                        <span className="font-medium text-gray-900">{p.name}</span>
                        <span className="mt-0.5 block text-xs text-gray-400">
                          {typeLabel(p.type)}
                          {!p.exists ? ' · sudah dihapus' : !p.isActive ? ' · nonaktif' : ''}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-gray-900">{p.pesanan}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-gray-900">{formatRupiah(p.omzet)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-gray-900">{formatRupiah(p.biaya)}</td>
                      <td className="px-4 py-3 text-right text-gray-600">
                        {p.rasioBiaya === null ? '—' : `${p.rasioBiaya.toLocaleString('id-ID')}%`}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-gray-600">
                        {p.rataBelanja === null ? '—' : formatRupiah(p.rataBelanja)}
                      </td>
                      <td className="px-4 py-3 text-right text-gray-600">{p.pembeliBaru}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-gray-600">{formatTanggal(p.terakhirDipakai)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ul className="space-y-0.5 border-t border-gray-100 px-5 py-3 text-[11px] text-gray-400">
            <li>
              Satu pesanan bisa memakai dua promo — omzetnya tercatat di keduanya, jadi omzet antar-promo jangan dijumlahkan.
            </li>
            <li>Biaya hadiah dihitung dari harga jual produk (harga modal tidak tercatat di sistem).</li>
            <li>Pembeli baru = pesanan Lunas pertama dari email tersebut.</li>
          </ul>
        </>
      )}
    </section>
  )
}
