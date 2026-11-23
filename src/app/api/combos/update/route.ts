// src/app/api/combos/update/route.ts
// API memperbarui paket/combo di Supabase. Dipanggil PATCH dari ComboForm (mode edit).

import { NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { requireAdmin } from '@/lib/oms-guard'
import { COMBO_PERIOD_MIGRATION_MESSAGE, getComboById, updateCombo } from '@/lib/mock-db/combos'
import { validateComboInput } from '@/lib/combo-validation'
import { diffFields, logAdminActivity } from '@/lib/admin-activity'

export const runtime = 'nodejs'

// Memperbarui combo: validasi server lalu replace data + item-nya.
export async function PATCH(request: Request) {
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

  const result = validateComboInput(body)
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 422 })
  }

  // Versi sebelum diubah — hanya untuk log aktivitas.
  const before = await getComboById(body.id)

  let combo
  try {
    combo = await updateCombo(body.id, result.value)
  } catch (e) {
    // Periode diisi tapi kolomnya belum ada di database ini — pesan jelas, bukan 500 polos.
    if (e instanceof Error && e.message === COMBO_PERIOD_MIGRATION_MESSAGE) {
      return NextResponse.json({ error: e.message }, { status: 503 })
    }
    throw e
  }
  if (!combo) {
    return NextResponse.json({ error: 'Combo tidak ditemukan.' }, { status: 404 })
  }

  // Invalidasi cache combo storefront
  revalidateTag('combos', 'max')
  await logAdminActivity({
    action: 'combo.update',
    entityType: 'combo',
    entityId: combo.id,
    entityLabel: combo.name,
    details: {
      changes: diffFields(
        (before ?? {}) as Record<string, unknown>,
        result.value as unknown as Record<string, unknown>,
      ),
    },
  })
  return NextResponse.json({ success: true, combo })
}
