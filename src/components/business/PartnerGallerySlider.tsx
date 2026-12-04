// src/components/business/PartnerGallerySlider.tsx
// Slider "Cerita Mitra" model coverflow (slide tengah besar, kiri-kanan miring & meredup) untuk
// halaman Business & Partnership. Mendukung foto dan video pendek.
//
// Geser: panah, titik, klik slide samping, swipe jari/mouse, usapan dua jari touchpad, tombol ←/→.
// Hemat data: video HANYA dirender (dan diunduh) untuk slide aktif saat section terlihat di layar;
// slide lain cukup menampilkan poster. Jadi membuka halaman tak mengunduh video sama sekali.

'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { ChevronLeft, ChevronRight, Play, Quote, Volume2, VolumeX } from 'lucide-react'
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

// Menggeser seluruh panggung sejauh jari bergerak (ditambahkan di depan transform posisi slide)
function withDrag(style: React.CSSProperties, dx: number): React.CSSProperties {
  return dx === 0 ? style : { ...style, transform: `translateX(${dx}px) ${style.transform}` }
}

// Gambar yang mewakili slide: foto, atau poster video (null bila video tanpa poster)
function coverOf(item: PartnerGalleryItem): string | null {
  return item.type === 'video' ? (item.poster ?? null) : item.src
}

// Usapan dua jari touchpad (wheel horizontal): jarak minimum untuk pindah slide, dan jeda tanpa
// event yang dianggap akhir satu usapan. Satu usapan (termasuk ekor inersianya) = satu slide.
const WHEEL_THRESHOLD = 40
const WHEEL_GESTURE_END_MS = 150
// Jeda minimum antar-pindah lewat touchpad (≈ durasi transisi slide) — usapan berikutnya
// sebelum jeda ini dianggap bagian dari usapan yang sama
const WHEEL_MIN_GAP_MS = 280

// Jarak geser jari minimum (piksel) untuk pindah slide; di bawahnya slide kembali ke tempat
const DRAG_THRESHOLD = 50

// === Komponen ===

