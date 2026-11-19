// src/app/api/oms/search/route.ts
// Pencarian cepat dari search bar header OMS.
//   GET ?q=<teks>  → pesanan yang cocok, dalam bentuk ramping (lihat types/oms-search.ts)
//
// Jenis pencarian DITENTUKAN SERVER dari isi teks (lib/oms-search-query.ts), tidak diterima dari
// client:
//   - nomor invoice / resi (boleh sampai 20 sekaligus) → sesi OMS apa pun (admin & staff)
//   - nomor HP pembeli / nama pembeli                  → HANYA peran 'admin' (403 untuk staff)
//
// ── Kenapa nama & HP dibatasi ──
// MENCARI orang lewat namanya bisa dipakai menelusuri riwayat belanja seseorang. Keputusan pemilik
// proyek 2026-09-17. Sejak 2026-10-13 staff juga hanya melihat nama tersensor (lib/oms-pii.ts).
//
// ── Yang sengaja TIDAK dilakukan ──
// Teks pencarian tidak pernah ditulis ke log: isinya bisa nama atau nomor HP pembeli.

import { NextResponse, type NextRequest } from 'next/server'
import { getAdminIdentity, requireAdmin } from '@/lib/oms-guard'
import { maskNameForRole } from '@/lib/oms-pii'
import { OMS_SEARCH_PARTIAL_MIN, parseOmsSearchQuery } from '@/lib/oms-search-query'
import {
  OMS_SEARCH_RESULT_LIMIT,
  searchOrdersByCustomerName,
  searchOrdersByInvoiceOrTracking,
  searchOrdersByInvoiceOrTrackingFragment,
  searchOrdersByPhone,
} from '@/lib/mock-db/orders'
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import type { OmsSearchResponse, OmsSearchResult } from '@/types/oms-search'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  const query = parseOmsSearchQuery(request.nextUrl.searchParams.get('q') ?? '')
  if (query.kind === 'invalid') {
    return NextResponse.json({ error: query.message, code: 'INVALID_QUERY' }, { status: 400 })
  }

  // Peran dibaca ulang dari DB (bukan dari cookie) — pola sama dengan requireAdminRole. Satu kali
  // baca dipakai untuk guard peran DAN kunci pembatas laju.
  const identity = await getAdminIdentity()
  if (!identity) {
    return NextResponse.json(
      { error: 'Tidak terautentikasi. Silakan login sebagai admin OMS.' },
      { status: 401 },
    )
  }

  // Guard peran dijalankan SEBELUM pembatas laju: staff yang mencoba mencari nama tak perlu
  // menghabiskan jatahnya untuk permintaan yang pasti ditolak.
  if ((query.kind === 'phone' || query.kind === 'name') && identity.role !== 'admin') {
    return NextResponse.json(
      {
        error:
          'Pencarian lewat nama atau nomor HP pembeli hanya untuk akun admin. Cari lewat nomor pesanan atau resi.',
        code: 'FORBIDDEN_ROLE',
      },
      { status: 403 },
    )
  }

  const limited = enforceRateLimit(`oms-search:admin:${identity.id}`, RATE_LIMITS.OMS_SEARCH_ADMIN)
  if (limited) return limited

  // === Nomor invoice / resi ===
  if (query.kind === 'orders') {
    const { byInvoice, byTracking } = await searchOrdersByInvoiceOrTracking(query.tokens)
    // Nama pembeli di hasil tersensor untuk peran 'staff' (lib/oms-pii.ts). Cabang nama/HP di
    // bawah tak perlu: ia sudah tertutup untuk staff.
    const results: OmsSearchResult[] = [
      ...byInvoice.map((r) => ({ ...r, matchedBy: 'invoice' as const })),
      ...byTracking.map((r) => ({ ...r, matchedBy: 'resi' as const })),
    ].map((r) => ({ ...r, customerName: maskNameForRole(r.customerName, identity.role) }))

    // Urutan hasil mengikuti urutan nomor yang ditempel admin, bukan urutan database — daftar
    // serah terima dibaca dari atas ke bawah, dan hasil yang melompat-lompat membuatnya dicocokkan ulang.
    const position = (r: OmsSearchResult) => {
      const key = (r.matchedBy === 'invoice' ? r.orderId : (r.trackingNumber ?? '')).toUpperCase()
      const i = query.tokens.findIndex((t) => t.toUpperCase() === key)
      return i === -1 ? query.tokens.length : i
    }
    results.sort((a, b) => position(a) - position(b))

    const found = new Set(
      results.flatMap((r) => [r.orderId.toUpperCase(), (r.trackingNumber ?? '').toUpperCase()]),
    )
    const notFound = query.tokens.filter((t) => !found.has(t.toUpperCase()))

    // === Cadangan: potongan nomor ===
    // Admin sering hanya mengingat/menyalin bagian akhir nomor dari chat pembeli ("GK8RF44F"). Nomor
    // yang tak cocok persis dicari ulang sebagai POTONGAN ("mengandung"), minimal 4 karakter. Pencocokan
    // persis tetap didahulukan: daftar serah terima yang ditempel utuh tak berubah perilakunya.
    const fragments = notFound.filter((t) => t.length >= OMS_SEARCH_PARTIAL_MIN)
    let truncated = false
    if (fragments.length > 0) {
      const sudahAda = new Set(results.map((r) => r.orderId))
      const potongan = await searchOrdersByInvoiceOrTrackingFragment(fragments)
      truncated = potongan.truncated
      results.push(
        ...[
          ...potongan.byInvoice.map((r) => ({ ...r, matchedBy: 'invoice' as const })),
          ...potongan.byTracking.map((r) => ({ ...r, matchedBy: 'resi' as const })),
        ]
          .filter((r) => !sudahAda.has(r.orderId))
          .map((r) => ({ ...r, customerName: maskNameForRole(r.customerName, identity.role) })),
      )
    }
    // Nomor dianggap ketemu bila ada hasil yang invoice/resinya sama persis ATAU memuat potongannya.
    const memuat = (t: string) =>
      results.some(
        (r) =>
          r.orderId.toUpperCase().includes(t.toUpperCase()) ||
          (r.trackingNumber ?? '').toUpperCase().includes(t.toUpperCase()),
      )
    const masihKosong = notFound.filter((t) => !memuat(t))

    const body: OmsSearchResponse = { mode: 'orders', results, notFound: masihKosong, truncated }
    return NextResponse.json(body)
  }

  // === Nomor HP / nama (admin saja — sudah dijaga di atas) ===
  const rows =
    query.kind === 'phone'
      ? await searchOrdersByPhone(query.phone)
      : await searchOrdersByCustomerName(query.name)
  const truncated = rows.length > OMS_SEARCH_RESULT_LIMIT
  const body: OmsSearchResponse = {
    mode: query.kind,
    results: rows
      .slice(0, OMS_SEARCH_RESULT_LIMIT)
      .map((r) => ({ ...r, matchedBy: query.kind })),
    notFound: [],
    truncated,
  }
  return NextResponse.json(body)
}
