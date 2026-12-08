// src/lib/mock-db/orders-shipment.ts
// Pengiriman: hasil booking kurir, resi manual, klaim & penundaan booking, nomor percobaan
// (kunci idempotensi), pembatalan penjemputan, dan pemulihan identitas Mengantar.
// Dipecah dari orders.ts (audit kerapian 16 Nov 2026) — isi fungsi tidak berubah.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import type { Order } from '@/types/order'
import {
  OrderRow,
  PAYMENT_TO_DB,
  STATUS_TO_DB,
  isUnknownColumnError,
} from '@/lib/mock-db/orders-shared'
import { SHIPMENT_BOOKING_STALE_MS } from '@/lib/shipment-actions'
import {
  getOrderByOrderId,
} from '@/lib/mock-db/orders-read'

// === Hasil booking kurir (shipment) ===

// Menandai hasil booking kurir pada sebuah pesanan.
//
// `booked` memisahkan dua jalur yang efeknya sangat berbeda bagi admin:
//   - berhasil → resi + ekspedisi + layanan tersimpan, shipment_error DIKOSONGKAN (percobaan
//     sebelumnya yang gagal tak boleh terus tampil sebagai peringatan setelah berhasil).
//   - gagal    → shipment_status 'FAILED' + alasannya, dan resi TIDAK disentuh. Pembayaran sudah
//     masuk, jadi pesanannya tetap ada; yang ditandai adalah bahwa ia butuh tindakan manual.
//
// Status alur pesanan (`order_status`) TIDAK diubah di sini — itu wewenang updateOrderStatus.
// Booking berhasil tidak sama dengan barang sudah dikirim; kurir baru menjemput nanti.
//
// Ketiga identitas Mengantar OPSIONAL: booking yang berhasil tanpa salah satunya tetap disimpan,
// karena resinya sudah terbit dan paketnya tetap akan dijemput. Yang hilang hanya kemampuan
// membatalkan penjemputan TANPA pencarian balik dari resi.
export type ShipmentUpdate =
  | {
      booked: true
      trackingNumber: string
      courier: string
      service: string
      mengantarObjectId?: string // _id — dipakai DELETE /order
      mengantarOrderId?: string // ORDER_ID — alternatifnya
      mengantarBatchId?: string // batch_id — dipakai DELETE /batch
      pickupDate?: string // YYYY-MM-DD (WIB) — jadwal kurir datang ke gudang
      pickupTimeId?: string // slot Mengantar yang dipakai
    }
  | {
      booked: false
      error: string
      // Hanya untuk unpaid-balance: pesanan sudah ada di Mengantar walau tanpa resi. Disimpan
      // supaya "Cek resi di Mengantar" bisa mencarinya lewat ORDER_ID (GET /order?order_id=).
      mengantarObjectId?: string
      mengantarOrderId?: string
      mengantarBatchId?: string
      pickupDate?: string // slot jemput pesanan itu; dipakai lagi saat resinya terbit
      pickupTimeId?: string
    }

