// src/app/api/warehouses/stock/template/route.ts
// Unduh template CSV stok gudang (ADMIN ONLY, peran apa pun — isinya hanya stok saat ini).
// Berisi semua produk/varian × gudang aktif dengan stok sekarang; tim gudang mengisi stok_akhir
// ATAU jumlah_masuk lalu mengunggahnya lewat POST /api/warehouses/stock/import.

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/oms-guard'
import { readStockCatalog } from '@/lib/mock-db/stock-catalog'
import { buildStockTemplateCsv, stockTemplateFileName } from '@/lib/stock-csv'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  const csv = buildStockTemplateCsv(await readStockCatalog())
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${stockTemplateFileName()}"`,
      'Cache-Control': 'no-store',
    },
  })
}
