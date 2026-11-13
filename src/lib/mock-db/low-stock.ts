// src/lib/mock-db/low-stock.ts
// Menyusun daftar sel stok MENIPIS (produk/varian × gudang) — SERVER ONLY (service_role).
// Aturan persennya ada di src/lib/low-stock.ts; berkas ini hanya mengumpulkan datanya.
//
// Dipakai widget "Stok Rendah" di Dashboard dan GET /api/warehouses/stock/low (halaman Produk),
// supaya kedua tempat menghitung dari SATU fungsi dan jumlah peringatannya selalu cocok.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { readStockRows, readWarehouses } from '@/lib/mock-db/warehouses'
import { readProducts } from '@/lib/mock-db/products'
import { readAllVariants } from '@/lib/mock-db/variants'
import { getLowStockPercent } from '@/lib/mock-db/settings'
import {
  baselinesFromMutations,
  isLowStock,
  sortLowStockCells,
  stockCellKey,
  stockPercentOf,
  type LowStockCell,
  type RestockBaseline,
  type RestockMutation,
} from '@/lib/low-stock'

// Kode error saat view/tabel belum di-migrate (pola sama dengan mock-db/stock-mutations.ts).
const MISSING_SCHEMA_CODES = new Set(['PGRST205', 'PGRST204', '42P01', '42703'])
const PAGE = 1000 // batas baris per permintaan PostgREST

type BaselineRow = {
  product_id: string
  variant_id: string | null
  warehouse_id: string
  baseline: number
  restocked_at: string
}

// Jalur cadangan: view belum dibuat → baca riwayat pengisian langsung dari stock_mutations,
// per halaman 1.000 baris, lalu saring dengan aturan yang sama (baselinesFromMutations).
async function readBaselinesFromTable(): Promise<Map<string, RestockBaseline>> {
  const supabase = createAdminClient()
  const rows: RestockMutation[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('stock_mutations')
      .select('product_id, variant_id, warehouse_id, stok_before, stok_after, reason, created_at')
      .in('reason', ['manual_update', 'product_form'])
      .not('product_id', 'is', null)
      .not('warehouse_id', 'is', null)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1)
    if (error) {
      if (!(error.code && MISSING_SCHEMA_CODES.has(error.code))) {
        console.error('Gagal membaca riwayat pengisian stok:', error.message)
      }
      break
    }
    for (const r of data ?? []) {
      rows.push({
        productId: r.product_id as string,
        variantId: (r.variant_id as string | null) ?? null,
        warehouseId: r.warehouse_id as string,
        stokBefore: r.stok_before as number,
        stokAfter: r.stok_after as number,
        reason: r.reason as string,
        createdAt: r.created_at as string,
      })
    }
    if (!data || data.length < PAGE) break
  }
  return baselinesFromMutations(rows)
}

// Patokan 100% per sel stok: stok sesudah pengisian terakhir.
export async function readRestockBaselines(): Promise<Map<string, RestockBaseline>> {
  const supabase = createAdminClient()
  const out = new Map<string, RestockBaseline>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('stock_restock_baseline')
      .select('product_id, variant_id, warehouse_id, baseline, restocked_at')
      .range(from, from + PAGE - 1)
    if (error) {
      if (error.code && MISSING_SCHEMA_CODES.has(error.code)) return readBaselinesFromTable()
      console.error('Gagal membaca patokan stok menipis:', error.message)
      return out
    }
    for (const r of (data ?? []) as BaselineRow[]) {
      out.set(stockCellKey(r.product_id, r.variant_id, r.warehouse_id), {
        productId: r.product_id,
        variantId: r.variant_id,
        warehouseId: r.warehouse_id,
        baseline: r.baseline,
        restockedAt: r.restocked_at,
      })
    }
    if (!data || data.length < PAGE) break
  }
  return out
}

// Semua sel stok yang menipis di gudang AKTIF untuk produk yang tidak diarsipkan, paling kritis
// dulu. `percent` boleh diisi pemanggil yang sudah membacanya (menghemat satu baca setting).
export async function readLowStockCells(percent?: number): Promise<{ percent: number; cells: LowStockCell[] }> {
  const [pct, stockRows, baselines, products, variants, warehouses] = await Promise.all([
    percent ?? getLowStockPercent(),
    readStockRows(),
    readRestockBaselines(),
    readProducts(),
    readAllVariants(),
    readWarehouses(true),
  ])

  // Produk paket dilewati: stoknya turunan dari isinya, dan peringatannya sudah diwakili sel komponen.
  const productById = new Map(products.filter((p) => !p.archived && !p.isPaket).map((p) => [p.id, p]))
  const variantById = new Map(variants.map((v) => [v.id, v]))
  const warehouseById = new Map(warehouses.map((w) => [w.id, w]))

  const cells: LowStockCell[] = []
  for (const row of stockRows) {
    const product = productById.get(row.productId)
    const warehouse = warehouseById.get(row.warehouseId)
    if (!product || !warehouse) continue
    const variant = row.variantId ? variantById.get(row.variantId) : undefined
    if (row.variantId && !variant) continue // varian sudah dihapus

    const baseline = baselines.get(stockCellKey(row.productId, row.variantId, row.warehouseId))?.baseline
    if (!baseline || !isLowStock(row.stok, baseline, pct)) continue

    cells.push({
      productId: row.productId,
      variantId: row.variantId ?? null,
      warehouseId: row.warehouseId,
      productName: product.name,
      variantName: variant?.name ?? null,
      sku: variant?.sku ?? product.sku,
      warehouseName: warehouse.nama,
      stok: row.stok,
      baseline,
      percentLeft: stockPercentOf(row.stok, baseline) ?? 0,
    })
  }

  return { percent: pct, cells: sortLowStockCells(cells) }
}
