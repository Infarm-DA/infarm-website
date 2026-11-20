'use client'

// src/components/oms/EnvironmentBadge.tsx
// Label kuning kecil di header OMS: "PREVIEW · Midtrans SANDBOX · Mengantar SANDBOX". Tampil selama
// ADA layanan yang belum produksi sungguhan (termasuk deployment production yang masih memakai kunci
// sandbox), dan hilang sendiri setelah ketiganya production. Klik → tab Pengaturan → Koneksi.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { FlaskConical } from 'lucide-react'
import {
  DEPLOYMENT_LABEL,
  MODE_LABEL,
  PROVIDER_LABEL,
  loadServiceEnvironment,
  type ServiceEnvironmentView,
} from '@/lib/service-environment-client'

export default function EnvironmentBadge() {
  const [env, setEnv] = useState<ServiceEnvironmentView | null>(null)

  useEffect(() => {
    let active = true
    loadServiceEnvironment().then((data) => {
      if (active) setEnv(data)
    })
    return () => {
      active = false
    }
  }, [])

  if (!env?.showBanner) return null

  const text = [
    DEPLOYMENT_LABEL[env.deployment],
    `${PROVIDER_LABEL[env.payment.provider]} ${MODE_LABEL[env.payment.mode]}`,
    `Mengantar ${MODE_LABEL[env.courier.mode]}`,
  ].join(' · ')

  return (
    <Link
      href="/oms/dashboard/pengaturan?tab=koneksi"
      title="Lingkungan layanan deployment ini — klik untuk rincian"
      className="flex flex-none items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold tracking-wide text-amber-800 transition hover:bg-amber-100"
    >
      <FlaskConical className="h-3.5 w-3.5" aria-hidden />
      {/* Layar sempit: cukup kata pertama supaya kolom pencarian tetap lega */}
      <span className="hidden xl:inline">{text}</span>
      <span className="xl:hidden">{env.deployment === 'production' ? 'SANDBOX' : DEPLOYMENT_LABEL[env.deployment]}</span>
    </Link>
  )
}
