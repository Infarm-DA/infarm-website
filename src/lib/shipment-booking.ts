// src/lib/shipment-booking.ts
// Orkestrasi booking kurir SETELAH pembayaran sukses: panggil Mengantar → catat hasil ke pesanan.
// SERVER ONLY (mengimpor mengantar-shipment yang memegang API key).
//
// Dipisah dari route webhook Xendit supaya SATU implementasi dipakai dua pemicu:
//   1. POST /api/webhooks/xendit  → pembayaran nyata
//   2. POST /api/dev/simulate-payment → simulasi saat Xendit belum aktif (dev-only)
//   3. POST /api/oms/shipments/rebook → tombol "Booking ulang" admin di OMS (sejak 10 Nov 2026)
// Kalau logikanya diduplikasi di dua tempat, jalur simulasi akan perlahan menyimpang dari jalur
// nyata dan pengujian berhenti bermakna.

import 'server-only'
import { revalidatePath } from 'next/cache'
import { courierDisplayName, courierIdFromLabel } from '@/lib/mengantar-estimate'
import { createShipmentOrder } from '@/lib/mengantar-shipment'
import {
  claimShipmentBooking,
  deferShipment,
  getOrderByOrderId,
  readDeferredShipments,
  readShipmentAttempt,
  setShipmentAttempt,
  updateShipment,
} from '@/lib/mock-db/orders'
import { shipmentIdempotencyKey, shouldRotateIdempotencyKey } from '@/lib/mengantar-idempotency'
import { getPickupHolidays, getPickupSchedule } from '@/lib/mock-db/settings'
import { isWithinBookingWindow, resolvePickupDate, toHolidaySet } from '@/lib/pickup-schedule'
import type { Order } from '@/types/order'

// Ringkasan hasil untuk log & badan respons. Bukan untuk ditampilkan ke pembeli.
export type BookingOutcome =
  | { status: 'BOOKED'; trackingNumber: string; service: string }
  | { status: 'ALREADY_BOOKED'; trackingNumber?: string }
  // Tanggal jemput di luar jendela H+0..H+2 Mengantar — dibooking cron mengantar-pickup nanti.
  | { status: 'DEFERRED'; pickupDate: string }
  // Pemicu lain sedang/sudah membooking pesanan ini (kunci BOOKING dipegang pihak lain).
  | { status: 'IN_PROGRESS' }
  | { status: 'FAILED'; reason: string; detail: string }
  // Resi terbit di Mengantar tapi gagal tercatat di DB — paling berbahaya, tak ada jejak.
  | { status: 'BOOKED_BUT_NOT_SAVED'; trackingNumber: string }

