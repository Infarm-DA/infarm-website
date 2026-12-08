// src/lib/guest-order-badges.ts
// Helper SISI-KLIEN untuk badge angka layanan pesanan di sidebar (MenuDrawer): jumlah pesanan
// yang siap diulas, plus penyegaran berkala kedua badge (aktif & siap diulas) dari server.
//
// Pola sama dengan badge pesanan aktif di header (guest-phone.ts): angka disimpan di cookie sebagai
// ESTIMASI, bukan sumber kebenaran. Bedanya, badge ulasan baru berarti bila muncul TANPA pembeli
// membuka /pesanan-saya lebih dulu — pesanan berubah "siap diulas" saat kurir mengantar, bukan saat
// pembeli berbuat sesuatu. Karena itu ada refreshOrderBadges(): satu panggilan
// /api/orders/track-by-email, dibatasi sekali per REFRESH_INTERVAL_MS per perangkat.

import { getGuestEmail } from '@/lib/guest-email'
import { isValidEmail, normalizeEmail } from '@/lib/email'
import { setActiveOrderCount } from '@/lib/guest-phone'
import { reviewQueue, splitBuyerOrders } from '@/lib/buyer-orders'
import type { PublicTrackOrder } from '@/types/public-order'

const REVIEW_PENDING_COOKIE_NAME = 'infarm_review_pending'
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30 // 30 hari, sama dengan cookie identitas guest

// Event agar sidebar langsung membaca ulang cookie saat angka berubah (tanpa reload).
export const REVIEW_PENDING_EVENT = 'infarm:review-pending-updated'

// Jeda minimal antar-penyegaran. Endpoint pencarian by email dibatasi 15/jam per email
// (EMAIL_LOOKUP_EMAIL) — 30 menit berarti badge memakai paling banyak 2 dari jatah itu per jam,
// sisanya tetap untuk pembeli yang membuka /pesanan-saya.
const REFRESH_INTERVAL_MS = 30 * 60 * 1000
const LAST_REFRESH_KEY = 'infarm_order_badges_checked_at'

// === Jumlah pesanan siap diulas ===

// Membaca jumlah pesanan siap diulas tersimpan. 0 bila belum ada / invalid / kedaluwarsa.
export function getReviewPendingCount(): number {
  if (typeof document === 'undefined') return 0
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${REVIEW_PENDING_COOKIE_NAME}=`))
  if (!match) return 0
  const n = parseInt(match.split('=').slice(1).join('='), 10)
  return Number.isNaN(n) || n < 0 ? 0 : n
}

// Menyimpan jumlah pesanan siap diulas + memberi tahu sidebar agar badge ikut ter-update.
export function setReviewPendingCount(count: number): void {
  if (typeof document === 'undefined') return
  const safe = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  document.cookie = `${REVIEW_PENDING_COOKIE_NAME}=${safe}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`
  window.dispatchEvent(new Event(REVIEW_PENDING_EVENT))
}

// === Penyegaran dari server ===

// localStorage bisa melempar (mode privat, situs diblokir) — badge tetap jalan tanpa jeda tersimpan,
// hanya saja jedanya tak bertahan lintas reload.
function readLastRefresh(): number {
  try {
    return Number(window.localStorage.getItem(LAST_REFRESH_KEY)) || 0
  } catch {
    return 0
  }
}

function writeLastRefresh(at: number): void {
  try {
    window.localStorage.setItem(LAST_REFRESH_KEY, String(at))
  } catch {
    // abaikan — lihat readLastRefresh
  }
}

// Menyegarkan badge pesanan aktif & siap diulas dari server bila perangkat ini punya email
// pembeli (cookie infarm_email) dan penyegaran terakhir sudah lewat REFRESH_INTERVAL_MS.
// Gagal (offline, 429, dsb.) = diam: badge lama tetap tampil, dicoba lagi pada jeda berikutnya.
export async function refreshOrderBadges(): Promise<void> {
  if (typeof window === 'undefined') return
  const saved = getGuestEmail()
  if (!saved || !isValidEmail(saved)) return

  const now = Date.now()
  if (now - readLastRefresh() < REFRESH_INTERVAL_MS) return
  // Dicatat SEBELUM fetch supaya dua tab yang terbuka bersamaan tak sama-sama memanggil server.
  writeLastRefresh(now)

  try {
    const res = await fetch('/api/orders/track-by-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: normalizeEmail(saved) }),
    })
    if (!res.ok) return
    const data: { orders?: PublicTrackOrder[] } = await res.json()
    const orders = Array.isArray(data.orders) ? data.orders : []
    setActiveOrderCount(splitBuyerOrders(orders).active.length)
    // Dari SEMUA pesanan: paket yang sudah diterima bisa masih berstatus Dikirim (aktif).
    setReviewPendingCount(reviewQueue(orders).length)
  } catch {
    // jaringan putus — biarkan badge lama
  }
}
