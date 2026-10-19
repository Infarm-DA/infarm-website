// src/app/api/settings/low-stock-percent/route.ts
// Ambang "stok menipis" dalam PERSEN dari stok terakhir diisi, per gudang
// (store_settings.low_stock_percent; menggantikan ambang pcs low_stock_threshold sejak 19 Okt 2026).
//   GET   → ADMIN ONLY (requireAdmin, peran apa pun) — dibaca halaman Pengaturan & Produk OMS.
//   PATCH → peran 'admin' saja (requireAdminRole) — 'staff' boleh melihat, tak boleh mengubah.
//
// Pola sama dengan endpoint OMS lain (API Route, bukan server action) sesuai aturan CLAUDE.md.

import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireAdmin, requireAdminRole } from '@/lib/oms-guard'
import { getLowStockPercent, setLowStockPercent } from '@/lib/mock-db/settings'
import { MAX_LOW_STOCK_PERCENT, MIN_LOW_STOCK_PERCENT, parseLowStockPercent } from '@/lib/low-stock'
import { logAdminActivity } from '@/lib/admin-activity'

// createAdminClient (Supabase) butuh runtime Node.js, bukan Edge
export const runtime = 'nodejs'

export async function GET() {
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  const lowStockPercent = await getLowStockPercent()
  return NextResponse.json({ lowStockPercent })
}

export async function PATCH(request: Request) {
  const denied = await requireAdminRole(
    'Akun Anda tidak berwenang mengubah pengaturan. Hubungi admin utama.',
  )
  if (denied) return denied

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  const percent = typeof body.lowStockPercent === 'number' ? parseLowStockPercent(body.lowStockPercent) : null
  if (percent === null) {
    return NextResponse.json(
      { error: `Ambang stok menipis harus ${MIN_LOW_STOCK_PERCENT}–${MAX_LOW_STOCK_PERCENT}%.` },
      { status: 422 },
    )
  }

  try {
    // Nilai lama — hanya untuk log aktivitas.
    const sebelum = await getLowStockPercent()
    const saved = await setLowStockPercent(percent)
    await logAdminActivity({
      action: 'setting.update',
      entityType: 'setting',
      entityId: 'low_stock_percent',
      entityLabel: 'Ambang stok menipis (%)',
      details: { before: sebelum, after: saved },
    })
    revalidatePath('/oms/dashboard')
    return NextResponse.json({ success: true, lowStockPercent: saved })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Gagal menyimpan pengaturan.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
