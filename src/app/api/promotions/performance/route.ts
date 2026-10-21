// src/app/api/promotions/performance/route.ts
// API "Performa Promo" untuk halaman OMS Promosi: per promo berapa pesanan Lunas yang memakainya,
// omzetnya, biaya promonya, rata-rata belanja, dan pembeli baru.
//
// Query: ?dari=YYYY-MM-DD&sampai=YYYY-MM-DD (WIB, inklusif, opsional — kosong = sejak awal).
// Aturan hitung ada di lib/promo-performance.ts.
//
// requireAdmin — angka penjualan, sama seperti /api/combos/performance. Hanya agregat; tak ada data
// pembeli yang dikirim ke browser (email hanya dipakai di server untuk menghitung pembeli baru).

import { NextResponse, type NextRequest } from 'next/server'
import { getPromoPerformance } from '@/lib/mock-db/promotions'
import { requireAdmin } from '@/lib/oms-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function validDate(value: string | null): string | undefined {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined
}

export async function GET(request: NextRequest) {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  const params = request.nextUrl.searchParams
  const dari = validDate(params.get('dari'))
  const sampai = validDate(params.get('sampai'))
  if (dari && sampai && dari > sampai) {
    return NextResponse.json(
      { error: 'Tanggal dari harus kurang dari atau sama dengan tanggal sampai' },
      { status: 400 },
    )
  }

  const summary = await getPromoPerformance({ dari, sampai })
  return NextResponse.json({ ...summary, dari: dari ?? null, sampai: sampai ?? null })
}
