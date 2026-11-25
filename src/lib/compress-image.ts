// src/lib/compress-image.ts
// Menyiapkan foto produk DI BROWSER sebelum dikirim ke server (OMS Tambah & Edit Produk):
// diperkecil ke sisi terpanjang maks. 1600 px lalu disimpan ulang sebagai WebP.
//
// Kenapa ada: semua foto baru ikut terkirim dalam SATU permintaan Simpan, dan Vercel menolak body di
// atas ±4,5 MB (413). Foto KV 1080×1080 PNG berukuran 1–2 MB, jadi 4–5 foto saja sudah menembus
// batas itu dan PIC toko terpaksa mengunggah bertahap (25 Nov 2026). Sebagai WebP, foto yang sama
// tinggal ratusan KB, sehingga 12 foto muat dalam sekali simpan. Bonusnya, egress Supabase ikut
// turun karena toko menyajikan berkas asli tanpa optimasi Vercel.
//
// Hanya untuk komponen client: memakai createImageBitmap, canvas, dan FileReader.

import { ACCEPTED_IMAGE_TYPES, MAX_IMAGE_BYTES, validateImageFile } from '@/lib/product-validation'

// Sisi terpanjang hasil. Slider detail produk tak pernah menampilkan foto lebih besar dari ini,
// dan foto KV (1080 px) tak terkena pengecilan dimensi sama sekali.
export const COMPRESS_MAX_DIMENSION = 1600
// Kualitas WebP. 0,85 menjaga teks kecil di slide KV tetap tajam.
export const COMPRESS_QUALITY = 0.85

export type PreparedImage = { dataUrl: string } | { error: string }

// Mengubah satu file pilihan admin menjadi data-URL siap kirim, atau pesan galat.
export async function prepareProductImage(file: File): Promise<PreparedImage> {
  const fileError = validateImageFile(file)
  if (fileError) return { error: fileError }

  const compressed = await compressToWebp(file)
  // Pakai hasil WebP bila memang lebih kecil, atau bila berkas aslinya terlalu besar untuk dikirim.
  // Berkas asli yang sudah kecil (mis. PNG ikon 60 KB) dibiarkan apa adanya.
  const chosen: Blob =
    compressed && (compressed.size < file.size || file.size > MAX_IMAGE_BYTES) ? compressed : file

  if (chosen.size > MAX_IMAGE_BYTES) {
    return { error: 'Foto masih di atas 2MB walau sudah dikecilkan. Perkecil resolusinya lalu unggah ulang.' }
  }
  if (!ACCEPTED_IMAGE_TYPES.includes(chosen.type)) {
    return { error: 'Format gambar tidak didukung, gunakan JPG, PNG, atau WEBP' }
  }
  return { dataUrl: await readAsDataUrl(chosen) }
}

// === Pengecilan ===

// Mengembalikan WebP hasil pengecilan, atau null bila browser tak sanggup (gagal decode, atau
// toBlob tak mendukung WebP dan diam-diam memberi PNG). Null = pakai berkas asli.
async function compressToWebp(file: File): Promise<Blob | null> {
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
    const scale = Math.min(1, COMPRESS_MAX_DIMENSION / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0, width, height)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', COMPRESS_QUALITY),
    )
    return blob && blob.type === 'image/webp' ? blob : null
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
