'use client'

// src/app/oms/dashboard/pengaturan/page.tsx
// Halaman Pengaturan Toko OMS — empat section lewat tab horizontal (pola sama GudangTabs):
//   1. Profil Toko        → store_settings.store_name / store_description
//   2. Threshold Stok     → store_settings.low_stock_percent (ambang "stok menipis", % per gudang)
//   3. Minimum Belanja    → store_settings.min_order_amount
//   4. Hari Libur         → store_settings.pickup_holidays (gudang tutup, kurir tak dijadwalkan)
//   5. Jam Penjemputan    → store_settings.pickup_schedule (jam jemput & batas pesanan, rutin dan
//                           khusus per tanggal, untuk semua ekspedisi atau per ekspedisi)
//   6. Koneksi            → BACA SAJA: pembayaran & kurir tersambung ke sandbox/production
//                           (GET /api/oms/environment, dari env Vercel). Bisa dibuka langsung
//                           lewat ?tab=koneksi — tautan label kuning di header OMS.
//                           (?tab= berlaku untuk semua tab: profil|stok|minimum|libur|jam|koneksi)
//
// AKSES: halaman ini terbuka untuk sesi OMS apa pun perannya (staff perlu melihat aturan yang
// berlaku), tapi TOMBOL SIMPAN hanya untuk peran 'admin'. Penyembunyian tombol BUKAN penjagaan —
// setiap endpoint tulis memanggil requireAdminRole() sendiri dan membalas 403 untuk 'staff'.
//
// Operasi data via API Route (bukan server action) sesuai aturan CLAUDE.md.

import { use, useEffect, useState } from 'react'
import { CalendarOff, CheckCircle2, Clock, Lock, PlugZap, Store, TriangleAlert, Wallet } from 'lucide-react'
import OmsHeader from '@/components/oms/OmsHeader'
import { ProfilTokoSection } from '@/components/oms/pengaturan/ProfilTokoSection'
import { ThresholdStokSection } from '@/components/oms/pengaturan/ThresholdStokSection'
import { MinimumBelanjaSection } from '@/components/oms/pengaturan/MinimumBelanjaSection'
import { HariLiburSection } from '@/components/oms/pengaturan/HariLiburSection'
import { JamPenjemputanSection } from '@/components/oms/pengaturan/JamPenjemputanSection'
import { KoneksiSection } from '@/components/oms/pengaturan/KoneksiSection'

type TabKey = 'profil' | 'stok' | 'minimum' | 'libur' | 'jam' | 'koneksi'

const TABS: { key: TabKey; label: string; icon: typeof Store }[] = [
  { key: 'profil', label: 'Profil Toko', icon: Store },
  { key: 'stok', label: 'Threshold Stok', icon: TriangleAlert },
  { key: 'minimum', label: 'Minimum Belanja', icon: Wallet },
  { key: 'libur', label: 'Hari Libur', icon: CalendarOff },
  { key: 'jam', label: 'Jam Penjemputan', icon: Clock },
  { key: 'koneksi', label: 'Koneksi', icon: PlugZap },
]

// Tab awal dari ?tab= (mis. tautan label lingkungan di header → ?tab=koneksi); nilai lain → Profil.
function initialTab(raw: string | string[] | undefined): TabKey {
  const wanted = Array.isArray(raw) ? raw[0] : raw
  return TABS.find((t) => t.key === wanted)?.key ?? 'profil'
}

export default function PengaturanPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const [tab, setTab] = useState<TabKey>(initialTab(use(searchParams).tab))
  const [canEdit, setCanEdit] = useState(false)
  const [roleLoaded, setRoleLoaded] = useState(false)
  const [toast, setToast] = useState('')

  // Peran admin → menentukan tombol Simpan tampil atau tidak
  useEffect(() => {
    let active = true
    fetch('/api/oms/me', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { canEdit?: boolean } | null) => {
        if (!active) return
        setCanEdit(Boolean(data?.canEdit))
        setRoleLoaded(true)
      })
      .catch(() => {
        if (active) setRoleLoaded(true)
      })
    return () => {
      active = false
    }
  }, [])

  // Auto-sembunyikan toast
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 3000)
    return () => clearTimeout(t)
  }, [toast])

  return (
    <>
      <OmsHeader title="Pengaturan" />

      <div className="px-4 py-6 sm:px-6 lg:px-8">
        {/* === Tab horizontal === */}
        <div className="mb-5 flex gap-1 overflow-x-auto border-b border-gray-200">
          {TABS.map(({ key, label, icon: Icon }) => {
            const active = tab === key
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-none items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
                  active
                    ? 'border-brand-primary text-brand-primary'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {label}
              </button>
            )
          })}
        </div>

        {/* Peringatan peran — muncul hanya untuk staff, setelah peran diketahui */}
        {roleLoaded && !canEdit && (
          <div className="mb-5 flex max-w-2xl gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>
              Akun Anda berperan <strong>Staf Operasional</strong> — pengaturan bisa dilihat tapi
              tidak bisa diubah. Hubungi admin utama untuk perubahan.
            </p>
          </div>
        )}

        {tab === 'profil' && <ProfilTokoSection canEdit={canEdit} onSaved={setToast} />}
        {tab === 'stok' && <ThresholdStokSection canEdit={canEdit} onSaved={setToast} />}
        {tab === 'minimum' && <MinimumBelanjaSection canEdit={canEdit} onSaved={setToast} />}
        {tab === 'libur' && <HariLiburSection canEdit={canEdit} onSaved={setToast} />}
        {tab === 'jam' && <JamPenjemputanSection canEdit={canEdit} onSaved={setToast} />}
        {tab === 'koneksi' && <KoneksiSection />}
      </div>

      {/* Toast sukses */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-gray-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden />
          {toast}
        </div>
      )}
    </>
  )
}
