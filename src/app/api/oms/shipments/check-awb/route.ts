// src/app/api/oms/shipments/check-awb/route.ts
// "Cek resi di Mengantar": untuk pesanan Lunas yang booking-nya tertahan karena SALDO MENGANTAR
// KURANG (shipment_error 'unpaid-balance', MGT-91). Wajib sesi admin (bukan staff).
//
// ── Kenapa endpoint ini ada ──
// Saat saldo kurang, Mengantar tetap membuat pesanannya tapi berstatus Belum Dibayar, tanpa resi.
// Setelah admin mengisi saldo dan menekan "Bayar Pesanan" di dashboard Mengantar, resinya terbit di
// sana — tapi tak pernah sampai ke kita: webhook status mencari pesanan lewat RESI, yang belum kita
// punya. Sebelumnya satu-satunya jalan adalah menyalin resi dari dashboard ("Catat resi manual"),
// dan "Booking ulang" justru berbahaya (memutar ulang jawaban tanpa resi, atau membuat pesanan kedua).
//
// ── Biaya: NOL ──
// Hanya GET /order?order_id= — operasi BACA, gratis, tanpa efek samping. Tak ada POST /order dan
// tak ada pembayaran lewat API ("Pay unpaid" Mengantar SENGAJA tak dipakai: itu memotong saldo).

import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireAdminRole } from '@/lib/oms-guard'
import { logAdminActivity } from '@/lib/admin-activity'
import { getOrderByOrderId, recordManualShipment } from '@/lib/mock-db/orders'
import { normalizeInvoiceId } from '@/lib/invoice-id'
import { checkMengantarAwbBlockReason } from '@/lib/shipment-actions'
import { lookupMengantarOrder } from '@/lib/mengantar-order-lookup'
import { courierDisplayName, courierIdFromLabel } from '@/lib/mengantar-estimate'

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
  if (alasan || !order.mengantarOrderId) {
    return NextResponse.json({ error: alasan ?? 'ORDER_ID Mengantar tak tersimpan.', code: 'CHECK_AWB_NOT_ALLOWED' }, { status: 409 })
  }

  const hasil = await lookupMengantarOrder(order.mengantarOrderId)
  if (!hasil.ok) {
    const pesan =
      hasil.reason === 'not-found'
        ? `Pesanan ${order.mengantarOrderId} tidak ditemukan di Mengantar. Mungkin sudah dihapus — cek dashboard Mengantar.`
        : hasil.reason === 'not-configured'
          ? 'Kunci API Mengantar belum dipasang di server ini.'
          : 'Gagal menghubungi Mengantar. Coba lagi sebentar lagi.'
    return NextResponse.json({ error: pesan, code: 'CHECK_AWB_LOOKUP_FAILED' }, { status: 502 })
  }

  const doc = hasil.doc
  if (!doc.trackingNumber) {
    // Masih Belum Dibayar, atau sudah dibayar tapi resi belum terbit (kurir memprosesnya beberapa saat).
    const pesan =
      doc.isPaid === false
        ? 'Pesanan di Mengantar masih Belum Dibayar. Isi saldo, klik Bayar Pesanan di dashboard Mengantar, lalu cek lagi.'
        : 'Pesanan sudah dibayar di Mengantar tapi resinya belum terbit. Coba cek lagi beberapa menit lagi.'
    await logAdminActivity({
      action: 'shipment.check_awb',
      entityType: 'order',
      entityId: invoice,
      entityLabel: invoice,
      details: { hasil: 'belum-ada-resi', mengantarOrderId: order.mengantarOrderId, isPaid: doc.isPaid ?? null },
    })
    return NextResponse.json({ invoice, found: false, isPaid: doc.isPaid ?? null, message: pesan })
  }

  // Resi ditemukan → dicatat lewat jalur yang sama dengan "Catat resi manual" (compare-and-swap:
  // hanya menimpa pesanan yang masih tanpa resi; status tetap Diproses sampai kurir memindai).
  const courier = courierDisplayName(courierIdFromLabel(order.logistics?.courier))
  const service = doc.serviceCode ?? 'REG'
  const simpan = await recordManualShipment(invoice, {
    courier,
    service,
    trackingNumber: doc.trackingNumber,
    ...(doc.mengantarObjectId ? { mengantarObjectId: doc.mengantarObjectId } : {}),
  })
  if (simpan === 'TAKEN') {
    return NextResponse.json(
      { error: 'Pesanan ini baru saja mendapat resi atau berubah keadaan. Muat ulang halaman.', code: 'CHECK_AWB_TAKEN' },
      { status: 409 },
    )
  }
  if (simpan === 'ERROR') {
    return NextResponse.json(
      { error: `Resi ${doc.trackingNumber} ditemukan tapi gagal disimpan. Catat resinya manual.` },
      { status: 500 },
    )
  }

  await logAdminActivity({
    action: 'shipment.check_awb',
    entityType: 'order',
    entityId: invoice,
    entityLabel: invoice,
    details: { hasil: 'resi-tercatat', resi: doc.trackingNumber, mengantarOrderId: order.mengantarOrderId },
  })

  revalidatePath('/oms/dashboard/orders')
  return NextResponse.json({ invoice, found: true, trackingNumber: doc.trackingNumber, courier, service })
}
