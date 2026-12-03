// src/lib/order-status-refresh.ts
// Aturan murni penyegaran status di tabel Pesanan OMS (dipakai halaman orders, teruji unit).
//
// Tabel dimuat sekali saat halaman dibuka; sesudahnya status bisa berubah di DB tanpa halaman tahu
// (webhook Mengantar, admin lain, webhook pembayaran). Halaman menyegarkan baris yang tampil dengan
// membaca DB tiap SYNC_INTERVAL_MS dan saat admin kembali ke tab — lihat orders/page.tsx.

import type { OrderFulfillmentStatus, OrderPaymentStatus } from '@/types/order'

// Jeda minimal antar penyegaran yang dipicu kembali ke tab. Admin yang bolak-balik antar tab dalam
// hitungan detik tak perlu memicu permintaan baru setiap kali.
export const FOCUS_REFRESH_MIN_GAP_MS = 10_000

// Bagian pesanan yang ikut disegarkan. Sengaja hanya kolom yang bisa berubah di luar halaman ini.
export type StatusSnapshot = {
  orderId: string
  status: OrderFulfillmentStatus
  paymentStatus: OrderPaymentStatus
  trackingNumber?: string
}

type RefreshableRow = {
  orderId: string
  status?: OrderFulfillmentStatus
  paymentStatus: OrderPaymentStatus
  trackingNumber?: string
}

// Menempelkan potret status DB ke baris tabel. Mengembalikan array YANG SAMA bila tak ada yang
// berubah, supaya React tak merender ulang tabel tiap 90 detik tanpa alasan.
//
// Resi hanya DIISI, tak pernah dikosongkan: potret tanpa resi untuk baris yang sudah punya resi
// berarti DB belum terbaca lengkap, bukan resinya dicabut.
export function applyStatusSnapshots<T extends RefreshableRow>(rows: T[], snapshots: StatusSnapshot[]): T[] {
  if (snapshots.length === 0) return rows
  const byId = new Map(snapshots.map((s) => [s.orderId, s]))
  let changed = false
  const next = rows.map((row) => {
    const snap = byId.get(row.orderId)
    if (!snap) return row
    const trackingNumber = snap.trackingNumber || row.trackingNumber
    if (
      snap.status === row.status &&
      snap.paymentStatus === row.paymentStatus &&
      trackingNumber === row.trackingNumber
    ) {
      return row
    }
    changed = true
    return { ...row, status: snap.status, paymentStatus: snap.paymentStatus, trackingNumber }
  })
  return changed ? next : rows
}

// Apakah kembali ke tab perlu memicu penyegaran (sudah lewat jeda minimal sejak penyegaran terakhir).
export function shouldRefreshOnFocus(lastRefreshMs: number | null, nowMs: number): boolean {
  return lastRefreshMs === null || nowMs - lastRefreshMs >= FOCUS_REFRESH_MIN_GAP_MS
}
