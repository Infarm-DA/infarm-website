// src/app/api/revalidate/products/route.ts
// Menyegarkan cache storefront produk dari LUAR aplikasi — dipanggil skrip `npm run impor-harga`
// setelah menulis harga langsung ke Supabase. POST (Authorization: Bearer $CRON_SECRET).
//
// Kenapa perlu: perubahan lewat OMS memanggil revalidatePath/revalidateTag di route-nya sendiri,
// tapi skrip di laptop menulis ke database tanpa melewati Next.js, sehingga beranda/katalog/detail
// produk bisa menampilkan harga lama sampai cache-nya kedaluwarsa. Harga checkout tak terpengaruh
// (selalu dibaca server dari database), tapi pembeli melihat angka yang berbeda di kartu produk.
//
// Kenapa CRON_SECRET: rahasia ini sudah ada di Vercel untuk cron, dan endpoint ini tak mengubah
// data — paling buruk, penyalahgunaan hanya membuat cache dibangun ulang lebih sering.

import { NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import { timingSafeEqual } from 'node:crypto'

export const runtime = 'nodejs'

const LOG = '[revalidate-products]'

// Membandingkan header Authorization dengan CRON_SECRET secara waktu-konstan (pola route cron).
function authorized(request: Request): { ok: true } | { ok: false; reason: string } {
  const secret = process.env.CRON_SECRET
  if (!secret) return { ok: false, reason: 'not-configured' }

  const header = request.headers.get('authorization')
  if (!header) return { ok: false, reason: 'missing-header' }

  const expected = `Bearer ${secret}`
  const a = Buffer.from(header)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return { ok: false, reason: 'mismatch' }
  return timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: 'mismatch' }
}

export async function POST(request: Request) {
  const auth = authorized(request)
  if (!auth.ok) {
    if (auth.reason === 'not-configured') {
      console.error(`${LOG} CRON_SECRET belum di-set di environment`)
      return NextResponse.json({ error: 'Belum dikonfigurasi.' }, { status: 500 })
    }
    console.warn(`${LOG} ditolak: ${auth.reason}`)
    return NextResponse.json({ error: 'Tidak berwenang.' }, { status: 401 })
  }

  // Sama dengan aksi massal produk OMS (/api/products/bulk): semua halaman produk sekaligus.
  revalidatePath('/')
  revalidatePath('/products')
  revalidatePath('/produk/[id]', 'page')
  revalidateTag('products', 'max')
  revalidateTag('variants', 'max')

  console.log(`${LOG} cache produk disegarkan`)
  return NextResponse.json({ success: true })
}
