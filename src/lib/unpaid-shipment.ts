// src/lib/unpaid-shipment.ts
// Penyelesaian pesanan yang tertahan karena SALDO MENGANTAR KURANG (MGT-91): mencatat resi yang
// sudah terbit di Mengantar ke pesanan kita. Dipakai dua tombol OMS:
//   - "Cek resi di Mengantar"   → POST /api/oms/shipments/check-awb  (baca saja, gratis)
//   - "Bayar & terbitkan resi"  → POST /api/oms/shipments/pay-unpaid (bayar lalu catat)
// SERVER ONLY. Satu implementasi supaya kedua jalur mencatat resi dengan cara yang sama.

import 'server-only'

import { recordManualShipment } from '@/lib/mock-db/orders'
import { lookupMengantarOrder } from '@/lib/mengantar-order-lookup'
import { courierDisplayName, courierIdFromLabel } from '@/lib/mengantar-estimate'
import type { Order } from '@/types/order'

export type AwbRecordOutcome =
  | { status: 'RECORDED'; trackingNumber: string; courier: string; service: string }
  | { status: 'NO_AWB'; isPaid: boolean | null } // pesanan ada di Mengantar, resi belum terbit
  | { status: 'TAKEN' } // pesanan sudah ber-resi / berubah keadaan sejak dibaca
  | { status: 'SAVE_ERROR'; trackingNumber: string }
  | { status: 'LOOKUP_FAILED'; message: string }

// Mencatat resi ke pesanan lewat jalur "Catat resi manual" (compare-and-swap: hanya pesanan yang
// masih tanpa resi; status tetap Diproses sampai kurir memindai paket).
export async function recordAwb(
  order: Order,
  trackingNumber: string,
  serviceCode?: string,
  mengantarObjectId?: string,
): Promise<AwbRecordOutcome> {
  const courier = courierDisplayName(courierIdFromLabel(order.logistics?.courier))
  const service = serviceCode ?? 'REG'
  const simpan = await recordManualShipment(order.orderId, {
    courier,
    service,
    trackingNumber,
    keepPickup: true,
    ...(mengantarObjectId ? { mengantarObjectId } : {}),
  })
  if (simpan === 'TAKEN') return { status: 'TAKEN' }
  if (simpan === 'ERROR') return { status: 'SAVE_ERROR', trackingNumber }
  return { status: 'RECORDED', trackingNumber, courier, service }
}

// Membaca pesanan di Mengantar lewat ORDER_ID (GET, gratis) lalu mencatat resinya bila sudah ada.
export async function lookupAndRecordAwb(order: Order): Promise<AwbRecordOutcome> {
  if (!order.mengantarOrderId) {
    return { status: 'LOOKUP_FAILED', message: 'Nomor pesanan Mengantar (ORDER_ID) tidak tersimpan.' }
  }
  const hasil = await lookupMengantarOrder(order.mengantarOrderId)
  if (!hasil.ok) {
    const message =
      hasil.reason === 'not-found'
        ? `Pesanan ${order.mengantarOrderId} tidak ditemukan di Mengantar. Mungkin sudah dihapus — cek dashboard Mengantar.`
        : hasil.reason === 'not-configured'
          ? 'Kunci API Mengantar belum dipasang di server ini.'
          : 'Gagal menghubungi Mengantar. Coba lagi sebentar lagi.'
    return { status: 'LOOKUP_FAILED', message }
  }
  const doc = hasil.doc
  if (!doc.trackingNumber) return { status: 'NO_AWB', isPaid: doc.isPaid ?? null }
  return recordAwb(order, doc.trackingNumber, doc.serviceCode, doc.mengantarObjectId)
}