// Membuat shipment kurir pilihan pembeli untuk pesanan yang SUDAH lunas, lalu mencatat hasilnya.
//
// Sengaja TIDAK melempar: pemanggilnya adalah jalur webhook yang wajib tetap membalas 2xx.
// Kegagalan booking BUKAN alasan menggagalkan callback pembayaran — uangnya sudah masuk dan sudah
// tercatat; mengulang callback tak akan memperbaiki alamat yang salah, hanya menumpuk percobaan.
export async function bookShipmentForPaidOrder(
  order: Order,
  logPrefix: string,
): Promise<BookingOutcome> {
  const invoice = order.orderId

  // Idempoten: callback bisa datang berulang, dan resi yang sudah terbit tak boleh diganti resi
  // baru — paket fisiknya sudah berlabel yang lama.
  if (order.shipmentStatus === 'BOOKED' || order.trackingNumber) {
    console.log(`${logPrefix} invoice=${invoice} sudah punya resi — booking dilewati`)
    return {
      status: 'ALREADY_BOOKED',
      ...(order.trackingNumber ? { trackingNumber: order.trackingNumber } : {}),
    }
  }

  // Mengantar hanya menerima penjemputan H+0..H+2. Tanggal jemputnya dihitung dengan aturan yang
  // SAMA dengan slot yang akan dipakai createShipmentOrder (libur admin, jam & cutoff per ekspedisi).
  // Di luar jendela → ditunda, bukan dikirim lalu ditolak 400 menjadi "Booking gagal" (MGT-85).
  const deferredTo = await pickupDateOutsideWindow(order)
  if (deferredTo) {
    const deferral = await deferShipment(invoice, deferredTo)
    if (deferral === 'DEFERRED') {
      console.log(`${logPrefix} invoice=${invoice} jemput ${deferredTo} di luar jendela H+2 — booking ditunda`)
      revalidatePath('/oms/dashboard/orders')
      return { status: 'DEFERRED', pickupDate: deferredTo }
    }
    if (deferral === 'TAKEN') {
      console.log(`${logPrefix} invoice=${invoice} sedang/sudah dibooking pemicu lain — dilewati`)
      return { status: 'IN_PROGRESS' }
    }
    // UNAVAILABLE (migration belum jalan) → lanjut booking seperti sebelum perbaikan ini.
  }

  // Pemeriksaan di atas membaca `order` yang mungkin sudah basi; kunci ini yang menentukan, karena
  // syaratnya dinilai database saat menulis. Hanya satu pemicu serentak yang lolos ke POST /order.
  const lock = await claimShipmentBooking(invoice)
  if (lock === 'TAKEN') {
    console.log(`${logPrefix} invoice=${invoice} sedang/sudah dibooking pemicu lain — dilewati`)
    return { status: 'IN_PROGRESS' }
  }

  // Lemparan tak terduga (mis. baca produk/slot pickup gagal) tak boleh meninggalkan pesanan
  // terkunci di BOOKING tanpa penjelasan: dicatat FAILED supaya admin melihatnya dan bisa mengulang.
  //
  // Kunci idempotensi Mengantar = invoice + nomor percobaan. Bila booking sebelumnya timeout padahal
  // order sudah terbentuk di Mengantar, kunci yang sama membuat Mengantar mengembalikan order itu —
  // booking ulang tak lagi menerbitkan resi kedua dan memotong saldo dua kali.
  let result: Awaited<ReturnType<typeof createShipmentOrder>>
  let attempt = 0
  try {
    attempt = await readShipmentAttempt(invoice)
    result = await createShipmentOrder(order, { idempotencyKey: shipmentIdempotencyKey(invoice, attempt) })
  } catch (e) {
    result = { ok: false, reason: 'network', detail: `galat tak terduga: ${e instanceof Error ? e.name : 'unknown'}` }
  }

  // Penolakan PASTI → percobaan berikutnya memakai kunci baru (kunci lama hanya memutar ulang
  // penolakannya). Hasil tak pasti → kunci dipertahankan. Lihat shouldRotateIdempotencyKey.
  if (!result.ok && shouldRotateIdempotencyKey(result.reason)) {
    await setShipmentAttempt(invoice, attempt + 1)
  }

  if (!result.ok) {
    // Pembayaran sudah masuk, jadi pesanan TETAP ada. Yang ditandai: perlu tindakan manual admin.
    // Tanpa penandaan ini satu-satunya jejak adalah no_tracking kosong, yang tak bisa dibedakan
    // dari pesanan yang memang belum waktunya dibooking.
    console.error(`${logPrefix} invoice=${invoice} BOOKING GAGAL: ${result.reason} ${result.detail}`)
    await updateShipment(invoice, {
      booked: false,
      error: `${result.reason}: ${result.detail}`,
      ...(result.pickupDate ? { pickupDate: result.pickupDate } : {}),
      ...(result.pickupTimeId ? { pickupTimeId: result.pickupTimeId } : {}),
      ...(result.mengantarObjectId ? { mengantarObjectId: result.mengantarObjectId } : {}),
      ...(result.mengantarOrderId ? { mengantarOrderId: result.mengantarOrderId } : {}),
      ...(result.mengantarBatchId ? { mengantarBatchId: result.mengantarBatchId } : {}),
    })
    revalidatePath('/oms/dashboard/orders')
    return { status: 'FAILED', reason: result.reason, detail: result.detail }
  }

  // nama_ekspedisi & jenis_layanan ditulis ULANG dengan nilai dari Mengantar, supaya kolomnya
  // konsisten dengan kurir yang benar-benar mengangkut — bukan sisa nilai dari pilihan checkout.
  //
  // mengantar* = identitas pengiriman di sisi Mengantar, dibutuhkan untuk MEMBATALKAN penjemputan
  // saat pembatalan pesanan disetujui admin. Sampai 2026-09-09 ketiganya dibuang di sini: nilainya
  // ada di `result`, tak pernah disebut lagi, lalu lenyap begitu fungsi ini selesai. Akibatnya
  // pembatalan penjemputan tak bisa otomatis — DELETE /order tidak menerima nomor resi.
  const saved = await updateShipment(invoice, {
    booked: true,
    trackingNumber: result.trackingNumber,
    courier: courierDisplayName(courierIdFromLabel(order.logistics?.courier)),
    service: result.serviceCode,
    pickupDate: result.pickupDate,
    pickupTimeId: result.pickupTimeId,
    ...(result.mengantarObjectId ? { mengantarObjectId: result.mengantarObjectId } : {}),
    ...(result.mengantarOrderId ? { mengantarOrderId: result.mengantarOrderId } : {}),
    ...(result.mengantarBatchId ? { mengantarBatchId: result.mengantarBatchId } : {}),
  })

  if (!saved) {
    console.error(
      `${logPrefix} invoice=${invoice} RESI TERBIT (${result.trackingNumber}) TAPI GAGAL DISIMPAN — catat manual`,
    )
    return { status: 'BOOKED_BUT_NOT_SAVED', trackingNumber: result.trackingNumber }
  }

  console.log(`${logPrefix} invoice=${invoice} resi ${result.trackingNumber} (${result.serviceCode})`)
  revalidatePath('/oms/dashboard/orders')
  return { status: 'BOOKED', trackingNumber: result.trackingNumber, service: result.serviceCode }
}

