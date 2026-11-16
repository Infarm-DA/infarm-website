// src/app/api/combos/delete/route.ts
// API menghapus paket/combo dari Supabase (item ikut terhapus via cascade).
// Memakai POST (bukan DELETE) agar body JSON {id} pasti terkirim di semua klien.

import { NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { requireAdmin } from '@/lib/oms-guard'
import { COMBO_IN_USE_MESSAGE, deleteCombo, getComboById } from '@/lib/mock-db/combos'
import { logAdminActivity } from '@/lib/admin-activity'

export const runtime = 'nodejs'

// Menghapus combo berdasarkan id
export async function POST(request: Request) {
  // Guard: endpoint OMS — wajib sesi admin (K-1)
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  if (typeof body.id !== 'string') {
    return NextResponse.json({ error: 'id combo wajib ada.' }, { status: 400 })
  }

  // Dibaca sebelum dihapus — untuk nama combo di log aktivitas.
  const before = await getComboById(body.id)

  const result = await deleteCombo(body.id)
  if (result === 'in-use') {
    return NextResponse.json({ error: COMBO_IN_USE_MESSAGE, code: 'COMBO_IN_USE' }, { status: 409 })
  }
  if (result === 'not-found') {
    return NextResponse.json({ error: 'Combo tidak ditemukan.' }, { status: 404 })
  }
  if (result === 'error') {
    return NextResponse.json({ error: 'Gagal menghapus combo. Coba lagi.' }, { status: 500 })
  }

  // Invalidasi cache combo storefront
  revalidateTag('combos', 'max')
  await logAdminActivity({
    action: 'combo.delete',
    entityType: 'combo',
    entityId: body.id,
    entityLabel: before?.name ?? null,
    details: before ? { comboPrice: before.comboPrice, items: before.items } : {},
  })
  return NextResponse.json({ success: true })
}
