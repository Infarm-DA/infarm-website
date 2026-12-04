// src/app/api/oms/shipments/pay-unpaid/route.ts
// "Bayar & terbitkan resi": membayar pesanan Mengantar yang Belum Dibayar (saldo kurang saat booking,
// MGT-91) langsung dari OMS, lalu mencatat resinya. Wajib sesi admin (bukan staff).
//
// ── Kenapa endpoint ini ada (lapis 1, keputusan pemilik 4 Des 2026) ──
// Jalur lama menyuruh CS membuka dashboard Mengantar untuk membayar. Di sana CS bisa saja membuat
// pesanan BARU padahal pesanan Belum Dibayar yang lama masih ada → kirim/resi ganda. Dengan tombol
// ini admin cukup: isi saldo → klik satu tombol. Dashboard Mengantar tak perlu dibuka.
//
// ── ⚠️ Biaya ──
// POST /order/pay-unpaid MEMOTONG SALDO sebesar ongkir pesanan itu — ongkir yang memang terutang.
// Pengamannya: peran admin, konfirmasi di UI, mengantarWriteHost() (host produksi hanya dari
// deployment produksi), dan sifat endpoint Mengantar sendiri: tak pernah membuat pesanan baru,
// batch yang sudah lunas dilewati (tak ditagih dua kali), saldo kurang → tak ada yang dibayar.

import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireAdminRole } from '@/lib/oms-guard'
import { logAdminActivity } from '@/lib/admin-activity'
import { getOrderByOrderId } from '@/lib/mock-db/orders'
import { normalizeInvoiceId } from '@/lib/invoice-id'
import { payUnpaidBlockReason } from '@/lib/shipment-actions'
import { payUnpaidBatch } from '@/lib/mengantar-pay-unpaid'
import { courierIdFromLabel } from '@/lib/mengantar-estimate'
import { lookupAndRecordAwb, recordAwb, type AwbRecordOutcome } from '@/lib/unpaid-shipment'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 45

export async function POST(request: Request) {
  const denied = await requireAdminRole('Akun Anda tidak berwenang membayar pengiriman.')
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
  const alasan = payUnpaidBlockReason(order)
  if (alasan || !order.mengantarBatchId) {
    return NextResponse.json({ error: alasan ?? 'Batch Mengantar tak tersimpan.', code: 'PAY_UNPAID_NOT_ALLOWED' }, { status: 409 })
  }

  const courier = courierIdFromLabel(order.logistics?.courier)
  const bayar = await payUnpaidBatch(courier, order.mengantarBatchId)

  // Hasil pencatatan resi. Satu batch booking kita = satu pesanan, jadi tepat satu resi langsung
  // dicatat. Selain itu (0 resi: batch sudah lunas; >1: tak terduga; tak ada yang dibayar; timeout)
  // resinya dibaca ulang lewat ORDER_ID — sumber yang pasti milik pesanan INI.
  let catat: AwbRecordOutcome | null = null
  if (bayar.ok && bayar.trackingNumbers.length === 1) {
    catat = await recordAwb(order, bayar.trackingNumbers[0])
  } else if (bayar.ok || bayar.reason === 'nothing-to-pay' || bayar.reason === 'network') {
    catat = await lookupAndRecordAwb(order)
  }

  // Dicatat apa pun hasilnya: tiap percobaan yang sampai ke sini berpotensi memotong saldo Mengantar.
  await logAdminActivity({
    action: 'shipment.pay_unpaid',
    entityType: 'order',
    entityId: invoice,
    entityLabel: invoice,
    details: {
      bayar: bayar.ok ? `dibayar (${bayar.trackingNumbers.length} resi)` : bayar.reason,
      catat: catat?.status ?? null,
      batchId: order.mengantarBatchId,
      kurir: courier,
      ...(catat && 'trackingNumber' in catat ? { resi: catat.trackingNumber } : {}),
    },
  })

  if (catat?.status === 'RECORDED') {
    revalidatePath('/oms/dashboard/orders')
    return NextResponse.json({
      invoice,
      paid: true,
      trackingNumber: catat.trackingNumber,
      courier: catat.courier,
      service: catat.service,
    })
  }
  if (catat?.status === 'TAKEN') {
    return NextResponse.json(
      { error: 'Pesanan ini baru saja mendapat resi atau berubah keadaan. Muat ulang halaman.', code: 'PAY_UNPAID_TAKEN' },
      { status: 409 },
    )
  }
  if (catat?.status === 'SAVE_ERROR') {
    return NextResponse.json(
      { error: `Sudah dibayar, resi ${catat.trackingNumber} terbit, tapi gagal disimpan. Catat resinya manual.` },
      { status: 500 },
    )
  }
  if (catat?.status === 'NO_AWB') {
    return NextResponse.json(
      {
        error:
          catat.isPaid === false
            ? 'Pesanan di Mengantar masih Belum Dibayar. Pastikan saldo cukup, lalu coba lagi.'
            : 'Sudah dibayar di Mengantar, tapi resinya belum terbit. Tekan "Cek resi di Mengantar" beberapa menit lagi.',
        code: 'PAY_UNPAID_NO_AWB',
      },
      { status: 409 },
    )
  }
  if (catat?.status === 'LOOKUP_FAILED') {
    return NextResponse.json({ error: catat.message, code: 'PAY_UNPAID_LOOKUP_FAILED' }, { status: 502 })
  }

  // Pembayaran ditolak (saldo masih kurang, batch tak ditemukan, API key tak berhak, lingkungan diblokir)
  const pesan = bayar.ok ? 'Pembayaran tak menghasilkan resi.' : bayar.message
  return NextResponse.json(
    { error: pesan, code: bayar.ok ? 'PAY_UNPAID_NO_AWB' : `PAY_UNPAID_${bayar.reason.toUpperCase().replace(/-/g, '_')}` },
    { status: !bayar.ok && bayar.reason === 'balance-not-enough' ? 402 : 409 },
  )
}
