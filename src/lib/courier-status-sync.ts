// src/lib/courier-status-sync.ts
// SATU PINTU penerapan status kurir ke pesanan: tanggal terima + kenaikan `order_status`.
// SERVER ONLY (menulis DB lewat mock-db/orders).
//
// ── Kenapa satu pintu ──
// Ada lebih dari satu pemicu yang membawa kabar dari kurir: sinkron saat halaman Pesanan OMS dibuka
// (`/api/orders/sync-tracking`, menarik riwayat lewat API) dan webhook Mengantar
// (`/api/webhooks/mengantar`, didorong Mengantar). Keduanya WAJIB memakai pagar yang sama — hanya
// maju, satu langkah per transisi, tak pernah otomatis ke 'Selesai', compare-and-swap terhadap
// pembatalan admin. Dua salinan aturan pasti berbeda cepat atau lambat.

import 'server-only'

import { markOrderDelivered, markPickupFailed, updateOrderStatus } from '@/lib/mock-db/orders'
import type { TrackingSyncCandidate } from '@/lib/mock-db/orders'
import { hasPickupFailure, isDeliveredByCourier, planStatusAdvance } from '@/lib/tracking'
import type { OrderFulfillmentStatus } from '@/types/order'

export type CourierStatusOutcome =
  | { status: 'unchanged'; delivered: boolean }
  | { status: 'advanced'; delivered: boolean; from: OrderFulfillmentStatus; to: OrderFulfillmentStatus }
  | { status: 'failed'; delivered: boolean }

// Menerapkan kabar kurir (`labels` = teks peristiwa dan/atau status terkini kurir) ke satu pesanan.
// `delivered` = tanggal terima baru saja dikunci oleh panggilan ini.
export async function applyCourierLabels(
  candidate: TrackingSyncCandidate,
  labels: string[],
  log: string,
): Promise<CourierStatusOutcome> {
  // Tanggal terima dikunci TERPISAH dari kenaikan status, dan sengaja lebih dulu.
  //
  // Keduanya menjawab pertanyaan berbeda: `order_status` adalah urusan administratif yang berhenti
  // di 'Dikirim' karena 'Selesai' mengunci pesanan, sedangkan `delivered_at` adalah hak ulas
  // pembeli. Menaruhnya di sini berarti hak itu tak pernah bergantung pada berhasil-tidaknya
  // penulisan status di bawah — dan pesanan yang statusnya memang sudah benar ('Dikirim', jalur
  // `path.length === 0`) tetap mendapat tanggal terimanya.
  const delivered = isDeliveredByCourier(labels) ? await markOrderDelivered(candidate.orderId) : false

  // Penjemputan gagal → orders.pickup_failed_at → notifikasi "Gagal pickup" di lonceng OMS (tim
  // sales tak membuka dashboard Mengantar). Hanya selagi Diproses; begitu kurir memindai paket,
  // status naik ke Dikirim di bawah dan notifikasinya hilang sendiri.
  // Riwayat yang SEKALIGUS memuat kabar dijemput (gagal pagi, dijemput sore) tak ditandai: path di
  // bawah langsung menaikkannya ke Dikirim, jadi tak ada yang perlu ditindak.
  const path = planStatusAdvance(candidate.status, labels)
  if (candidate.status === 'Diproses' && path.length === 0 && hasPickupFailure(labels)) {
    if (await markPickupFailed(candidate.orderId)) {
      console.warn(`${log} ${candidate.orderId}: kurir melaporkan penjemputan gagal`)
    }
  }

  // Jalur & pagarnya (hanya maju, satu langkah per transisi, tak pernah sampai 'Selesai') ada di
  // planStatusAdvance (dihitung di atas).
  if (path.length === 0) return { status: 'unchanged', delivered }

  let current = candidate.status
  for (const next of path) {
    // Resi & kurir sudah tersimpan sejak booking, jadi `logistics` tak perlu dikirim ulang —
    // updateOrderStatus hanya menulis field yang disertakan.
    // `current` ikut menjadi syarat UPDATE (SEC-020): kalau admin membatalkan pesanan selagi kabar
    // kurir diproses, hasil yang terlambat tak boleh menghidupkannya kembali.
    const saved = await updateOrderStatus(candidate.orderId, next, undefined, [current])
    if (!saved) {
      console.error(`${log} gagal menulis ${candidate.orderId} → ${next}`)
      // Sebagian jalur mungkin sudah tersimpan; laporkan sejauh yang berhasil, bukan anggap gagal
      // total — status yang sudah naik memang sudah naik.
      break
    }
    current = next
  }

  if (current === candidate.status) return { status: 'failed', delivered }

  console.log(`${log} ${candidate.orderId}: ${candidate.status} → ${current}`)
  return { status: 'advanced', delivered, from: candidate.status, to: current }
}