export async function updateShipment(
  orderId: string,
  update: ShipmentUpdate,
): Promise<Order | null> {
  const supabase = createAdminClient()
  const patch: Record<string, string | null> = {}

  if (update.booked) {
    patch.shipment_status = 'BOOKED'
    patch.shipment_error = null
    patch.shipment_booked_at = new Date().toISOString()
    patch.no_tracking = update.trackingNumber
    patch.nama_ekspedisi = update.courier
    patch.jenis_layanan = update.service
    // Identitas pembatalan Mengantar. Hanya ditulis bila ada — menulis null akan MENGHAPUS nilai
    // yang mungkin sudah diisi backfill, dan booking ulang atas pesanan yang sudah ber-resi memang
    // sudah dicegah di hulu (bookShipmentForPaidOrder), jadi tak ada alasan menimpanya dengan kosong.
    if (update.pickupDate) patch.pickup_date = update.pickupDate
    if (update.pickupTimeId) patch.pickup_time_id = update.pickupTimeId
    if (update.mengantarObjectId) patch.mengantar_order_object_id = update.mengantarObjectId
    if (update.mengantarOrderId) patch.mengantar_order_id = update.mengantarOrderId
    if (update.mengantarBatchId) patch.mengantar_batch_id = update.mengantarBatchId
  } else {
    patch.shipment_status = 'FAILED'
    // Dipotong agar satu respons pihak ketiga yang panjang tak membengkakkan baris pesanan.
    patch.shipment_error = update.error.slice(0, 500)
    if (update.pickupDate) patch.pickup_date = update.pickupDate
    if (update.pickupTimeId) patch.pickup_time_id = update.pickupTimeId
    if (update.mengantarObjectId) patch.mengantar_order_object_id = update.mengantarObjectId
    if (update.mengantarOrderId) patch.mengantar_order_id = update.mengantarOrderId
    if (update.mengantarBatchId) patch.mengantar_batch_id = update.mengantarBatchId
  }

  let { data, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('nomor_invoice', orderId)
    .select('id')
    .maybeSingle()

  // Jaring pengaman bila kolom tambahan belum di-migrate: ulangi hanya dengan kolom inti supaya
  // resi tetap tersimpan (yang paling berguna bagi pembeli), bukan gagal total.
  // PGRST204 = kolom tak dikenal PostgREST; 42703 = kolom tak ada di Postgres.
  //
  // Dua rombongan kolom yang bisa belum ada, dan keduanya dibuang sekaligus karena PostgREST hanya
  // menyebut kolom PERTAMA yang tak dikenalnya — mencoba menebak rombongan mana yang bermasalah
  // berarti bisa dua kali gagal untuk satu booking:
  //   shipment_*      (status/error/booked_at)
  //   mengantar_*     (_id/ORDER_ID/batch_id — migration 20260909120000)
  if (error?.code === 'PGRST204' || error?.code === '42703') {
    console.error(
      `${'[orders]'} kolom shipment_*/mengantar_* belum di-migrate — status booking & identitas pembatalan ${orderId} tidak tercatat (${error.message})`,
    )
    const fallback = { ...patch }
    delete fallback.shipment_status
    delete fallback.shipment_error
    delete fallback.shipment_booked_at
    delete fallback.mengantar_order_object_id
    delete fallback.mengantar_order_id
    delete fallback.mengantar_batch_id
    delete fallback.pickup_date // migration 20261009120000
    delete fallback.pickup_time_id
    if (Object.keys(fallback).length === 0) return getOrderByOrderId(orderId)
    ;({ data, error } = await supabase
      .from('orders')
      .update(fallback)
      .eq('nomor_invoice', orderId)
      .select('id')
      .maybeSingle())
  }

  if (error) {
    console.error('Gagal menyimpan hasil booking kurir:', error.message)
    return null
  }
  if (!data) return null

  return getOrderByOrderId(orderId)
}

// === Resi dicatat manual oleh admin ===

// Hasil `recordManualShipment`: SAVED = tersimpan; TAKEN = pesanan sudah ber-resi/berubah keadaan
// sejak dibaca (mis. booking otomatis selesai lebih dulu); ERROR = galat database.
export type ManualShipmentSave = 'SAVED' | 'TAKEN' | 'ERROR'

// Mencatat resi paket yang dibooking di luar sistem (dashboard Mengantar). Status pesanan TIDAK
// diubah — tetap Diproses sampai kurir memindai paket (sync-tracking yang menaikkannya).
//
// Compare-and-swap: hanya menulis bila pesanan masih tanpa resi dan shipment_status masih salah
// satu keadaan "belum ber-resi". Kalau booking otomatis (webhook/cron/booking ulang) selesai di
// antara admin membuka form dan menyimpan, resi sistem yang menang dan admin mendapat TAKEN.
//
// pickup_date selalu ditulis (null bila tak diisi): pesanan DEFERRED membawa tanggal tunda yang
// tak berlaku lagi setelah dibooking manual, dan tanggal basi memicu alarm jemput terlewat palsu.
// Kecuali `keepPickup`: pesanan saldo kurang (MGT-91) dibayar, bukan dibooking ulang, jadi slot
// jemput dari booking awalnya tetap berlaku. Menghapusnya membuat paket hilang dari kartu Penjemputan.
export async function recordManualShipment(
  orderId: string,
  input: {
    courier: string
    service: string
    trackingNumber: string
    pickupDate?: string
    mengantarObjectId?: string
    keepPickup?: boolean
  },
): Promise<ManualShipmentSave> {
  const supabase = createAdminClient()
  const patch: Record<string, string | null> = {
    shipment_status: 'BOOKED',
    shipment_error: null,
    shipment_booked_at: new Date().toISOString(),
    no_tracking: input.trackingNumber,
    nama_ekspedisi: input.courier,
    jenis_layanan: input.service,
    ...(input.keepPickup ? {} : { pickup_date: input.pickupDate ?? null, pickup_time_id: null }),
  }
  if (input.mengantarObjectId) patch.mengantar_order_object_id = input.mengantarObjectId

  const { data, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('nomor_invoice', orderId)
    .is('no_tracking', null)
    .or(
      'shipment_status.is.null,shipment_status.eq.FAILED,shipment_status.eq.DEFERRED,shipment_status.eq.BOOKING',
    )
    .select('id')
    .maybeSingle()

  if (error) {
    console.error(`[orders] gagal mencatat resi manual ${orderId}:`, error.message)
    return 'ERROR'
  }
  return data ? 'SAVED' : 'TAKEN'
}

// Hasil `claimShipmentBooking`:
//   CLAIMED     → pemanggil ini satu-satunya yang boleh memanggil POST /order sekarang.
//   TAKEN       → pemanggil lain sedang/sudah membooking (BOOKING/BOOKED, atau resi sudah ada).
//   UNAVAILABLE → kunci tak bisa dipasang (migration BOOKING belum dijalankan, atau DB galat).
//                 Booking tetap boleh jalan — lapis pertama (claimPaidTransition) masih menjaga
//                 jalur webhook, dan menahan booking pesanan yang sudah dibayar jauh lebih mahal.
export type ShipmentBookingClaim = 'CLAIMED' | 'TAKEN' | 'UNAVAILABLE'

// Filter PostgREST: pesanan boleh dikunci/ditunda bila belum pernah dibooking, gagal, ditunda, atau
// kunci BOOKING-nya sudah basi. Kunci tanpa cap waktu (sebelum migration) TIDAK termasuk.
function bookingClaimableFilter(nowMs: number): string {
  const basi = new Date(nowMs - SHIPMENT_BOOKING_STALE_MS).toISOString()
  return (
    'shipment_status.is.null,shipment_status.eq.FAILED,shipment_status.eq.DEFERRED,' +
    `and(shipment_status.eq.BOOKING,shipment_booking_started_at.lt."${basi}")`
  )
}

// Mengunci pesanan untuk booking kurir: shipment_status → 'BOOKING', hanya bila belum ber-resi dan
// belum pernah dibooking (NULL), gagal sebelumnya (FAILED, booking ulang), atau ditunda (DEFERRED,
// dibooking cron setelah tanggal jemputnya masuk jendela Mengantar).
//
// Lapis KEDUA penjaga booking ganda. Lapis pertama (claimPaidTransition) hanya melindungi jalur
// webhook; kunci ini melindungi SETIAP pemicu booking, termasuk simulate-payment dan booking ulang
// yang kelak dipicu admin, karena syaratnya dinilai database dalam satu UPDATE.
//
// Pesanan yang tertinggal di BOOKING (fungsi mati di tengah panggilan) tetap terlihat: daftar
// masalah OMS menandai pesanan lunas tanpa resi yang bukan FAILED sebagai "lunas_tanpa_resi".
//
// ── Masa berlaku kunci (audit U5, migration 20261119120000) ──
// Kunci dicap waktu (shipment_booking_started_at). Kunci BOOKING yang lebih tua dari
// SHIPMENT_BOOKING_STALE_MS boleh diambil alih — oleh webhook kiriman ulang atau tombol Booking ulang.
// Tanpa itu pesanan yang fungsinya mati di tengah booking terkunci selamanya. Mengambil alih aman dari
// resi ganda: POST /order memakai kunci idempotensi invoice + shipment_attempt, dan nomor percobaan
// hanya naik setelah penolakan PASTI, jadi pengambil alih mengirim kunci yang sama dengan pemanggil
// yang mati dan Mengantar mengembalikan order yang sudah terbentuk.
export async function claimShipmentBooking(orderId: string, nowMs: number = Date.now()): Promise<ShipmentBookingClaim> {
  const supabase = createAdminClient()
  let { data, error } = await supabase
    .from('orders')
    .update({ shipment_status: 'BOOKING', shipment_booking_started_at: new Date(nowMs).toISOString() })
    .eq('nomor_invoice', orderId)
    .is('no_tracking', null)
    .or(bookingClaimableFilter(nowMs))
    .select('id')
    .maybeSingle()

  // Kolom belum di-migrate → kunci lama tanpa masa berlaku (perilaku sebelum U5).
  if (error && isUnknownColumnError(error)) {
    console.warn(`[orders] shipment_booking_started_at belum di-migrate (${error.message}) — kunci booking tanpa masa berlaku`)
    ;({ data, error } = await supabase
      .from('orders')
      .update({ shipment_status: 'BOOKING' })
      .eq('nomor_invoice', orderId)
      .is('no_tracking', null)
      .or('shipment_status.is.null,shipment_status.eq.FAILED,shipment_status.eq.DEFERRED')
      .select('id')
      .maybeSingle())
  }

  if (error) {
    // 23514 = constraint belum mengenal 'BOOKING' → migration 20261005120000 belum dijalankan.
    if (error.code === '23514') {
      console.error(
        `[orders] kunci booking ${orderId} DITOLAK constraint — jalankan migration 20261005120000_shipment_status_booking.sql. Booking dilanjutkan tanpa kunci.`,
      )
    } else {
      console.error(`[orders] kunci booking ${orderId} gagal dipasang (${error.message}) — booking dilanjutkan tanpa kunci`)
    }
    return 'UNAVAILABLE'
  }
  return data ? 'CLAIMED' : 'TAKEN'
}

// === Nomor percobaan booking (kunci idempotensi Mengantar) ===

// Membaca orders.shipment_attempt — bagian dari kunci idempotensi POST /order
// (lib/mengantar-idempotency.ts). Dibaca SEGAR setelah kunci BOOKING dipegang, bukan dari objek
// pesanan pemanggil yang bisa sudah basi.
//
// Kolom belum ada (migration 20261110120000 belum dijalankan) atau galat → 0. Aman: kunci tetap
// dikirim, jadi booking ganda tetap tercegah; yang hilang hanya kemampuan mengganti kunci setelah
// penolakan pasti (booking ulang hari itu akan memutar ulang penolakan yang sama).
export async function readShipmentAttempt(orderId: string): Promise<number> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('shipment_attempt')
    .eq('nomor_invoice', orderId)
    .maybeSingle()
  if (error) {
    console.error(`[orders] shipment_attempt ${orderId} tak terbaca (${error.message}) — dianggap 0`)
    return 0
  }
  const nilai = (data as { shipment_attempt?: number | null } | null)?.shipment_attempt
  return typeof nilai === 'number' && nilai > 0 ? nilai : 0
}

// Menulis nomor percobaan berikutnya setelah penolakan PASTI. Dipanggil hanya oleh pemegang kunci
// BOOKING, jadi baca-lalu-tulis di sini tak berlomba dengan pemicu lain. Gagal menulis hanya dicatat:
// akibatnya sebatas booking ulang memakai kunci lama (penolakan diputar ulang), bukan booking ganda.
export async function setShipmentAttempt(orderId: string, attempt: number): Promise<void> {
  const supabase = createAdminClient()
  const { error } = await supabase
    .from('orders')
    .update({ shipment_attempt: attempt })
    .eq('nomor_invoice', orderId)
  if (error) {
    console.error(`[orders] shipment_attempt ${orderId} gagal ditulis (${error.message})`)
  }
}

// === Booking kurir ditunda (di luar jendela H+0..H+2 Mengantar) ===

export type ShipmentDeferral = 'DEFERRED' | 'TAKEN' | 'UNAVAILABLE'

// Menandai booking DITUNDA: shipment_status → 'DEFERRED' + pickup_date = tanggal jemput tujuan.
// Syaratnya sama dengan claimShipmentBooking (belum ber-resi; NULL/FAILED/DEFERRED), jadi pesanan
// yang sedang dibooking pemicu lain tidak ikut ditimpa.
//
// 'UNAVAILABLE' = constraint belum mengenal DEFERRED (migration 20261103120000 belum dijalankan) atau
// galat lain → pemanggil melanjutkan booking seperti biasa, perilaku sebelum perbaikan ini.
// Kunci BOOKING yang basi ikut boleh ditunda (bookingClaimableFilter), supaya pengambil alih kunci
// yang tanggal jemputnya di luar jendela tidak terjebak di BOOKING.
export async function deferShipment(orderId: string, pickupDate: string, nowMs: number = Date.now()): Promise<ShipmentDeferral> {
  const supabase = createAdminClient()
  const tulis = (filter: string) =>
    supabase
      .from('orders')
      .update({ shipment_status: 'DEFERRED', pickup_date: pickupDate, shipment_error: null })
      .eq('nomor_invoice', orderId)
      .is('no_tracking', null)
      .or(filter)
      .select('id')
      .maybeSingle()
  let { data, error } = await tulis(bookingClaimableFilter(nowMs))
  if (error && isUnknownColumnError(error)) {
    ;({ data, error } = await tulis('shipment_status.is.null,shipment_status.eq.FAILED,shipment_status.eq.DEFERRED'))
  }

  if (error) {
    if (error.code === '23514') {
      console.error(
        `[orders] penundaan booking ${orderId} DITOLAK constraint — jalankan migration 20261103120000_shipment_status_deferred.sql. Booking dilanjutkan seperti biasa.`,
      )
    } else {
      console.error(`[orders] penundaan booking ${orderId} gagal ditulis (${error.message}) — booking dilanjutkan seperti biasa`)
    }
    return 'UNAVAILABLE'
  }
  return data ? 'DEFERRED' : 'TAKEN'
}

// Nomor invoice pesanan berjalan yang booking kurirnya ditunda — dibooking cron mengantar-pickup.
// Pesanan yang dibatalkan saat masih DEFERRED tak ikut (order_status bukan PROCESSING).
export async function readDeferredShipments(limit = 100): Promise<string[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice')
    .eq('shipment_status', 'DEFERRED')
    .eq('order_status', STATUS_TO_DB['Diproses'])
    .eq('status_pembayaran', PAYMENT_TO_DB['Lunas'])
    .is('no_tracking', null)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (error) {
    console.error('Gagal membaca pesanan yang booking kurirnya ditunda:', error.message)
    return []
  }
  const rows = (data as Pick<OrderRow, 'nomor_invoice'>[]) ?? []
  return rows.map((row) => row.nomor_invoice).filter((invoice): invoice is string => !!invoice)
}

// === Hasil pembatalan penjemputan ===

// Dipanggil SETELAH DELETE /order ke Mengantar, oleh alur pembatalan OMS.
//
// `cancelled: true` juga MENGOSONGKAN shipment_error: baris ini sudah selesai urusannya, dan pesan
// galat lama yang tertinggal akan membuat admin mengira masih ada yang perlu dikerjakan.
// `note` dipakai saat penghapusannya TIDAK dilakukan sistem, melainkan ditegaskan manusia (admin
// yang sudah menghapusnya sendiri di dashboard Mengantar). Nilainya tetap disimpan di
// shipment_error supaya jejaknya ada — kolom itu hanya ditampilkan sebagai galat pada baris
// berstatus FAILED/CANCEL_FAILED, jadi catatan pada baris CANCELLED tak akan terbaca sebagai alarm.
export type ShipmentCancellationUpdate =
  | { cancelled: true; note?: string }
  | { cancelled: false; error: string }

export async function setShipmentCancellation(
  orderId: string,
  update: ShipmentCancellationUpdate,
): Promise<boolean> {
  const supabase = createAdminClient()
  const patch: Record<string, string | null> = update.cancelled
    ? { shipment_status: 'CANCELLED', shipment_error: update.note?.slice(0, 500) ?? null }
    : { shipment_status: 'CANCEL_FAILED', shipment_error: update.error.slice(0, 500) }

  const { data, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('nomor_invoice', orderId)
    .select('id')
    .maybeSingle()

  if (error) {
    // 23514 = pelanggaran CHECK constraint → migration 20260909130000 belum dijalankan, sehingga
    // kolomnya masih hanya menerima BOOKED/FAILED. Dicetak sekeras mungkin karena akibatnya
    // TIDAK terlihat di UI: pembatalan pesanannya sendiri sudah berhasil, hanya jejak penghapusan
    // penjemputannya yang hilang — dan justru jejak itulah yang mencegah panggilan berulang.
    if (error.code === '23514') {
      console.error(
        `[orders] shipment_status "${patch.shipment_status}" DITOLAK constraint untuk ${orderId} — ` +
          'jalankan migration 20260909130000_shipment_status_cancelled.sql',
      )
    } else {
      console.error(`[orders] gagal menyimpan hasil pembatalan ${orderId}:`, error.message)
    }
    return false
  }
  return Boolean(data)
}


// === Pemulihan identitas Mengantar (backfill) ===
//
// Pesanan yang dibooking SEBELUM migration 20260909120000 hanya menyimpan nomor resi, sementara
// pembatalan penjemputan menuntut `_id`/`ORDER_ID`. Kedua fungsi di bawah dipakai endpoint backfill
// untuk mengisinya kembali dari resi. Setelah semua pesanan lama terisi, keduanya tak terpakai lagi
// — tapi TIDAK dihapus: booking yang responsnya tak memuat identitas (lihat peringatan di
// mengantar-shipment.ts) tetap butuh jalur pemulihan ini.

export type OrderMissingMengantarIds = { orderId: string; trackingNumber: string }

// Pesanan yang PUNYA resi tapi BELUM punya `_id` Mengantar.
//
// Yang diperiksa hanya `mengantar_order_object_id`: itulah nilai yang dipakai DELETE /order.
// Baris yang punya ORDER_ID tapi tak punya _id tetap dianggap perlu dilengkapi — memakai
// `orderIds` sebagai jalur utama berarti bergantung pada cabang API yang belum pernah kita buktikan.
export async function readOrdersMissingMengantarIds(
  limit = 100,
): Promise<OrderMissingMengantarIds[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice, no_tracking')
    .not('no_tracking', 'is', null)
    .is('mengantar_order_object_id', null)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (error) {
    console.error('[orders] gagal membaca pesanan tanpa identitas Mengantar:', error.message)
    return []
  }

  return ((data as Pick<OrderRow, 'nomor_invoice' | 'no_tracking'>[]) ?? [])
    .filter((row) => Boolean(row.no_tracking?.trim()))
    .map((row) => ({ orderId: row.nomor_invoice, trackingNumber: row.no_tracking!.trim() }))
}

export type MengantarIds = {
  mengantarObjectId?: string
  mengantarOrderId?: string
  mengantarBatchId?: string
}

// Menulis identitas Mengantar pada satu pesanan. true bila ada baris yang tersentuh.
//
// Field kosong DILEWATI, bukan ditulis null: respons Mengantar bisa memuat sebagian saja, dan
// menimpa nilai yang sudah benar dengan null akan membuat backfill kedua justru MERUSAK hasil
// backfill pertama. Tak ada satu pun field terisi → tak ada UPDATE sama sekali.
export async function setMengantarIds(orderId: string, ids: MengantarIds): Promise<boolean> {
  const patch: Record<string, string> = {}
  if (ids.mengantarObjectId) patch.mengantar_order_object_id = ids.mengantarObjectId
  if (ids.mengantarOrderId) patch.mengantar_order_id = ids.mengantarOrderId
  if (ids.mengantarBatchId) patch.mengantar_batch_id = ids.mengantarBatchId
  if (Object.keys(patch).length === 0) return false

  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('nomor_invoice', orderId)
    .select('id')
    .maybeSingle()

  if (error) {
    console.error(`[orders] gagal menyimpan identitas Mengantar ${orderId}:`, error.message)
    return false
  }
  return Boolean(data)
}
