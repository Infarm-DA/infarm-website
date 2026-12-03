'use client'

// src/components/oms/NumberedPagination.tsx
// Pager bernomor OMS (‹ 1 2 3 … ›) — tampilannya sama dengan footer halaman Pesanan.
//
// Halaman Produk bisa tumbuh ke ratusan produk (impor massal 23 Okt 2026: 96 produk, batch
// berikutnya 200+), jadi menampilkan SEMUA nomor akan memanjang ke luar layar. Di atas
// MAX_FULL halaman, nomor dipadatkan: halaman pertama, terakhir, dan tetangga halaman aktif,
// dengan "…" di sela-selanya (pageItems di bawah, teruji unit).

import { ChevronLeft, ChevronRight } from 'lucide-react'

const MAX_FULL = 9 // ≤ 9 halaman → semua nomor tampil, persis seperti halaman Pesanan

export type PageItem = number | 'gap'

// Daftar tombol untuk `current` dari `total` halaman. MURNI supaya bisa diuji tanpa React.
export function pageItems(current: number, total: number): PageItem[] {
  if (total <= MAX_FULL) return Array.from({ length: total }, (_, i) => i + 1)
  const keep = new Set([1, total, current - 1, current, current + 1])
  // Di dekat ujung, tampilkan beberapa nomor sekaligus supaya jumlah tombol tetap stabil.
  if (current <= 4) [2, 3, 4, 5].forEach((p) => keep.add(p))
  if (current >= total - 3) [total - 4, total - 3, total - 2, total - 1].forEach((p) => keep.add(p))
  const pages = [...keep].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b)
  const out: PageItem[] = []
  for (const p of pages) {
    const prev = out[out.length - 1]
    if (typeof prev === 'number' && p - prev > 1) out.push('gap')
    out.push(p)
  }
  return out
}

export default function NumberedPagination({
  page,
  totalPages,
  onChange,
}: {
  page: number
  totalPages: number
  onChange: (page: number) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <PagerButton disabled={page <= 1} onClick={() => onChange(Math.max(1, page - 1))} aria-label="Halaman sebelumnya">
        <ChevronLeft className="h-4 w-4" />
      </PagerButton>
      {pageItems(page, totalPages).map((p, i) =>
        p === 'gap' ? (
          <span key={`gap-${i}`} className="flex h-9 w-6 items-center justify-center text-sm text-gray-400">
            …
          </span>
        ) : (
          <button
            key={p}
            type="button"
            onClick={() => onChange(p)}
            aria-current={p === page ? 'page' : undefined}
            className={`flex h-9 w-9 items-center justify-center rounded-lg text-sm font-semibold transition ${
              p === page ? 'bg-emerald-700 text-white' : 'border border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
          >
            {p}
          </button>
        ),
      )}
      <PagerButton
        disabled={page >= totalPages}
        onClick={() => onChange(Math.min(totalPages, page + 1))}
        aria-label="Halaman berikutnya"
      >
        <ChevronRight className="h-4 w-4" />
      </PagerButton>
    </div>
  )
}

function PagerButton({ children, disabled, onClick, ...rest }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 text-gray-500 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
      {...rest}
    >
      {children}
    </button>
  )
}
