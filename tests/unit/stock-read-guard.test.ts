// tests/unit/stock-read-guard.test.ts
// Fase 3a audit database: kolom stok lama `products.stock` & `product_variants.stok` adalah
// TURUNAN. Sumber kebenarannya `product_stock_per_warehouse`, dibaca lewat src/lib/warehouse.ts
// (dan data layer produk/varian yang menimpa `stock` dengan stok efektif). Test ini menjaga agar
// tak ada file baru yang membaca kolom lama atau tabel stok gudang secara mentah.
//
// Pemeriksaannya berbasis teks: setiap `.from('products' | 'product_variants')` di luar data layer
// tak boleh memilih kolom stok maupun `*`; tabel stok gudang hanya boleh disentuh modul yang
// terdaftar. Bila test ini gagal karena kebutuhan baru yang sah, lewatkan bacaannya melalui
// lib/warehouse.ts — jangan sekadar menambah file ke daftar izin.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const SRC = join(ROOT, 'src')

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listSourceFiles(full)
    return /\.(ts|tsx)$/.test(name) ? [full] : []
  })
}

const files = listSourceFiles(SRC).map((full) => ({
  path: relative(ROOT, full).split(sep).join('/'),
  text: readFileSync(full, 'utf8'),
}))

// Data layer yang memang menerjemahkan kolom lama menjadi stok efektif.
const LEGACY_COLUMN_OWNERS = new Set(['src/lib/mock-db/products.ts', 'src/lib/mock-db/variants.ts'])

// Modul yang boleh menyentuh tabel stok per gudang secara langsung.
const WAREHOUSE_STOCK_OWNERS = new Set([
  'src/lib/mock-db/warehouses.ts',
  'src/lib/mock-db/products.ts',
  'src/lib/mock-db/variants.ts',
  'src/app/api/warehouses/delete/route.ts',
])

describe('pembacaan stok lewat satu pintu (fase 3a)', () => {
  it('di luar data layer, select products/product_variants tak memilih kolom stok lama atau *', () => {
    const offenders: string[] = []
    const pattern = /\.from\(\s*['"](products|product_variants)['"]\s*\)[\s\S]{0,200}?\.select\(\s*['"`]([^'"`]*)['"`]/g
    for (const f of files) {
      if (LEGACY_COLUMN_OWNERS.has(f.path)) continue
      for (const m of f.text.matchAll(pattern)) {
        const columns = m[2].split(',').map((c) => c.trim())
        if (columns.some((c) => c === '*' || c === 'stock' || c === 'stok')) {
          offenders.push(`${f.path}: ${m[1]} → select('${m[2]}')`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('tabel product_stock_per_warehouse hanya disentuh modul yang terdaftar', () => {
    const offenders = files
      .filter((f) => /\.from\(\s*['"]product_stock_per_warehouse['"]/.test(f.text))
      .map((f) => f.path)
      .filter((p) => !WAREHOUSE_STOCK_OWNERS.has(p))
    expect(offenders).toEqual([])
  })
})
