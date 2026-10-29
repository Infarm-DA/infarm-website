'use client'

// src/components/oms/PhotoOrder.tsx
// Mengubah urutan foto produk di OMS (modal Edit Produk & halaman Tambah Produk): seret foto ke
// posisi baru, atau tombol ◀ ▶ di tiap foto. Urutan = urutan slide di toko, foto pertama = utama.
//
// Dua cara karena drag & drop HTML bawaan browser tidak jalan di layar sentuh (HP/tablet), dan
// tombol juga lebih mudah untuk geser satu posisi. Tak memakai library: cukup event drag bawaan.
//
// Hanya seret ANTARFOTO yang ditangani: file dari komputer yang diseret ke atas grid diabaikan
// di sini (dragFrom null), jadi kotak "Tarik dan lepas gambar" di halaman Tambah tetap satu-satunya
// tempat menjatuhkan file baru.

import { useState, type DragEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export function usePhotoDrag(onMove: (from: number, to: number) => void) {
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)

  function reset() {
    setDragFrom(null)
    setDragOver(null)
  }

  // Props untuk sel foto ke-`index`. Kelas visual (redup saat diseret, garis saat jadi sasaran)
  // dipasang lewat `tileState`.
  function tileProps(index: number) {
    return {
      draggable: true,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        e.dataTransfer.effectAllowed = 'move'
        // Firefox baru memulai drag bila ada data yang di-set.
        e.dataTransfer.setData('text/plain', String(index))
        setDragFrom(index)
      },
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (dragFrom === null) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        if (dragOver !== index) setDragOver(index)
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (dragFrom === null) return
        e.preventDefault()
        e.stopPropagation()
        onMove(dragFrom, index)
        reset()
      },
      onDragEnd: reset,
    }
  }

  function tileState(index: number): string {
    if (dragFrom === index) return 'opacity-40'
    if (dragOver === index && dragFrom !== null) return 'ring-2 ring-emerald-500 ring-offset-1'
    return ''
  }

  return { tileProps, tileState }
}

// Nomor slide + tombol geser di bagian bawah sel foto. Sel induk wajib `relative group`.
// Di perangkat ber-mouse tombol muncul saat kursor di atas foto; di layar sentuh selalu tampil.
export function PhotoOrderControls({
  index,
  count,
  label,
  onMove,
}: {
  index: number
  count: number
  label: string
  onMove: (from: number, to: number) => void
}) {
  const btn =
    'flex h-5 w-5 items-center justify-center rounded-full bg-gray-900/60 text-white transition hover:bg-gray-900/80 disabled:invisible [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100'
  return (
    <div className="pointer-events-none absolute inset-x-1 bottom-1 z-10 flex items-center justify-between">
      <button
        type="button"
        onClick={() => onMove(index, index - 1)}
        disabled={index === 0}
        aria-label={`Geser ${label} ke kiri`}
        className={`pointer-events-auto ${btn}`}
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <span className="rounded-full bg-gray-900/60 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
        {index + 1}
      </span>
      <button
        type="button"
        onClick={() => onMove(index, index + 1)}
        disabled={index === count - 1}
        aria-label={`Geser ${label} ke kanan`}
        className={`pointer-events-auto ${btn}`}
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
