// src/lib/ga-path-guard.ts
// Mematikan pengiriman GA4 di halaman yang tak boleh dilacak (OMS, maintenance) — juga ketika
// skrip GA SUDAH termuat lebih dulu di halaman toko.
//
// ── Kenapa tak cukup "tidak me-render <GoogleAnalytics>" ──
// GoogleAnalyticsGate memang tak memasang skrip GA di /oms. Tapi bila admin membuka halaman toko
// dulu lalu berpindah ke /oms TANPA reload (navigasi client, tombol Kembali), skrip gtag yang
// sudah ada tetap hidup, dan Enhanced Measurement GA4 ("page changes based on browser history
// events") mengirim page_view untuk setiap perpindahan alamat. Terbukti 23 Okt 2026: laporan
// Halaman dan layar memuat 11 tayangan /oms/dashboard/* dari 2 pengguna.
//
// Penangkalnya saklar resmi GA: window['ga-disable-<MEASUREMENT_ID>'] = true membuat gtag
// berhenti mengirim hit apa pun selama bernilai true, dan kembali normal saat false.

// Halaman yang tak boleh dilacak GA4 — sama dengan isMetaPixelExcludedPath.
export function isGaExcludedPath(pathname: string): boolean {
  if (pathname.startsWith('/oms')) return true
  if (pathname === '/maintenance' || pathname.startsWith('/maintenance/')) return true
  return false
}

// Menyalakan/mematikan saklar ga-disable untuk satu measurement ID sesuai pathname.
// `target` = window (disuntikkan supaya bisa diuji tanpa browser).
export function applyGaDisable(
  target: Record<string, unknown> | undefined,
  gaId: string | null | undefined,
  pathname: string,
): void {
  if (!target || !gaId) return
  target[`ga-disable-${gaId}`] = isGaExcludedPath(pathname)
}
