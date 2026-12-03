// src/app/api/oms/shipments/manual/route.ts
// "Catat resi manual": admin mencatat resi paket yang dibooking DI LUAR sistem (biasanya lewat
// dashboard Mengantar) untuk pesanan yang tak bisa dibooking otomatis. Wajib sesi admin (bukan staff).
//
// Kasus yang dilayani (keputusan pemilik 10 Nov 2026): kurir menolak rute (MGT-81), saldo Mengantar
// kurang lalu dibayar di dashboard, Mengantar bermasalah menjelang batas 15.30, dan kunci booking
// yang tertinggal padahal resinya sudah terbit di Mengantar.
//
// TIDAK memanggil pihak ketiga mana pun — yang disimpan adalah PERNYATAAN admin, dan dicatat di log
// aktivitas sebagai itu. Status pesanan tetap Diproses; notifikasi "Booking gagal" hilang karena
// shipment_status menjadi BOOKED.

import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireAdminRole } from '@/lib/oms-guard'
import { logAdminActivity } from '@/lib/admin-activity'
import { getOrderByOrderId, recordManualShipment } from '@/lib/mock-db/orders'
import { normalizeInvoiceId } from '@/lib/invoice-id'
import { manualShipmentBlockReason, validateManualShipment } from '@/lib/shipment-actions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const denied = await requireAdminRole('Akun Anda tidak berwenang mencatat resi.')
  if (denied) return denied

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  const invoice = normalizeInvoiceId(body.invoice)
  if (!invoice) {
    return NextResponse.json({ error: 'Sertakan `invoice` yang berbentuk no. pesanan (INV-…).' }, { status: 400 })
  }

  const isian = validateManualShipment(body)
  if (!isian.ok) {
    return NextResponse.json({ error: isian.error }, { status: 422 })
  }

  const order = await getOrderByOrderId(invoice)
  if (!order) {
    return NextResponse.json({ error: `Pesanan ${invoice} tidak ditemukan.` }, { status: 404 })
  }

  const alasan = manualShipmentBlockReason(order)
  if (alasan) {
    return NextResponse.json({ error: alasan, code: 'MANUAL_NOT_ALLOWED' }, { status: 409 })
  }

  const hasil = await recordManualShipment(invoice, isian.value)
  if (hasil === 'TAKEN') {
    return NextResponse.json(
      { error: 'Pesanan ini baru saja mendapat resi atau berubah keadaan. Muat ulang halaman.', code: 'MANUAL_TAKEN' },
      { status: 409 },
    )
  }
  if (hasil === 'ERROR') {
    return NextResponse.json({ error: 'Gagal menyimpan resi. Coba lagi.' }, { status: 500 })
  }

  await logAdminActivity({
    action: 'shipment.manual',
    entityType: 'order',
    entityId: invoice,
    entityLabel: invoice,
    details: {
      ...isian.value,
      shipmentStatusSebelumnya: order.shipmentStatus ?? null,
    },
  })

  revalidatePath('/oms/dashboard/orders')
  return NextResponse.json({ invoice, ...isian.value })
}