// Membooking pesanan yang booking kurirnya DITUNDA (DEFERRED). Dipanggil cron mengantar-pickup tiap
// pagi; bookShipmentForPaidOrder menilai ulang jendelanya, jadi pesanan yang tanggalnya masih jauh
// cukup tetap DEFERRED sampai pagi berikutnya. Berurutan, bukan paralel: jumlahnya kecil (hanya
// pesanan menjelang libur panjang) dan tiap booking bisa membuat slot pickup baru di Mengantar.
export async function bookDeferredShipments(
  logPrefix: string,
): Promise<Array<{ orderId: string; status: BookingOutcome['status'] }>> {
  const invoices = await readDeferredShipments()
  const hasil: Array<{ orderId: string; status: BookingOutcome['status'] }> = []
  for (const invoice of invoices) {
    const order = await getOrderByOrderId(invoice)
    if (!order) continue
    const outcome = await bookShipmentForPaidOrder(order, logPrefix)
    hasil.push({ orderId: invoice, status: outcome.status })
  }
  return hasil
}

// Tanggal jemput (YYYY-MM-DD WIB) bila masih di luar jendela booking Mengantar, atau null bila boleh
// dibooking sekarang. Gagal membaca pengaturan → null: lebih baik mencoba booking (kegagalannya
// terlihat sebagai "Booking gagal") daripada menunda tanpa dasar.
async function pickupDateOutsideWindow(order: Order): Promise<string | null> {
  try {
    const [holidays, schedule] = await Promise.all([getPickupHolidays().then(toHolidaySet), getPickupSchedule()])
    const resolved = resolvePickupDate(Date.now(), holidays, schedule, courierIdFromLabel(order.logistics?.courier))
    return isWithinBookingWindow(resolved.today, resolved.date) ? null : resolved.date
  } catch {
    return null
  }
}
