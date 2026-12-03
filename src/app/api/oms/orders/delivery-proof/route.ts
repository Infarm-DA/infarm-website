// src/app/api/oms/orders/delivery-proof/route.ts
// Bukti pengiriman (foto/video kurir) satu pesanan untuk modal Detail Pesanan OMS.
//   GET ?invoice=<nomor invoice> →
//     { status: 'available', items }   foto/video ada
//     { status: 'none' }               pesanan diterima, kurir belum/tak mengunggah bukti
//     { status: 'not-delivered' }      pesanan belum diterima — tak bertanya ke Mengantar
//     { status: 'admin-only' }         sesi berperan selain admin
//     { status: 'unavailable' }        Mengantar tak bisa dihubungi / pesanan tanpa identitas Mengantar
//
// ── Kenapa khusus peran admin (keputusan 2 Des 2026) ──
// Foto kurir memuat koordinat GPS, alamat rumah lengkap, dan label paket. Peran staff melihat alamat
// pembeli tersamar (lib/oms-pii.ts) — menampilkan foto ini kepadanya membatalkan penyamaran itu.
//
// ── Tanpa database tambahan ──
// Tautan foto (server J&T, bertanda tangan, kedaluwarsa) diminta SEGAR dari Mengantar tiap kali,
// tidak disimpan. Yang dibaca dari DB hanya baris pesanan yang memang dibaca modal ini.
// Pesanan lama ikut terlayani: ORDER_ID Mengantar tersimpan sejak booking; bila kosong, dicari lewat
// nomor resi.
//
// Wajib requireAdmin sendiri: proxy.ts hanya menjaga HALAMAN, bukan /api/* (SEC-015).

import { NextResponse, type NextRequest } from 'next/server'
import { getAdminIdentity, requireAdmin } from '@/lib/oms-guard'
import { getOrderByOrderId } from '@/lib/mock-db/orders'
import { normalizeInvoiceId } from '@/lib/invoice-id'
import { fetchDeliveryProof } from '@/lib/mengantar-proof'
import { fetchTrackingDetail } from '@/lib/mengantar-tracking'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  if ((await getAdminIdentity())?.role !== 'admin') {
    return NextResponse.json({ status: 'admin-only' })
  }

  const invoice = normalizeInvoiceId(request.nextUrl.searchParams.get('invoice'))
  if (!invoice) {
    return NextResponse.json({ error: 'Nomor invoice tidak valid.' }, { status: 400 })
  }

  const order = await getOrderByOrderId(invoice)
  if (!order) {
    return NextResponse.json({ error: `Pesanan ${invoice} tidak ditemukan.` }, { status: 404 })
  }

  // Bukti hanya ada setelah paket diterima; tak perlu bertanya ke Mengantar sebelum itu.
  if (!order.deliveredAt && order.status !== 'Selesai') {
    return NextResponse.json({ status: 'not-delivered' })
  }

  let mengantarOrderId = order.mengantarOrderId
  if (!mengantarOrderId && order.trackingNumber) {
    const tracking = await fetchTrackingDetail(order.trackingNumber)
    if (tracking.ok) mengantarOrderId = tracking.mengantarOrderId
  }
  if (!mengantarOrderId) return NextResponse.json({ status: 'unavailable' })

  const proof = await fetchDeliveryProof(mengantarOrderId)
  if (!proof.ok) return NextResponse.json({ status: 'unavailable' })
  if (proof.items.length === 0) return NextResponse.json({ status: 'none' })
  return NextResponse.json({ status: 'available', items: proof.items })
}
