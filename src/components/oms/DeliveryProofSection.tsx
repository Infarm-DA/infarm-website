// src/components/oms/DeliveryProofSection.tsx
// Bagian "Bukti Pengiriman" di modal Detail Pesanan OMS: foto/video kurir dari Mengantar.
// Dimuat SAAT modal dibuka (bukan saat daftar Pesanan dimuat), hanya untuk pesanan yang sudah
// diterima. Data dari GET /api/oms/orders/delivery-proof — khusus peran admin.
'use client'

import { useEffect, useState } from 'react'
import { Camera, ExternalLink, Loader2, Lock, Video } from 'lucide-react'
import type { DeliveryProofItem } from '@/lib/delivery-proof'

type ProofResponse =
  | { status: 'available'; items: DeliveryProofItem[] }
  | { status: 'none' | 'not-delivered' | 'admin-only' | 'unavailable' }

// "2026-12-02T03:31:09.000Z" → "2 Des 2026, 10.31" (WIB). Format lain ditampilkan apa adanya.
function formatProofDate(raw?: string): string {
  if (!raw) return ''
  const d = new Date(raw)
  if (Number.isNaN(d.getTime()) || !raw.includes('T')) return raw
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  }).format(d)
}

// Bukti pengiriman satu pesanan. Tak merender apa pun untuk pesanan yang belum diterima.
export default function DeliveryProofSection({ invoice, delivered }: { invoice: string; delivered: boolean }) {
  const [data, setData] = useState<ProofResponse | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!delivered) return
    const controller = new AbortController()
    fetch(`/api/oms/orders/delivery-proof?invoice=${encodeURIComponent(invoice)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        setData((await res.json()) as ProofResponse)
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('[delivery-proof]', err)
          setFailed(true)
        }
      })
    return () => controller.abort()
  }, [invoice, delivered])

  if (!delivered) return null

  let body: React.ReactNode
  if (failed || data?.status === 'unavailable') {
    body = <p className="text-sm text-gray-500">Bukti pengiriman tak bisa dimuat dari Mengantar. Coba buka lagi nanti.</p>
  } else if (!data) {
    body = (
      <p className="flex items-center gap-2 text-sm text-gray-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Memuat bukti pengiriman…
      </p>
    )
  } else if (data.status === 'admin-only') {
    body = (
      <p className="flex items-center gap-2 text-sm text-gray-500">
        <Lock className="h-4 w-4" /> Bukti pengiriman tersedia — khusus akun admin.
      </p>
    )
  } else if (data.status !== 'available') {
    body = <p className="text-sm text-gray-500">Bukti pengiriman belum tersedia dari kurir.</p>
  } else {
    body = (
      <ul className="space-y-3">
        {data.items.map((item) => (
          <li key={item.url} className="flex gap-3">
            {item.kind === 'photo' ? (
              // Foto dilayani langsung dari server kurir (tautan bertanda tangan, kedaluwarsa) —
              // tak disimpan di Storage kita. <img> biasa: next/image butuh daftar host remote.
              <a href={item.url} target="_blank" rel="noopener noreferrer" className="shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.url}
                  alt="Foto bukti pengiriman"
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="h-28 w-20 rounded-lg border border-gray-200 object-cover"
                />
              </a>
            ) : (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-28 w-20 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-gray-500"
                aria-label="Buka video bukti pengiriman"
              >
                <Video className="h-6 w-6" />
              </a>
            )}
            <div className="min-w-0 text-sm">
              <p className="font-medium text-gray-900">
                {item.kind === 'photo' ? 'Foto' : 'Video'} {item.status ? `· ${item.status}` : ''}
              </p>
              {item.date && <p className="text-xs text-gray-500">{formatProofDate(item.date)}</p>}
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"
              >
                Buka ukuran penuh <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className="mt-5">
      <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900">
        <Camera className="h-4 w-4 text-gray-400" /> Bukti Pengiriman
      </h4>
      <div className="rounded-lg border border-gray-200 px-3 py-3">{body}</div>
    </div>
  )
}
