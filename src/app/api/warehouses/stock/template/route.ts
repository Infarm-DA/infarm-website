// src/app/api/warehouses/stock/template/route.ts
// Unduh template CSV stok gudang (ADMIN ONLY, peran apa pun).
// Template KOSONG: header + satu baris contoh (diabaikan saat impor). Tim gudang menulis baris
// sku + gudang + stok_akhir ATAU jumlah_masuk, lalu mengunggahnya lewat POST /api/warehouses/stock/import.

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/oms-guard'
import { readWarehouses } from '@/lib/mock-db/warehouses'
import { buildStockTemplateCsv, stockTemplateFileName } from '@/lib/stock-csv'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  const csv = buildStockTemplateCsv({ warehouses: await readWarehouses(true) })
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${stockTemplateFileName()}"`,
      'Cache-Control': 'no-store',
    },
  })
}