// Menampilkan slider testimoni & dokumentasi mitra.
export default function PartnerGallerySlider({ items }: { items: PartnerGalleryItem[] }) {
  const [active, setActive] = useState(0)
  const [inView, setInView] = useState(false)
  // Suara video. Selalu mulai BISU: browser memblokir autoplay bersuara, dan video yang tak bisu
  // justru tak mau berputar. Pengunjung menyalakannya lewat tombol speaker (ketukan = izin browser);
  // pilihannya berlaku untuk video berikutnya juga.
  const [soundOn, setSoundOn] = useState(false)
  const activeVideoRef = useRef<HTMLVideoElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  // Geser dengan jari/mouse: slide mengikuti jari selama disentuh (dragX, piksel), lalu saat
  // dilepas pindah bila cukup jauh atau kembali ke tempat semula.
  const drag = useRef<{ id: number; x: number; y: number; axis: 'x' | 'y' | null } | null>(null)
  const [dragX, setDragX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const movedRef = useRef(false)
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

  // Geser dua jari di touchpad. Listener native (passive: false) karena preventDefault diperlukan
  // agar usapan horizontal tak memicu "kembali ke halaman sebelumnya" di browser; onWheel React
  // terpasang pasif. Usapan yang dominan vertikal dibiarkan — halaman tetap bisa di-scroll.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    let accum = 0
    let fired = false
    let firedAt = 0
    let lastAbs = 0
    let endTimer: ReturnType<typeof setTimeout> | undefined
    const reset = () => {
      accum = 0
      fired = false
    }
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      const abs = Math.abs(e.deltaX)
      // Usapan baru bisa datang SEBELUM ekor inersia usapan sebelumnya habis (event tak pernah
      // berhenti 220 ms, jadi usapan kedua dulu tertelan — terasa "tersendat"). Inersia selalu
      // MELEMAH; delta yang tiba-tiba menguat lagi = jari menyapu lagi → mulai usapan baru.
      // Jeda minimum setelah pindah mencegah satu usapan panjang terhitung dua kali.
      if (fired && performance.now() - firedAt > WHEEL_MIN_GAP_MS && abs > lastAbs * 1.5 && abs > 6) {
        reset()
      }
      lastAbs = abs
      clearTimeout(endTimer)
      endTimer = setTimeout(reset, WHEEL_GESTURE_END_MS)
      if (fired) return
      accum += e.deltaX
      if (Math.abs(accum) >= WHEEL_THRESHOLD) {
        fired = true
        firedAt = performance.now()
        const step = accum > 0 ? 1 : -1
        setActive((a) => (((a + step) % n) + n) % n)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      clearTimeout(endTimer)
    }
  }, [n])

  // Prop `muted` React tak selalu diterapkan ulang ke elemen, jadi status bisu diatur langsung.
  // Bila browser tetap menolak memutar bersuara (tanpa ketukan sebelumnya), kembali bisu agar
  // video tetap jalan.
  useEffect(() => {
    const v = activeVideoRef.current
    if (!v) return
    v.muted = !soundOn
    v.play().catch(() => {
      v.muted = true
      setSoundOn(false)
      void v.play().catch(() => {})
    })
  }, [soundOn, active, inView])

  if (n === 0) return null

  return (
    <div
      ref={rootRef}
      className="relative isolate overflow-hidden px-2 py-4 [overscroll-behavior-x:contain] outline-none"
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') go(active - 1)
        if (e.key === 'ArrowRight') go(active + 1)
      }}
      role="region"
      aria-roledescription="carousel"
      aria-label="Cerita mitra infarm"
      tabIndex={0}
    >
      {/* Panggung coverflow */}
      {/* touch-action: pan-y = usapan naik-turun tetap menggulir halaman, usapan ke samping
          diserahkan ke slider. Tanpa ini browser HP mengambil alih sentuhan (pointercancel) dan
          slider hanya bisa digeser lewat tombol. */}
      <div
        className="relative mx-auto h-[380px] max-w-5xl touch-pan-y select-none [perspective:1200px] sm:h-[460px]"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return
          if (e.pointerType === 'mouse' && e.button !== 0) return
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null }
          movedRef.current = false
        }}
        onPointerMove={(e) => {
          const st = drag.current
          if (!st || st.id !== e.pointerId) return
          const dx = e.clientX - st.x
          const dy = e.clientY - st.y
          // Tentukan arah sekali di awal: dominan vertikal = pengunjung sedang menggulir halaman
          if (st.axis === null) {
            if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
            st.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
            if (st.axis === 'x') {
              // Jari tetap "dipegang" slider walau keluar area; gagal capture tak boleh membatalkan geser
              try {
                e.currentTarget.setPointerCapture(e.pointerId)
              } catch {}
              setDragging(true)
            }
          }
          if (st.axis !== 'x') return
          movedRef.current = true
          setDragX(dx)
        }}
        onPointerUp={(e) => {
          const st = drag.current
          drag.current = null
          if (!st || st.id !== e.pointerId || st.axis !== 'x') return
          const dx = e.clientX - st.x
          setDragging(false)
          setDragX(0)
          if (Math.abs(dx) >= DRAG_THRESHOLD) go(active + (dx < 0 ? 1 : -1))
        }}
        onPointerCancel={() => {
          drag.current = null
          setDragging(false)
          setDragX(0)
        }}
      >
        {items.map((item, i) => {
          const d = circularOffset(i, active, n)
          const isActive = d === 0
          const showVideo = item.type === 'video' && isActive && inView
          return (
            <div
              key={`${item.src}-${i}`}
              className={`absolute top-0 left-1/2 aspect-[3/4] h-full overflow-hidden rounded-2xl bg-zinc-200 shadow-xl ring-1 ring-black/5 ${
                dragging ? '' : 'transition-all duration-500 ease-out motion-reduce:transition-none'
              }`}
              style={withDrag(slideStyle(d), dragX)}
              aria-hidden={!isActive}
              onClick={() => {
                if (movedRef.current) return
                if (!isActive) go(i)
              }}
            >
              {showVideo ? (
                <video
                  ref={activeVideoRef}
                  src={item.src}
                  poster={item.poster}
                  className="h-full w-full object-cover"
                  autoPlay
                  muted={!soundOn}
                  loop
                  playsInline
                  preload="metadata"
                />
              ) : coverOf(item) === null ? (
                // Video CONTOH tanpa poster: tampilkan bingkai awal (unduh sebagian kecil video)
                <video
                  src={`${item.src}#t=0.1`}
                  className="h-full w-full object-cover"
                  muted
                  playsInline
                  preload="metadata"
                />
              ) : (
                <Image
                  src={coverOf(item) as string}
                  alt={isActive ? item.title : ''}
                  fill
                  sizes="(min-width: 640px) 345px, 285px"
                  className="object-cover"
                  draggable={false}
                />
              )}

              {/* Tombol suara pada video yang sedang diputar */}
              {showVideo && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setSoundOn((on) => !on)
                  }}
                  className="absolute top-3 right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur transition hover:bg-black/70"
                  aria-label={soundOn ? 'Matikan suara' : 'Nyalakan suara'}
                  aria-pressed={soundOn}
                >
                  {soundOn ? <Volume2 className="h-5 w-5" aria-hidden /> : <VolumeX className="h-5 w-5" aria-hidden />}
                </button>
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

        {/* Panah kiri/kanan: tanpa lingkaran, hijau brand tebal agar mudah terlihat (permintaan 4 Des 2026) */}
        <button
          type="button"
          onClick={() => go(active - 1)}
          className="absolute top-1/2 left-1 z-40 flex h-12 w-12 -translate-y-1/2 items-center justify-center text-brand-primary drop-shadow-[0_1px_2px_rgba(255,255,255,0.9)] transition hover:scale-110 active:scale-95 sm:left-4"
          aria-label="Slide sebelumnya"
        >
          <ChevronLeft className="h-11 w-11" strokeWidth={3} aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => go(active + 1)}
          className="absolute top-1/2 right-1 z-40 flex h-12 w-12 -translate-y-1/2 items-center justify-center text-brand-primary drop-shadow-[0_1px_2px_rgba(255,255,255,0.9)] transition hover:scale-110 active:scale-95 sm:right-4"
          aria-label="Slide berikutnya"
        >
          <ChevronRight className="h-11 w-11" strokeWidth={3} aria-hidden />
        </button>
      </div>

      {/* Titik penanda posisi */}
      <div className="mt-6 flex justify-center gap-2">
        {items.map((item, i) => (
          <button
            key={`dot-${i}`}
            type="button"
            onClick={() => go(i)}
            className={`h-2 rounded-full transition-all ${i === active ? 'w-6 bg-brand-primary' : 'w-2 bg-brand-light hover:bg-brand-primary/60'}`}
            aria-label={`Slide ${i + 1}: ${item.title}`}
            aria-current={i === active}
          />
        ))}
      </div>
    </div>
  )
}
