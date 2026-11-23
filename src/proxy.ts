// src/proxy.ts
// Network boundary OMS (Next.js 16 Proxy — pengganti middleware lama).
// Guard area dashboard: tanpa sesi admin yang sah DAN akun yang masih aktif → redirect ke
// /oms/login dengan ?redirect berisi tujuan awal, agar setelah login bisa diarahkan balik.

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { OMS_SESSION_COOKIE, verifySessionToken } from '@/lib/oms-auth'
import { getAdminById } from '@/lib/mock-db/admins'

export async function proxy(request: NextRequest) {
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
  // Hanya jalankan guard di area dashboard OMS. Halaman /oms/login tidak ikut diproteksi.
  matcher: '/oms/dashboard/:path*',
}
