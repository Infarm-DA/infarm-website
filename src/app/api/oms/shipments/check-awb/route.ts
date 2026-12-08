// src/app/api/oms/shipments/check-awb/route.ts
// "Cek resi di Mengantar": untuk pesanan Lunas yang booking-nya tertahan karena SALDO MENGANTAR
// KURANG (shipment_error 'unpaid-balance', MGT-91). Wajib sesi admin (bukan staff).
//
// ── Kenapa endpoint ini ada ──
// Saat saldo kurang, Mengantar tetap membuat pesanannya tapi berstatus Belum Dibayar, tanpa resi.
// Bila pesanan itu dibayar di luar OMS (dashboard Mengantar), resinya terbit di sana tapi tak
// pernah sampai ke kita: webhook status mencari pesanan lewat RESI, yang belum kita punya.
// Jalur utamanya kini "Bayar & terbitkan resi" (pay-unpaid/route.ts); tombol ini cadangannya.
//
// ── Biaya: NOL ──
// Hanya GET /order?order_id= — operasi BACA, gratis, tanpa efek samping.

import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireAdminRole } from '@/lib/oms-guard'
import { logAdminActivity } from '@/lib/admin-activity'
import { getOrderByOrderId } from '@/lib/mock-db/orders'
import { normalizeInvoiceId } from '@/lib/invoice-id'
import { checkMengantarAwbBlockReason } from '@/lib/shipment-actions'
import { lookupAndRecordAwb } from '@/lib/unpaid-shipment'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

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

  const order = await getOrderByOrderId(invoice)
  if (!order) {
    return NextResponse.json({ error: `Pesanan ${invoice} tidak ditemukan.` }, { status: 404 })
  }

  // Aturan yang sama dengan tombol di OMS, dinilai ulang di server dari data terkini.
  const alasan = checkMengantarAwbBlockReason(order)
  if (alasan) {
    return NextResponse.json({ error: alasan, code: 'CHECK_AWB_NOT_ALLOWED' }, { status: 409 })
  }

  const hasil = await lookupAndRecordAwb(order)

  await logAdminActivity({
    action: 'shipment.check_awb',
    entityType: 'order',
    entityId: invoice,
    entityLabel: invoice,
    details: {
      hasil: hasil.status,
      mengantarOrderId: order.mengantarOrderId ?? null,
      ...('trackingNumber' in hasil ? { resi: hasil.trackingNumber } : {}),
    },
  })

  switch (hasil.status) {
    case 'RECORDED':
      revalidatePath('/oms/dashboard/orders')
      return NextResponse.json({
        invoice,
        found: true,
        trackingNumber: hasil.trackingNumber,
        courier: hasil.courier,
        service: hasil.service,
      })
    case 'NO_AWB':
      return NextResponse.json({
        invoice,
        found: false,
        isPaid: hasil.isPaid,
        message:
          hasil.isPaid === false
            ? 'Pesanan di Mengantar masih Belum Dibayar. Isi saldo, lalu tekan "Bayar & terbitkan resi".'
            : 'Pesanan sudah dibayar di Mengantar tapi resinya belum terbit. Coba cek lagi beberapa menit lagi.',
      })
    case 'TAKEN':
      return NextResponse.json(
        { error: 'Pesanan ini baru saja mendapat resi atau berubah keadaan. Muat ulang halaman.', code: 'CHECK_AWB_TAKEN' },
        { status: 409 },
      )
    case 'SAVE_ERROR':
      return NextResponse.json(
        { error: `Resi ${hasil.trackingNumber} ditemukan tapi gagal disimpan. Catat resinya manual.` },
        { status: 500 },
      )
    case 'LOOKUP_FAILED':
      return NextResponse.json({ error: hasil.message, code: 'CHECK_AWB_LOOKUP_FAILED' }, { status: 502 })
  }
}
