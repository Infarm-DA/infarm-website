// src/app/api/oms/shipments/rebook/route.ts
// "Booking ulang": admin memicu lagi booking kurir untuk pesanan Lunas yang booking-nya gagal
// (shipment_status FAILED) atau tak pernah berjalan. Wajib sesi admin (bukan staff).
//
// ── Kenapa endpoint ini ada ──
// Sampai 10 Nov 2026 notifikasi "Booking kurir gagal" menyuruh admin "booking ulang", padahal OMS
// tak punya tombolnya: cron pagi hanya mengulang booking yang DITUNDA (DEFERRED), bukan yang
// gagal. Pesanan yang sudah dibayar tersangkut sampai seseorang membookingnya di dashboard
// Mengantar — dan resinya pun tak pernah masuk ke database kita.
//
// ── Biaya ──
// Satu panggilan sukses = POST /order ke Mengantar = saldo terpotong + resi terbit (lihat CLAUDE.md
// → "Panggilan API Berbayar"). Karena itu: hanya peran admin, konfirmasi di UI, dan semua penjaga
// booking ganda tetap berlaku — logikanya SAMA dengan jalur webhook (bookShipmentForPaidOrder),
// termasuk kunci claimShipmentBooking dan penundaan di luar jendela H+2.

import { NextResponse } from 'next/server'
import { requireAdminRole } from '@/lib/oms-guard'
import { logAdminActivity } from '@/lib/admin-activity'
import { getOrderByOrderId } from '@/lib/mock-db/orders'
import { normalizeInvoiceId } from '@/lib/invoice-id'
import { bookShipmentForPaidOrder } from '@/lib/shipment-booking'
import { rebookBlockReason } from '@/lib/shipment-actions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(request: Request) {
  const denied = await requireAdminRole('Akun Anda tidak berwenang membooking kurir.')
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

  const order = await getOrderByOrderId(invoice)
  if (!order) {
    return NextResponse.json({ error: `Pesanan ${invoice} tidak ditemukan.` }, { status: 404 })
  }

  // Aturan yang sama dengan tombol di OMS, dinilai ulang di server dari data terkini.
  const alasan = rebookBlockReason(order)
  if (alasan) {
    return NextResponse.json({ error: alasan, code: 'REBOOK_NOT_ALLOWED' }, { status: 409 })
  }

  const outcome = await bookShipmentForPaidOrder(order, '[oms/shipments/rebook]')

  // Dicatat apa pun hasilnya: tiap percobaan yang sampai ke sini berpotensi memotong saldo Mengantar.
  await logAdminActivity({
    action: 'shipment.rebook',
    entityType: 'order',
    entityId: invoice,
    entityLabel: invoice,
    details: {
      hasil: outcome.status,
      ...('trackingNumber' in outcome && outcome.trackingNumber ? { resi: outcome.trackingNumber } : {}),
      ...(outcome.status === 'FAILED' ? { alasan: outcome.reason } : {}),
    },
  })

  return NextResponse.json({ invoice, outcome })
}
