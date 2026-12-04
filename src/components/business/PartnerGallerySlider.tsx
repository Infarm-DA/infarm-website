// src/components/business/PartnerGallerySlider.tsx
// Slider "Cerita Mitra" model coverflow (slide tengah besar, kiri-kanan miring & meredup) untuk
// halaman Business & Partnership. Mendukung foto dan video pendek.
//
// Hemat data: video HANYA dirender (dan diunduh) untuk slide aktif saat section terlihat di layar;
// slide lain cukup menampilkan poster. Jadi membuka halaman tak mengunduh video sama sekali.

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { ChevronLeft, ChevronRight, Play, Quote } from 'lucide-react'
import type { PartnerGalleryItem } from '@/lib/data/partner-gallery'

// === Posisi coverflow ===

// Jarak melingkar slide i dari slide aktif, dalam rentang [-n/2, n/2] — slide terakhir berada
// di KIRI slide pertama, sehingga geser tak pernah "mentok".
function circularOffset(i: number, active: number, n: number): number {
  let d = (i - active) % n
  if (d > n / 2) d -= n
  if (d < -n / 2) d += n
  return d
}

// Transform tiap slide berdasarkan jaraknya dari tengah
function slideStyle(d: number): React.CSSProperties {
  const abs = Math.abs(d)
  const sign = Math.sign(d)
  if (abs === 0) return { transform: 'translateX(-50%) scale(1)', zIndex: 30, opacity: 1 }
  if (abs === 1)
    return {
      transform: `translateX(calc(-50% + ${sign * 62}%)) scale(0.8) rotateY(${-sign * 28}deg)`,
      zIndex: 20,
      opacity: 0.6,
    }
  if (abs === 2)
    return {
      transform: `translateX(calc(-50% + ${sign * 108}%)) scale(0.64) rotateY(${-sign * 35}deg)`,
      zIndex: 10,
      opacity: 0.25,
    }
  return { transform: `translateX(calc(-50% + ${sign * 130}%)) scale(0.5)`, zIndex: 0, opacity: 0 }
}

// Gambar yang mewakili slide (poster untuk video) — dipakai juga sebagai latar buram
function coverOf(item: PartnerGalleryItem): string {
  return item.type === 'video' ? item.poster : item.src
}

// === Komponen ===

// Menampilkan slider testimoni & dokumentasi mitra.
export default function PartnerGallerySlider({ items }: { items: PartnerGalleryItem[] }) {
  const [active, setActive] = useState(0)
  const [inView, setInView] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const dragStartX = useRef<number | null>(null)
  const n = items.length

  const go = useCallback((next: number) => setActive(((next % n) + n) % n), [n])

  // Video hanya boleh diputar/diunduh saat section terlihat
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.35 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  if (n === 0) return null
  const current = items[active]

  return (
    <div
      ref={rootRef}
      className="relative isolate overflow-hidden rounded-3xl bg-brand-dark px-2 py-10 sm:py-14"
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') go(active - 1)
        if (e.key === 'ArrowRight') go(active + 1)
      }}
      // Geser jari/mouse: selisih > 40px dianggap swipe
      onPointerDown={(e) => {
        dragStartX.current = e.clientX
      }}
      onPointerUp={(e) => {
        if (dragStartX.current === null) return
        const dx = e.clientX - dragStartX.current
        dragStartX.current = null
        if (Math.abs(dx) > 40) go(active + (dx < 0 ? 1 : -1))
      }}
      role="region"
      aria-roledescription="carousel"
      aria-label="Cerita mitra infarm"
      tabIndex={0}
    >
      {/* Latar: foto slide aktif diburamkan */}
      <div aria-hidden className="absolute inset-0 -z-10">
        <Image
          key={coverOf(current)}
          src={coverOf(current)}
          alt=""
          fill
          sizes="100vw"
          className="scale-110 object-cover opacity-40 blur-2xl"
        />
        <div className="absolute inset-0 bg-black/40" />
      </div>

      {/* Panggung coverflow */}
      <div className="relative mx-auto h-[380px] max-w-5xl select-none [perspective:1200px] sm:h-[460px]">
        {items.map((item, i) => {
          const d = circularOffset(i, active, n)
          const isActive = d === 0
          const showVideo = item.type === 'video' && isActive && inView
          return (
            <div
              key={`${item.src}-${i}`}
              className="absolute top-0 left-1/2 aspect-[3/4] h-full overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/10 transition-all duration-500 ease-out motion-reduce:transition-none"
              style={slideStyle(d)}
              aria-hidden={!isActive}
              onClick={() => !isActive && go(i)}
            >
              {showVideo ? (
                <video
                  src={item.src}
                  poster={item.poster}
                  className="h-full w-full object-cover"
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="metadata"
                />
              ) : (
                <Image
                  src={coverOf(item)}
                  alt={isActive ? item.title : ''}
                  fill
                  sizes="(min-width: 640px) 345px, 285px"
                  className="object-cover"
                  draggable={false}
                />
              )}

              {/* Penanda video pada slide yang belum diputar */}
              {item.type === 'video' && !showVideo && (
                <span className="absolute top-1/2 left-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur">
                  <Play className="h-6 w-6 translate-x-0.5" aria-hidden />
                </span>
              )}

              {/* Keterangan hanya di slide aktif */}
              {isActive && (
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/50 to-transparent p-5 pt-16 text-white">
                  <p className="font-heading text-xl font-extrabold leading-tight">{item.title}</p>
                  {item.subtitle && (
                    <p className="mt-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-brand-light">
                      <span aria-hidden className="h-0.5 w-4 bg-brand-light" />
                      {item.subtitle}
                    </p>
                  )}
                  {item.quote && (
                    <p className="mt-3 flex gap-2 text-sm leading-relaxed text-white/90">
                      <Quote className="mt-0.5 h-4 w-4 shrink-0 text-brand-light" aria-hidden />
                      <span>{item.quote}</span>
                    </p>
                  )}
                </div>
              )}
            </div>
          )
        })}

        {/* Panah kiri/kanan */}
        <button
          type="button"
          onClick={() => go(active - 1)}
          className="absolute top-1/2 left-1 z-40 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition hover:bg-white/30 sm:left-4"
          aria-label="Slide sebelumnya"
        >
          <ChevronLeft className="h-6 w-6" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => go(active + 1)}
          className="absolute top-1/2 right-1 z-40 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition hover:bg-white/30 sm:right-4"
          aria-label="Slide berikutnya"
        >
          <ChevronRight className="h-6 w-6" aria-hidden />
        </button>
      </div>

      {/* Titik penanda posisi */}
      <div className="mt-6 flex justify-center gap-2">
        {items.map((item, i) => (
          <button
            key={`dot-${i}`}
            type="button"
            onClick={() => go(i)}
            className={`h-2 rounded-full transition-all ${i === active ? 'w-6 bg-white' : 'w-2 bg-white/40 hover:bg-white/70'}`}
            aria-label={`Slide ${i + 1}: ${item.title}`}
            aria-current={i === active}
          />
        ))}
      </div>
    </div>
  )
}
