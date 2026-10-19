// src/app/api/warehouses/stock/low/route.ts
// Daftar sel stok MENIPIS (produk/varian × gudang) beserta persen ambangnya (ADMIN ONLY).
// Dipakai halaman Produk OMS (komponen klien) untuk filter & badge "Stok Menipis"; widget Dashboard
// memanggil readLowStockCells langsung di server. Keduanya satu fungsi → jumlahnya selalu cocok.

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/oms-guard'
import { readLowStockCells } from '@/lib/mock-db/low-stock'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  const { percent, cells } = await readLowStockCells()
  return NextResponse.json({ percent, cells })
}
