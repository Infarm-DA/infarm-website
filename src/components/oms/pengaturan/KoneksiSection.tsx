'use client'

// src/components/oms/pengaturan/KoneksiSection.tsx
// Seksi Koneksi (baca saja): deployment ini tersambung ke SANDBOX atau PRODUCTION untuk pembayaran
// dan kurir, plus daftar metode bayar yang benar-benar dikirim ke gateway. Isi kunci tak pernah
// ditampilkan. Diubah lewat env Vercel + redeploy, bukan di sini.

import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import {
  DEPLOYMENT_LABEL,
  MODE_LABEL,
  PROVIDER_LABEL,
  loadServiceEnvironment,
  type ServiceEnvironmentView,
  type ServiceMode,
} from '@/lib/service-environment-client'
import { SettingCard } from './SettingCard'

// Warna lencana per status. Hijau = produksi sungguhan; kuning = uji; merah = perlu tindakan.
function modeClass(mode: ServiceMode | 'production-deploy' | 'other-deploy'): string {
  if (mode === 'production' || mode === 'production-deploy') return 'bg-emerald-50 text-emerald-800 border-emerald-200'
  if (mode === 'sandbox' || mode === 'other-deploy') return 'bg-amber-50 text-amber-800 border-amber-200'
  return 'bg-red-50 text-red-700 border-red-200'
}

function Badge({ text, tone }: { text: string; tone: string }) {
  return <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold tracking-wide ${tone}`}>{text}</span>
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-t border-gray-100 py-3 first:border-t-0 sm:flex-row sm:items-start sm:gap-4">
      <dt className="w-44 flex-none text-sm text-gray-500">{label}</dt>
      <dd className="flex flex-1 flex-wrap items-center gap-2 text-sm text-gray-900">{children}</dd>
    </div>
  )
}

// Penjelasan singkat per status yang butuh perhatian.
const MODE_NOTE: Partial<Record<ServiceMode, string>> = {
  'belum-diatur': 'Kunci belum diisi di env Vercel — tagihan/booking akan gagal.',
  diblokir:
    'Diset ke PRODUCTION padahal deployment ini bukan production — panggilan ditolak demi keamanan uang.',
  lain: 'Host tak dikenal. Isi MENGANTAR_BASE_URL dengan sandbox.mengantar.com atau app.mengantar.com.',
}

export function KoneksiSection() {
  const [env, setEnv] = useState<ServiceEnvironmentView | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    loadServiceEnvironment().then((data) => {
      if (!active) return
      setEnv(data)
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <SettingCard
      title="Koneksi Layanan"
      description="Lingkungan pembayaran dan kurir yang dipakai deployment ini. Hanya informasi — diubah lewat environment variable Vercel lalu redeploy."
    >
      {loading ? (
        <p className="mt-4 text-sm text-gray-400">Memuat…</p>
      ) : !env ? (
        <p className="mt-4 text-sm text-red-600">Gagal memuat status koneksi.</p>
      ) : (
        <dl className="mt-4">
          <Row label="Deployment">
            <Badge
              text={DEPLOYMENT_LABEL[env.deployment]}
              tone={modeClass(env.deployment === 'production' ? 'production-deploy' : 'other-deploy')}
            />
          </Row>

          <Row label="Pembayaran">
            <span className="font-semibold">{PROVIDER_LABEL[env.payment.provider]}</span>
            <Badge text={MODE_LABEL[env.payment.mode]} tone={modeClass(env.payment.mode)} />
            {MODE_NOTE[env.payment.mode] && (
              <span className="w-full text-xs text-red-600">{MODE_NOTE[env.payment.mode]}</span>
            )}
          </Row>

          <Row label="Metode bayar dikirim">
            {env.payment.methods === null ? (
              <span className="text-gray-500">
                Semua metode yang aktif di akun {PROVIDER_LABEL[env.payment.provider]} (daftar env kosong)
              </span>
            ) : (
              <>
                {env.payment.methods.map((m) => (
                  <span
                    key={m.code}
                    title={m.code}
                    className={`rounded-md border px-2 py-0.5 text-xs ${
                      m.agreed ? 'border-gray-200 bg-gray-50 text-gray-700' : 'border-red-200 bg-red-50 font-semibold text-red-700'
                    }`}
                  >
                    {m.label}
                  </span>
                ))}
                {env.payment.methods.some((m) => !m.agreed) && (
                  <span className="flex w-full items-center gap-1 text-xs text-red-600">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                    Metode bertanda merah di luar kesepakatan (QRIS, GoPay, ShopeePay, OVO, DANA, VA).
                  </span>
                )}
              </>
            )}
          </Row>

          <Row label="Kurir (Mengantar)">
            <Badge text={MODE_LABEL[env.courier.mode]} tone={modeClass(env.courier.mode)} />
            <span className="text-xs text-gray-500">
              {env.courier.host}
              {env.courier.hostFromDefault && ' (bawaan — MENGANTAR_BASE_URL kosong)'}
            </span>
            {!env.courier.apiKeySet && (
              <span className="w-full text-xs text-red-600">MENGANTAR_API_KEY kosong — booking kurir akan gagal.</span>
            )}
            {MODE_NOTE[env.courier.mode] && (
              <span className="w-full text-xs text-red-600">{MODE_NOTE[env.courier.mode]}</span>
            )}
          </Row>
        </dl>
      )}
    </SettingCard>
  )
}
