// src/app/api/promotions/list/route.ts
// API membaca seluruh promo dari Supabase. Dipanggil GET dari daftar promo OMS.

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/oms-guard'
import { readPromotions } from '@/lib/mock-db/promotions'

// createAdminClient (Supabase) butuh runtime Node.js
export const runtime = 'nodejs'

// Selalu baca data terbaru (promo bisa berubah saat ada create/edit/delete)
export const dynamic = 'force-dynamic'

// Mengembalikan daftar promo terbaru
//
// ADMIN ONLY (SEC-066): memuat promo nonaktif/terjadwal beserta kuota & jumlah pemakaian — rencana
// promo internal. Dulu terbuka publik (terbukti di production 19 Nov 2026). Toko memakai
// GET /api/promotions/active, yang hanya berisi promo yang sedang berjalan.
export async function GET() {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized
  const promotions = await readPromotions()
  return NextResponse.json({ promotions, count: promotions.length })
}
