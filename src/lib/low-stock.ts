// src/lib/low-stock.ts
// Aturan MURNI "stok menipis" — dipakai server (widget Dashboard, endpoint stok menipis) dan
// teruji unit. Tanpa Supabase, tanpa React.
//
// Sejak 19 Okt 2026 ambangnya PERSENTASE, bukan jumlah pcs (masukan tim gudang):
//   - dihitung PER GUDANG: satu produk/varian bisa menipis di Gudang A walau Gudang B masih penuh;
//   - patokan 100% = stok SESUDAH pengisian terakhir di gudang itu (view stock_restock_baseline);
//   - menipis bila stok < patokan × persen / 100.
//
// Kombinasi tanpa patokan (belum pernah diisi lewat OMS sejak riwayat stok ada) tak pernah
// "menipis" — tak ada angka 100% untuk dibandingkan. Stok 0 tetap tampil sebagai "habis".

// Persen bawaan bila setting belum diisi / gagal dibaca. Juga nilai awal state di komponen klien.
export const DEFAULT_LOW_STOCK_PERCENT = 20
// 0% tak pernah menandai apa pun; 100% menandai semua yang sudah terjual satu pun → tak berguna.
export const MIN_LOW_STOCK_PERCENT = 1
export const MAX_LOW_STOCK_PERCENT = 99

// Menormalkan input persen (dari setting / body request). null bila bukan angka valid dalam rentang.
export function parseLowStockPercent(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(n)) return null
  const whole = Math.floor(n)
  if (whole < MIN_LOW_STOCK_PERCENT || whole > MAX_LOW_STOCK_PERCENT) return null
  return whole
}

// Sisa stok sebagai persen dari patokan (dibulatkan ke bawah). null bila tak ada patokan.
export function stockPercentOf(stok: number, baseline: number | null | undefined): number | null {
  if (!baseline || baseline <= 0) return null
  return Math.max(0, Math.floor((stok / baseline) * 100))
}

// Apakah satu sel stok (produk/varian × gudang) menipis. Stok 0 ikut dihitung menipis — di
// tampilan per gudang, "habis di gudang ini" justru sinyal paling penting untuk diisi ulang.
export function isLowStock(stok: number, baseline: number | null | undefined, percent: number): boolean {
  if (!baseline || baseline <= 0) return false
  return stok * 100 < baseline * percent
}

// === Patokan dari riwayat pengisian ===

// Satu baris riwayat mutasi stok (bentuk minimal yang dibutuhkan untuk mencari patokan).
export type RestockMutation = {
  productId: string
  variantId: string | null
  warehouseId: string
  stokBefore: number
  stokAfter: number
  reason: string
  createdAt: string
}

export type RestockBaseline = {
  productId: string
  variantId: string | null
  warehouseId: string
  baseline: number
  restockedAt: string
}

// Kunci satu sel stok. variant null = produk tanpa varian.
export function stockCellKey(productId: string, variantId: string | null | undefined, warehouseId: string): string {
  return `${productId}|${variantId ?? ''}|${warehouseId}`
}

const RESTOCK_REASONS = new Set(['manual_update', 'product_form'])

// Jalur cadangan bila view stock_restock_baseline belum dibuat: menyaring riwayat mentah dengan
// aturan yang SAMA dengan view (lihat migration 20261019120000). Pengisian terbaru per sel menang.
export function baselinesFromMutations(rows: RestockMutation[]): Map<string, RestockBaseline> {
  const out = new Map<string, RestockBaseline>()
  for (const r of rows) {
    if (!RESTOCK_REASONS.has(r.reason) || r.stokAfter <= r.stokBefore) continue
    const key = stockCellKey(r.productId, r.variantId, r.warehouseId)
    const current = out.get(key)
    if (current && current.restockedAt >= r.createdAt) continue
    out.set(key, {
      productId: r.productId,
      variantId: r.variantId,
      warehouseId: r.warehouseId,
      baseline: r.stokAfter,
      restockedAt: r.createdAt,
    })
  }
  return out
}

// === Sel stok menipis ===

// Satu sel stok yang menipis, siap ditampilkan.
export type LowStockCell = {
  productId: string
  variantId: string | null
  warehouseId: string
  productName: string
  variantName: string | null
  sku: string
  warehouseName: string
  stok: number
  baseline: number
  percentLeft: number
}

// Urutan tampil: paling kritis dulu (persen sisa terkecil, lalu stok terkecil), nama sebagai
// pemecah seri supaya urutan stabil antar-muat.
export function sortLowStockCells(cells: LowStockCell[]): LowStockCell[] {
  return [...cells].sort(
    (a, b) =>
      a.percentLeft - b.percentLeft ||
      a.stok - b.stok ||
      a.productName.localeCompare(b.productName, 'id') ||
      a.warehouseName.localeCompare(b.warehouseName, 'id'),
  )
}
