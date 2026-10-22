'use client'

// src/components/payment/PaymentStatusWatcher.tsx
// Memperbarui halaman status pesanan (/checkout/success) sendiri sampai status Lunas tercatat.
//
// ── Kenapa perlu ──
// Midtrans memulangkan pembeli ke halaman ini SEGERA setelah membayar, sementara kabar lunasnya
// (webhook) tiba lewat jalur terpisah beberapa detik kemudian. Halaman yang dibaca di sela itu
// menampilkan "Selesaikan Pembayaran" + tombol Bayar Sekarang kepada pembeli yang BARU SAJA
// membayar — terbukti pada DANA (INV-20261022-YY8C153D, 22 Okt 2026): baru Lunas setelah refresh.
//
// ── Cara kerja ──
// router.refresh() menjalankan ulang server component halaman — status tetap dibaca dari
// Supabase, tak ada endpoint baru dan parameter URL tak pernah dipercaya. Begitu Lunas/Dibatalkan,
// halaman berhenti merender komponen ini dan pengecekan berhenti dengan sendirinya. Jumlah
// percobaan dibatasi supaya tab yang ditinggal terbuka tak terus membaca database.
//
//   confirming = true  → Midtrans bilang sudah dibayar (settlement/capture di URL): tampilkan
//                        "sedang dikonfirmasi", cek tiap 3 detik.
//   confirming = false → pesanan menunggu biasa: diam-diam cek tiap 6 detik (pembeli yang
//                        membayar QRIS dari HP sambil membiarkan halaman ini terbuka).

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'

const CONFIRM_INTERVAL_MS = 3_000
const QUIET_INTERVAL_MS = 6_000
const MAX_TRIES = 40 // ±2 menit (confirming) / ±4 menit (diam-diam)

export default function PaymentStatusWatcher({ confirming }: { confirming: boolean }) {
  const router = useRouter()
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    let tries = 0
    const id = setInterval(
      () => {
        tries += 1
        if (tries > MAX_TRIES) {
          clearInterval(id)
          setTimedOut(true)
          return
        }
        router.refresh()
      },
      confirming ? CONFIRM_INTERVAL_MS : QUIET_INTERVAL_MS,
    )
    return () => clearInterval(id)
  }, [router, confirming])

  if (!confirming) return null

  return (
    <div className="mt-6 rounded-2xl border border-sky-200 bg-sky-50 p-5" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-sky-900">
        <Loader2 className="h-4 w-4 animate-spin" />
        <p className="text-sm font-semibold">Pembayaran sedang dikonfirmasi</p>
      </div>
      <p className="mt-1 text-sm leading-relaxed text-sky-800">
        {timedOut
          ? 'Konfirmasi butuh waktu lebih lama dari biasanya. Muat ulang halaman ini beberapa saat lagi — jangan bayar ulang. Bila setelah 15 menit belum berubah, hubungi CS kami.'
          : 'Biasanya hanya beberapa detik. Halaman ini berganti otomatis begitu pembayaran tercatat — tidak perlu bayar ulang.'}
      </p>
    </div>
  )
}
