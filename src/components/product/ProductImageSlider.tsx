'use client'

// src/components/product/ProductImageSlider.tsx
// Slider foto produk (maks MAX_PRODUCT_IMAGES) dengan geser horizontal (scroll-snap) + indikator bulat (dots).
// Client Component karena memantau posisi scroll untuk menandai foto yang sedang aktif.
//
// PERFORMA (LCP mobile): foto besar hanya dirender untuk slide aktif ±1; slide lain berupa kotak
// kosong selebar slide (scroll-snap & dots tetap jalan). Slide yang pernah tampil diingat agar
// tidak dimuat ulang saat digeser balik. Strip thumbnail 64 px memakai thumbnail 400 px (ThumbImage).

import Image from 'next/image'
import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import ThumbImage from '@/components/ui/ThumbImage'
import { MAX_PRODUCT_IMAGES } from '@/lib/product-validation'

// Menampilkan galeri foto yang bisa digeser; dot bawah menandai & memilih foto aktif.
export default function ProductImageSlider({
  images,
  alt,
}: {
  images: string[]
  alt: string
}) {
  // Batasi sesuai batas galeri produk (sama dengan form OMS & impor)
  const photos = images.slice(0, MAX_PRODUCT_IMAGES)
  const trackRef = useRef<HTMLDivElement>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  // Indeks slide yang <Image>-nya sudah pernah dirender (awal: foto 1 & 2)
  const [pernahTampil, setPernahTampil] = useState<Set<number>>(() => new Set([0, 1]))

  // Tandai slide index±1 boleh dirender (state baru hanya bila ada indeks yang bertambah)
  function tandaiTampil(index: number) {
    setPernahTampil((lama) => {
      const kandidat = [index - 1, index, index + 1].filter((i) => i >= 0 && i < photos.length)
      if (kandidat.every((i) => lama.has(i))) return lama
      const baru = new Set(lama)
      for (const i of kandidat) baru.add(i)
      return baru
    })
  }

  // Hitung foto aktif dari posisi scroll (lebar 1 slide = lebar kontainer)
  function handleScroll() {
    const track = trackRef.current
    if (!track) return
    const index = Math.round(track.scrollLeft / track.clientWidth)
    if (index !== activeIndex) {
      setActiveIndex(index)
      tandaiTampil(index)
    }
  }

  // Geser track ke foto tertentu saat dot/thumbnail diklik (foto tujuan langsung mulai dimuat)
  function goTo(index: number) {
    const track = trackRef.current
    if (!track) return
    tandaiTampil(index)
    track.scrollTo({ left: index * track.clientWidth, behavior: 'smooth' })
  }

  return (
    <div className="w-full bg-white">
      {/* === Area foto utama (scroll-snap horizontal) === */}
      <div className="relative w-full">
        <div
          ref={trackRef}
          onScroll={handleScroll}
          className="flex aspect-square w-full snap-x snap-mandatory overflow-x-auto scrollbar-hide"
        >
          {photos.map((src, i) => (
            <div key={i} className="relative aspect-square w-full shrink-0 snap-center bg-zinc-50">
              {/* unoptimized: tanpa Vercel Image Optimization (tagihan). Slide di luar aktif±1 yang
                  belum pernah tampil dibiarkan kosong — div slide tetap selebar kontainer. */}
              {pernahTampil.has(i) && (
                <Image
                  src={src}
                  alt={`${alt} — foto ${i + 1}`}
                  fill
                  unoptimized
                  priority={i === 0}
                  loading={i === 0 ? undefined : 'lazy'}
                  sizes="(max-width: 1024px) 100vw, 512px"
                  className="object-cover"
                />
              )}
            </div>
          ))}
        </div>

        {/* === Tombol panah kiri/kanan: hanya di perangkat ber-mouse/touchpad (pointer-fine),
               karena geser dua jari di touchpad tak terlihat dan mouse biasa tak bisa menggeser.
               Di HP disembunyikan agar tak menutupi foto. Panah disembunyikan di foto pertama/terakhir. === */}
        {activeIndex > 0 && (
          <button
            type="button"
            onClick={() => goTo(activeIndex - 1)}
            aria-label="Foto sebelumnya"
            className="absolute left-3 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-zinc-800 shadow-lg ring-1 ring-black/15 transition hover:bg-white pointer-fine:flex"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        {activeIndex < photos.length - 1 && (
          <button
            type="button"
            onClick={() => goTo(activeIndex + 1)}
            aria-label="Foto berikutnya"
            className="absolute right-3 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-zinc-800 shadow-lg ring-1 ring-black/15 transition hover:bg-white pointer-fine:flex"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        {/* === Penanda nomor foto (mis. 1/5) === */}
        <span className="absolute right-3 top-3 rounded-full bg-black/50 px-2.5 py-1 text-xs font-medium text-white">
          {activeIndex + 1}/{photos.length}
        </span>

        {/* === Indikator dots === */}
        {photos.length > 1 && (
          <div className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
            {photos.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => goTo(i)}
                aria-label={`Ke foto ${i + 1}`}
                aria-current={i === activeIndex}
                className={`h-2 rounded-full transition-all ${
                  i === activeIndex ? 'w-5 bg-brand-primary' : 'w-2 bg-white/80 shadow'
                }`}
              />
            ))}
          </div>
        )}
      </div>

      {/* === Baris thumbnail (klik/tap → ganti foto utama). Tetap tampil di desktop
             maupun mobile; horizontal-scroll bila foto banyak. === */}
      {photos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto scrollbar-hide px-3 py-3">
          {photos.map((src, i) => (
            <button
              key={i}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Pilih foto ${i + 1}`}
              aria-current={i === activeIndex}
              className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                i === activeIndex
                  ? 'border-brand-primary'
                  : 'border-transparent opacity-60 hover:opacity-100'
              }`}
            >
              <ThumbImage
                src={src}
                alt={`${alt} — thumbnail ${i + 1}`}
                fill
                unoptimized
                sizes="64px"
                className="object-cover"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
