// src/app/api/warehouses/stock/import/route.ts
// Impor stok gudang dari CSV (template dari GET /api/warehouses/stock/template).
// Peran 'admin' saja (requireStockEditor), sama dengan menyimpan stok di halaman Kelola Stok.
//
//   { csv, dryRun: true }  → PRATINJAU: rencana perubahan, galat & peringatan per baris. Tak menulis.
//   { csv, dryRun: false } → SIMPAN. Ditolak bila masih ada galat — file harus diperbaiki dulu,
//                            supaya tak ada impor setengah jalan yang sulit ditelusuri.
//
// Rencana selalu disusun ulang dari stok TERKINI di database pada kedua tahap (planStockImport),
// bukan dari angka yang dikirim klien. Penulisan:
//   stok_akhir   → setWarehouseStock (angka absolut, sama dengan simpan manual)
//   jumlah_masuk → adjustWarehouseStock (increment atomik di SQL) — pesanan yang masuk di sela
//                  pratinjau & simpan tidak tertimpa. Sel yang belum punya baris stok dibuat.
// Setiap sel tercatat di stock_mutations (manual_update) dan satu ringkasan di admin_activity_log.

import { NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import { revalidateProductPage } from '@/lib/product-page-cache'
import { requireStockEditor } from '@/lib/oms-guard'
import { adjustWarehouseStock, readStockRows, setWarehouseStock } from '@/lib/mock-db/warehouses'
import { syncVariantLegacyStock } from '@/lib/mock-db/variants'
import { readStockCatalog } from '@/lib/mock-db/stock-catalog'
import { recordAdminStockChanges, type ManualStockChange } from '@/lib/stock-audit'
import { logAdminActivity } from '@/lib/admin-activity'
import { MAX_IMPORT_BYTES, planStockImport, type PlannedChange } from '@/lib/stock-csv'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(request: Request) {
  const denied = await requireStockEditor()
  if (denied) return denied

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  const csv = typeof body.csv === 'string' ? body.csv : ''
  const dryRun = body.dryRun !== false
  if (!csv.trim()) return NextResponse.json({ error: 'File CSV kosong.' }, { status: 400 })
  if (csv.length > MAX_IMPORT_BYTES) {
    return NextResponse.json({ error: 'File terlalu besar (maksimal 1 MB).' }, { status: 413 })
  }

  const plan = planStockImport(csv, await readStockCatalog())

  if (dryRun) return NextResponse.json({ dryRun: true, ...plan })

  if (plan.errors.length > 0) {
    return NextResponse.json(
      { error: `Masih ada ${plan.errors.length} galat di file. Perbaiki lalu unggah ulang.`, ...plan },
      { status: 422 },
    )
  }
  if (plan.changes.length === 0) {
    return NextResponse.json({ error: 'Tidak ada perubahan stok di file ini.', ...plan }, { status: 422 })
  }

  const audit: ManualStockChange[] = []
  const failed: PlannedChange[] = []

  for (const change of plan.changes) {
    const target = {
      productId: change.productId,
      ...(change.variantId ? { variantId: change.variantId } : {}),
      warehouseId: change.warehouseId,
    }
    let ok: boolean
    if (change.mode === 'masuk') {
      // Increment atomik; false = barisnya belum ada → buat dengan jumlah masuk sebagai stok.
      ok = (await adjustWarehouseStock({ ...target, delta: change.value })) ||
        (change.stokBefore === 0 && (await setWarehouseStock({ ...target, stok: change.value })))
    } else {
      ok = await setWarehouseStock({ ...target, stok: change.stokAfter })
    }
    if (!ok) {
      failed.push(change)
      continue
    }
    audit.push({ ...target, stokBefore: change.stokBefore, stokAfter: change.stokAfter })
  }

  // Kolom stok lama varian ikut diselaraskan (pola sama dengan POST /api/warehouses/stock/set).
  const productIds = [...new Set(audit.map((a) => a.productId))]
  const touchedVariants = [...new Set(audit.map((a) => a.variantId).filter((id): id is string => Boolean(id)))]
  if (touchedVariants.length > 0) {
    const rows = await readStockRows({ productIds })
    for (const variantId of touchedVariants) {
      const total = rows.filter((r) => r.variantId === variantId).reduce((sum, r) => sum + r.stok, 0)
      await syncVariantLegacyStock(variantId, total)
    }
  }

  await recordAdminStockChanges(audit, 'manual_update')
  await logAdminActivity({
    action: 'stock.import',
    entityType: 'stock',
    entityLabel: `impor CSV ${audit.length} sel stok`,
    details: {
      savedCount: audit.length,
      failedCount: failed.length,
      stokAkhir: plan.changes.filter((c) => c.mode === 'akhir').length,
      jumlahMasuk: plan.changes.filter((c) => c.mode === 'masuk').length,
      warnings: plan.warnings.length,
      perubahan: plan.changes.map((c) => ({
        sku: c.sku,
        gudang: c.warehouseName,
        mode: c.mode,
        before: c.stokBefore,
        after: c.stokAfter,
      })),
    },
  })

  if (audit.length > 0) {
    revalidatePath('/')
    revalidatePath('/products')
    for (const productId of productIds) revalidateProductPage(productId)
    revalidateTag('products', 'max')
    // Stok varian dibaca dari cache bertanda 'variants' (cached-reads.ts) — ikut disegarkan.
    revalidateTag('variants', 'max')
  }

  if (failed.length > 0) {
    return NextResponse.json(
      {
        error: `${failed.length} sel gagal disimpan (baris ${failed.map((f) => f.line).join(', ')}). Sisanya tersimpan — muat ulang halaman untuk melihat kondisi terkini.`,
        savedCount: audit.length,
        failedCount: failed.length,
      },
      { status: 500 },
    )
  }

  return NextResponse.json({ success: true, savedCount: audit.length })
}
