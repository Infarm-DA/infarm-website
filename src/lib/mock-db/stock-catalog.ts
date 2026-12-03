// src/lib/mock-db/stock-catalog.ts
// Katalog sel stok (produk/varian × gudang AKTIF) untuk template & impor CSV stok — SERVER ONLY.
// Sumbernya sama dengan GET /api/warehouses/stock/matrix: readProducts, readAllVariants,
// readWarehouses(true), readStockRows. Aturan CSV-nya ada di src/lib/stock-csv.ts.

import 'server-only'
import { readProducts } from '@/lib/mock-db/products'
import { readAllVariants } from '@/lib/mock-db/variants'
import { readStockRows, readWarehouses } from '@/lib/mock-db/warehouses'
import type { StockCatalog, StockItem } from '@/lib/stock-csv'

export async function readStockCatalog(): Promise<StockCatalog> {
  const [warehouses, products, variants, stockRows] = await Promise.all([
    readWarehouses(true),
    readProducts(),
    readAllVariants(),
    readStockRows(),
  ])

  // warehouseId → stok, per produk (variant null) dan per varian.
  const cellsOf = new Map<string, Record<string, number>>()
  for (const row of stockRows) {
    const key = row.variantId ?? row.productId
    const cells = cellsOf.get(key) ?? {}
    cells[row.warehouseId] = row.stok
    cellsOf.set(key, cells)
  }

  const variantsByProduct = new Map<string, typeof variants>()
  for (const v of variants) {
    variantsByProduct.set(v.productId, [...(variantsByProduct.get(v.productId) ?? []), v])
  }

  const items: StockItem[] = []
  const parentSkus = new Map<string, string>()
  const paketSkus = new Map<string, string>()
  for (const p of products) {
    // Produk paket tak punya stok sendiri (stoknya turunan dari isinya) → tak ada sel untuk diisi.
    if (p.isPaket) {
      paketSkus.set(p.sku.trim().toLowerCase(), p.name)
      continue
    }
    const own = variantsByProduct.get(p.id) ?? []
    const archived = p.archived ?? false
    if (own.length === 0) {
      items.push({
        productId: p.id,
        variantId: null,
        sku: p.sku,
        productName: p.name,
        variantName: null,
        archived,
        cells: cellsOf.get(p.id) ?? {},
      })
      continue
    }
    // Produk bervarian: stoknya tinggal di baris varian (aturan sama dengan halaman Kelola Stok).
    parentSkus.set(p.sku.trim().toLowerCase(), p.name)
    for (const v of own) {
      items.push({
        productId: p.id,
        variantId: v.id,
        sku: v.sku,
        productName: p.name,
        variantName: v.name,
        archived,
        cells: cellsOf.get(v.id) ?? {},
      })
    }
  }

  return {
    warehouses: warehouses.map((w) => ({ id: w.id, nama: w.nama })),
    items,
    parentSkus,
    paketSkus,
  }
}
