// src/app/api/combos/performance/route.ts
// API "Performa Paket" untuk halaman OMS Paket & Combo: per paket berapa paket terjual, berapa
// pesanan, omzetnya, dan produk mana yang terjual lewat paket vs satuan.
//
// Query: ?dari=YYYY-MM-DD&sampai=YYYY-MM-DD (WIB, inklusif, opsional — kosong = sejak awal).
// Aturan hitung (Lunas saja, per jumlah paket) ada di lib/combo-performance.ts.
//
// requireAdmin — angka penjualan, sama seperti /api/combos/list. Tak ada data pembeli di sini,
// jadi staff boleh membacanya (requireAdmin meloloskan kedua peran).

import { NextResponse, type NextRequest } from 'next/server'
import { getComboPerformance } from '@/lib/mock-db/combos'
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

  const performance = await getComboPerformance({ dari, sampai })
  return NextResponse.json({ performance, dari: dari ?? null, sampai: sampai ?? null })
}
