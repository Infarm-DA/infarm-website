// src/proxy.ts
// Network boundary (Next.js 16 Proxy — pengganti middleware lama). Dua tugas terpisah:
// 1. /produk/<id> (alamat lama) → 301 ke alamat ber-nama produk (lib/product-url.ts).
// 2. Guard OMS.
// Guard area dashboard: tanpa sesi admin yang sah DAN akun yang masih aktif → redirect ke
// /oms/login dengan ?redirect berisi tujuan awal, agar setelah login bisa diarahkan balik.

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { OMS_SESSION_COOKIE, verifySessionToken } from '@/lib/oms-auth'
import { getAdminById } from '@/lib/mock-db/admins'
import { createPublicClient } from '@/lib/supabase/server'
import { tampilDiToko } from '@/lib/khusus-paket'
import { productPath } from '@/lib/product-url'

// Batas tunggu baca nama produk; lewat dari ini halaman dibuka tanpa dialihkan.
const PRODUCT_LOOKUP_TIMEOUT_MS = 2000

// Mengalihkan alamat produk lama. Dilakukan di sini, bukan permanentRedirect di halaman: halaman itu
// di-cache (ISR) tanpa query string, jadi utm_*/fbclid dari link iklan akan hilang.
// Gagal baca / produk tak tampil → diteruskan apa adanya; halaman sendiri yang menampilkan atau 404.
async function redirectOldProductUrl(request: NextRequest): Promise<NextResponse> {
  const id = request.nextUrl.pathname.slice('/produk/'.length).toLowerCase()
  try {
    const { data } = await createPublicClient()
      .from('products')
      .select('name, archived, khusus_paket')
      .eq('id', id)
      .abortSignal(AbortSignal.timeout(PRODUCT_LOOKUP_TIMEOUT_MS))
      .maybeSingle()
    if (!data || !tampilDiToko({ archived: data.archived, khususPaket: data.khusus_paket })) return NextResponse.next()
    const target = request.nextUrl.clone() // query string ikut terbawa
    target.pathname = productPath(id, data.name)
    if (target.pathname === request.nextUrl.pathname) return NextResponse.next()
    return NextResponse.redirect(target, 301)
  } catch {
    return NextResponse.next()
  }
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/produk/')) return redirectOldProductUrl(request)

  // 1. Verifikasi TANDA TANGAN token sesi (bukan sekadar keberadaan cookie) — cookie tak bisa dipalsukan.
  const token = request.cookies.get(OMS_SESSION_COOKIE)?.value
  const adminId = await verifySessionToken(token)

  // 2. Pastikan akunnya masih ada dan AKTIF (SEC-064). Tanda tangan yang sah hanya membuktikan
  //    tiket ini pernah diterbitkan; akun yang sudah dinonaktifkan tak boleh terus memakainya.
  //    Halaman ini wajib ikut menjaga, bukan hanya API: Dashboard OMS membaca data pendapatan dan
  //    pesanan terbaru langsung di server, tanpa lewat requireAdmin().
  //    Proxy berjalan di runtime Node.js (bawaan Next 16), jadi Supabase bisa dibaca di sini.
  const identity = adminId ? await getAdminById(adminId) : null
  if (identity) return NextResponse.next()

  // Belum login / token invalid / kedaluwarsa / akun nonaktif → arahkan ke login, bawa tujuan
  // awal untuk redirect-after-login.
  const loginUrl = new URL('/oms/login', request.url)
  const { pathname, search } = request.nextUrl
  loginUrl.searchParams.set('redirect', `${pathname}${search}`)
  // Cookie sengaja TIDAK dihapus di sini: getAdminById juga mengembalikan null saat database
  // sesaat tak terbaca, dan menghapus cookie berarti mengeluarkan semua admin karena gangguan
  // sementara. Akun nonaktif tetap tertahan — login ulangnya pun ditolak authenticateAdmin.
  return NextResponse.redirect(loginUrl)
}

export const config = {
  // Guard hanya di area dashboard OMS; /oms/login tidak ikut diproteksi. Produk: hanya alamat lama
  // berisi UUID polos, supaya kunjungan biasa tetap dilayani cache tanpa menjalankan fungsi.
  matcher: [
    '/oms/dashboard/:path*',
    '/produk/:id([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})',
  ],
}
