// src/app/api/oms/orders/statuses/route.ts
// Status terkini pesanan yang sedang tampil di tabel Pesanan OMS — untuk penyegaran berkala.
//   POST { invoices: string[] } → { orders: { orderId, status, paymentStatus, trackingNumber? }[] }
//
// KENAPA TERPISAH dari /api/orders/sync-tracking: endpoint itu BERTANYA ke API Mengantar (sampai
// 4 dtk per resi) dan hanya melaporkan pesanan yang IA naikkan sendiri. Sejak webhook Mengantar
// menulis status langsung ke DB, penyegaran berkala cukup MEMBACA DB — satu query kecil, tanpa
// panggilan pihak ketiga. Sync-tracking tetap dipanggil sekali saat halaman dibuka sebagai cadangan
// bila ada webhook yang hilang.
//
// Hanya status/pembayaran/resi — tak ada data pembeli, jadi tak perlu sensor peran staff.
// Wajib requireAdmin sendiri: proxy.ts hanya menjaga HALAMAN, bukan /api/* (SEC-015).

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/oms-guard'
import { readOrderStatusSnapshots } from '@/lib/mock-db/orders'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Batas invoice per permintaan — sama dengan sync-tracking. Tabel menampilkan 20 baris.
const MAX_INVOICES = 40

export async function POST(request: Request) {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  const invoices = Array.isArray(body.invoices)
    ? [
        ...new Set(
          body.invoices
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim().replace(/^#/, ''))
            .filter(Boolean),
        ),
      ].slice(0, MAX_INVOICES)
    : []

  const orders = await readOrderStatusSnapshots(invoices)
  return NextResponse.json({ orders }, { headers: { 'Cache-Control': 'private, no-store' } })
}
