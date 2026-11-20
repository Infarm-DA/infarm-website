// src/app/api/oms/environment/route.ts
// Status lingkungan deployment ini untuk OMS: gateway bayar & kurir tersambung ke SANDBOX atau
// PRODUCTION, plus daftar metode bayar yang aktif. Dipakai tab Pengaturan → Koneksi dan label di
// header OMS.
//   GET → admin login (peran apa pun). 401 bila tak login, 403 bila lintas situs.
//
// TIDAK PERNAH mengembalikan isi kunci, URL ber-kunci, atau secret lain — hanya status. Tetap
// dikunci admin karena daftar metode & host adalah detail operasional yang tak perlu publik tahu.

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/oms-guard'
import { describeServiceEnvironment } from '@/lib/service-environment'

export const runtime = 'nodejs'
// Env dibaca saat permintaan, bukan saat build — supaya yang tampil = konfigurasi deployment ini.
export const dynamic = 'force-dynamic'

export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied

  return NextResponse.json(describeServiceEnvironment(), {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
