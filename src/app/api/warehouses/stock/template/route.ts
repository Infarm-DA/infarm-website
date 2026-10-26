// src/app/api/warehouses/stock/template/route.ts
// Unduh template CSV stok gudang (ADMIN ONLY, peran apa pun).
// Template TERISI: satu baris per produk/varian × gudang aktif dengan stok database saat ini di
// kolom stok_sekarang. Tim mengisi jumlah_masuk (kolom stok_akhir boleh ditambahkan sendiri), lalu
// mengunggahnya lewat POST /api/warehouses/stock/import. Aturan file: src/lib/stock-csv.ts.

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/oms-guard'
import { readStockCatalog } from '@/lib/mock-db/stock-catalog'
import { buildStockTemplateCsv, stockTemplateFileName } from '@/lib/stock-csv'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  // Katalog yang sama dengan impor: stok yang tertulis di file = stok database saat diunduh.
  const csv = buildStockTemplateCsv(await readStockCatalog())
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${stockTemplateFileName()}"`,
      'Cache-Control': 'no-store',
    },
  })
}
