'use client'

// src/components/analytics/GoogleAnalyticsGate.tsx
// Memasang GA4 HANYA di routing e-commerce (buyer-facing), TIDAK di OMS/admin (/oms/*).
// GA4 tak boleh melacak aktivitas back-office admin. Gate ini membaca pathname di client
// dan tidak me-render script GA saat berada di area /oms.
//
// Halaman /maintenance juga dikecualikan: selama maintenance mode, halaman itu harus tampil tanpa
// memuat skrip dari domain luar, dan kunjungan ke sana bukan trafik belanja — mencatatnya hanya
// mengotori laporan GA4.
//
// Tidak me-render skrip saja TIDAK cukup: skrip yang sudah termuat di halaman toko tetap mengirim
// page_view saat admin berpindah ke /oms tanpa reload (lihat lib/ga-path-guard.ts). Karena itu
// saklar ga-disable ikut diatur di dua titik:
//   1. SAAT RENDER, bukan di useEffect — pada navigasi lewat Link, Next memanggil
//      history.pushState di fase commit SETELAH render ini, dan Enhanced Measurement GA mengirim
//      page_view tepat saat pushState itu. Efek akan terlambat satu langkah.
//   2. Pendengar `popstate` tingkat modul — tombol Kembali/Maju mengubah alamat SEBELUM React
//      render ulang. Didaftarkan saat modul ini dievaluasi (hidrasi), yaitu sebelum skrip gtag
//      (afterInteractive) memasang pendengarnya, sehingga saklar sudah benar saat gtag membacanya.

import { usePathname } from 'next/navigation'
import { GoogleAnalytics } from '@next/third-parties/google'
import { applyGaDisable, isGaExcludedPath } from '@/lib/ga-path-guard'

// Measurement ID yang sama dengan prop `gaId` dari root layout. NEXT_PUBLIC_* ditanam ke bundel
// browser saat build, jadi pendengar tingkat modul bisa membacanya tanpa menunggu render.
const GA_ID = process.env.NEXT_PUBLIC_GA_ID

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    applyGaDisable(window as unknown as Record<string, unknown>, GA_ID, window.location.pathname)
  })
}

// Render <GoogleAnalytics> kecuali di area OMS dan halaman maintenance.
export default function GoogleAnalyticsGate({ gaId }: { gaId: string }) {
  const pathname = usePathname() ?? ''
  if (typeof window !== 'undefined') {
    applyGaDisable(window as unknown as Record<string, unknown>, gaId, pathname)
  }
  // Jangan pasang tracking di back-office admin & halaman maintenance
  if (isGaExcludedPath(pathname)) return null
  return <GoogleAnalytics gaId={gaId} />
}
