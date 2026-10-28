'use client'

// src/components/ui/ThumbImage.tsx
// next/image (tetap `unoptimized` — tanpa Vercel Image Optimization) yang memuat THUMBNAIL 400 px
// foto produk (lihat src/lib/product-thumb.ts). Bila thumbnail belum ada (404) → beralih SEKALI
// ke foto asli, jadi foto lama yang belum di-backfill tidak pernah tampil rusak.
// Dipakai untuk foto produk yang tampil kecil (≤ ~240 px): kartu katalog, keranjang, dsb.

import Image, { type ImageProps } from 'next/image'
import { useState } from 'react'
import { thumbUrl } from '@/lib/product-thumb'

// `unoptimized` boleh ikut dikirim (diff minimal saat mengganti <Image>), tetapi selalu dipaksa true.
type ThumbImageProps = Omit<ImageProps, 'src'> & { src: string }

export default function ThumbImage({ src, alt, onError, ...rest }: ThumbImageProps) {
  // Simpan src asli yang thumbnail-nya gagal dimuat; bila src berganti, otomatis coba thumbnail lagi.
  const [gagalUntuk, setGagalUntuk] = useState<string | null>(null)
  const thumb = thumbUrl(src)
  const pakaiAsli = gagalUntuk === src || thumb === src

  return (
    <Image
      {...rest}
      src={pakaiAsli ? src : thumb}
      alt={alt}
      unoptimized
      onError={(e) => {
        if (!pakaiAsli) setGagalUntuk(src)
        onError?.(e)
      }}
    />
  )
}
