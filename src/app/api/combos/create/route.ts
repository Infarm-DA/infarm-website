// src/app/api/combos/create/route.ts
// API membuat paket/combo baru di Supabase. Dipanggil POST dari ComboForm (mode buat).

import { NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { requireAdmin } from '@/lib/oms-guard'
import { COMBO_PERIOD_MIGRATION_MESSAGE, createCombo } from '@/lib/mock-db/combos'
import { validateComboInput } from '@/lib/combo-validation'
import { logAdminActivity } from '@/lib/admin-activity'

export const runtime = 'nodejs'

// Menyimpan combo baru setelah validasi server (nama, min 2 produk unik, harga < normal).
export async function POST(request: Request) {
  // Guard: endpoint OMS — wajib sesi admin (K-1)
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  const result = validateComboInput(body)
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 422 })
  }

  let combo
  try {
    combo = await createCombo(result.value)
  } catch (e) {
    // Satu-satunya galat yang pesannya layak dibaca admin: periode diisi tapi kolomnya belum ada.
    if (e instanceof Error && e.message === COMBO_PERIOD_MIGRATION_MESSAGE) {
      return NextResponse.json({ error: e.message }, { status: 503 })
    }
    throw e
  }
  await logAdminActivity({
    action: 'combo.create',
    entityType: 'combo',
    entityId: combo.id,
    entityLabel: combo.name,
    details: {
      comboPrice: combo.comboPrice,
      isActive: combo.isActive,
      startAt: combo.startAt,
      endAt: combo.endAt,
      items: combo.items,
    },
  })
  // Invalidasi cache combo storefront (rekomendasi paket di detail produk)
  revalidateTag('combos', 'max')
  return NextResponse.json({ success: true, combo }, { status: 201 })
}
